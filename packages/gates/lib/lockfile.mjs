// IV gate: lockfile.
//
// Fails on `package-lock.json` (lockfileVersion 2 or 3) when:
//   1. a package resolves to anything but the allowed registry prefix
//      (another host, a git URL, a plain http:// URL);
//   2. a non-link package with a `resolved` URL has no `integrity` hash;
//   3. a configured single-copy package is installed more than once;
//   4. a `package.json` `overrides` entry is not documented in the overrides
//      reasons file, its range drifted from the documented one, it is nested,
//      or the reasons file documents an override that no longer exists.
// It also fails on a missing, empty or pre-v2 lockfile, because a check with
// nothing to scan is a false green.
//
// Why: agents and humans add dependencies routinely. A lockfile entry from an
// unaudited host, or one with no subresource-integrity hash, means an install
// can pull code from somewhere other than the registry you audit; `npm audit`
// only knows about known-vulnerable versions, not about where code came from.
// A library that keeps module-scope state breaks silently when npm installs
// two copies. And an `overrides` entry outlives the advisory it fixed, because
// package.json cannot carry a comment saying why it is there.
//
// Config (`lockfile`):
//   lockfile        - path. Default "package-lock.json".
//   allowedRegistry - required `resolved` prefix. Default "https://registry.npmjs.org/".
//   singleCopy      - { "<package>": "<what breaks with two copies>" }. Default {}.
//   overridesFile   - reasons file. Default "security/package-overrides.json".
//                     Format: { "overrides": [ { "key", "range", "reason",
//                     "removeWhen" } ] }; `key` and `range` mirror package.json.
//
// Escape hatches: none for the registry and integrity rules (raise a
// non-registry source in review instead). A single-copy entry is removed from
// config only when the duplication is no longer a bug.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const LOCKFILE_DEFAULTS = {
  lockfile: "package-lock.json",
  allowedRegistry: "https://registry.npmjs.org/",
  singleCopy: {},
  overridesFile: "security/package-overrides.json",
};

const ENTRY_FIELDS = new Set(["key", "range", "reason", "removeWhen"]);

function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmpty(v) {
  return typeof v === "string" && v.trim() !== "";
}

/**
 * Registry and integrity violations in a lockfile `packages` map.
 *
 * @param {Record<string, {resolved?: string, integrity?: string, link?: boolean}>} packages
 * @param {string} allowedRegistry
 * @returns {Array<{ name: string, reason: string }>}
 */
export function sourceViolations(packages, allowedRegistry) {
  const out = [];
  for (const [name, entry] of Object.entries(packages)) {
    // The root project ("") and workspace links have no tarball.
    if (name === "" || entry.link === true || entry.resolved === undefined) {
      continue;
    }
    if (!entry.resolved.startsWith(allowedRegistry)) {
      out.push({ name, reason: `resolves to a non-registry source: ${entry.resolved}` });
      continue;
    }
    if (!entry.integrity) {
      out.push({ name, reason: "missing integrity hash" });
    }
  }
  return out;
}

/**
 * Every configured single-copy package installed at more than one path.
 * Matching is anchored at `node_modules/<name>` so `@scope/foo` never
 * matches `@scope/foo-bar` or `@other/foo`.
 *
 * @param {string[]} lockPaths - the keys of the lockfile `packages` map.
 * @param {Record<string, string>} singleCopy
 * @returns {Array<{ name: string, reason: string }>}
 */
export function duplicateViolations(lockPaths, singleCopy) {
  return Object.entries(singleCopy).flatMap(([name, why]) => {
    const paths = lockPaths.filter(
      (p) => p === `node_modules/${name}` || p.endsWith(`/node_modules/${name}`),
    );
    return paths.length > 1
      ? [{ name, reason: `installed ${paths.length} times (${paths.join(", ")}) — ${why}` }]
      : [];
  });
}

/**
 * Parse the overrides reasons file. Throws on a malformed entry: an override
 * documented with no reason or no removal condition is exactly the drift the
 * file exists to prevent.
 *
 * @param {unknown} json
 * @returns {Array<{ key: string, range: string, reason: string, removeWhen: string }>}
 */
export function parseOverridesFile(json) {
  if (!isRecord(json) || !Array.isArray(json.overrides)) {
    throw new Error("overrides file must be an object with an `overrides` array");
  }
  return json.overrides.map((raw, i) => {
    if (!isRecord(raw) || !nonEmpty(raw.key)) {
      throw new Error(`overrides entry ${i} needs a \`key\``);
    }
    const unknown = Object.keys(raw).filter((f) => !ENTRY_FIELDS.has(f));
    if (unknown.length > 0) {
      throw new Error(`overrides entry ${raw.key} has unknown field(s): ${unknown.join(", ")}`);
    }
    for (const f of ["range", "reason", "removeWhen"]) {
      if (!nonEmpty(raw[f])) {
        throw new Error(`overrides entry ${raw.key} needs a non-empty \`${f}\``);
      }
    }
    return { key: raw.key, range: raw.range, reason: raw.reason, removeWhen: raw.removeWhen };
  });
}

/**
 * Mismatches between package.json `overrides` and the documented entries.
 *
 * @param {unknown} overrides - the raw package.json value.
 * @param {Array<{key: string, range: string}>} documented
 * @param {string} overridesFile - path, for messages.
 * @returns {string[]}
 */
export function overrideProblems(overrides, documented, overridesFile) {
  if (overrides !== undefined && !isRecord(overrides)) {
    return ["package.json `overrides` must be an object."];
  }
  const declared = overrides ?? {};
  const problems = [];
  const byKey = new Map();
  for (const e of documented) {
    if (byKey.has(e.key)) problems.push(`${overridesFile} lists \`${e.key}\` twice.`);
    byKey.set(e.key, e);
  }
  for (const [key, value] of Object.entries(declared)) {
    if (typeof value !== "string") {
      problems.push(
        `override \`${key}\` is nested. Flatten it to one key and one range so ${overridesFile} can document it.`,
      );
      continue;
    }
    const e = byKey.get(key);
    if (!e) {
      problems.push(
        `override \`${key}\` has no entry in ${overridesFile}. Add one with why a dependent needs it and when it can be deleted.`,
      );
    } else if (e.range !== value) {
      problems.push(
        `override \`${key}\` is "${value}" in package.json but "${e.range}" in ${overridesFile}.`,
      );
    }
  }
  for (const e of byKey.values()) {
    if (!Object.hasOwn(declared, e.key)) {
      problems.push(
        `${overridesFile} documents \`${e.key}\`, but package.json has no such override. Delete the stale entry.`,
      );
    }
  }
  return problems;
}

/**
 * Run the lockfile gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `lockfile` config block.
 * @returns {{ ok: boolean, packages: number, violations: Array<{name: string, reason: string}>, error?: string, lockfile: string }}
 */
export function runLockfile({ root, config = {} }) {
  const lockfile = config.lockfile ?? LOCKFILE_DEFAULTS.lockfile;
  const allowedRegistry = config.allowedRegistry ?? LOCKFILE_DEFAULTS.allowedRegistry;
  const singleCopy = config.singleCopy ?? LOCKFILE_DEFAULTS.singleCopy;
  const overridesFile = config.overridesFile ?? LOCKFILE_DEFAULTS.overridesFile;
  const fail = (error) => ({ ok: false, packages: 0, violations: [], error, lockfile });

  const lockPath = join(root, lockfile);
  if (!existsSync(lockPath)) {
    return fail(
      `${lockfile} not found. Commit a lockfile, set lockfile.lockfile, or drop this gate from your tiers.`,
    );
  }
  let lock;
  try {
    lock = JSON.parse(readFileSync(lockPath, "utf8"));
  } catch (err) {
    return fail(`cannot parse ${lockfile}: ${err.message}`);
  }
  if (!isRecord(lock.packages)) {
    return fail(
      `${lockfile} has no \`packages\` map — expected lockfileVersion 2 or 3. Regenerate it with a current npm.`,
    );
  }
  const names = Object.keys(lock.packages);
  if (names.length === 0) {
    return fail(`${lockfile} lists no packages — it is truncated or was merged by hand.`);
  }

  let pkg = {};
  const pkgPath = join(root, "package.json");
  if (existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    } catch (err) {
      return fail(`cannot parse package.json: ${err.message}`);
    }
  }

  let documented = [];
  const overridesPath = join(root, overridesFile);
  if (existsSync(overridesPath)) {
    try {
      documented = parseOverridesFile(JSON.parse(readFileSync(overridesPath, "utf8")));
    } catch (err) {
      return fail(`cannot read ${overridesFile}: ${err.message}`);
    }
  }

  const violations = [
    ...sourceViolations(lock.packages, allowedRegistry),
    ...duplicateViolations(names, singleCopy),
    ...overrideProblems(pkg.overrides, documented, overridesFile).map((reason) => ({
      name: "package.json",
      reason,
    })),
  ];
  return {
    ok: violations.length === 0,
    packages: names.length - (Object.hasOwn(lock.packages, "") ? 1 : 0),
    violations,
    lockfile,
  };
}

export default runLockfile;
