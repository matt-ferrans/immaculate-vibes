// IV gate: new-dependencies.
//
// Fails when a dependency added to package.json since the base ref does not
// exist on the registry (HTTP 404), and when the registry cannot be reached
// to verify one (a network failure is an error, never a silent pass). Warns
// on a package first published fewer than `minAgeDays` days ago.
//
// Why: AI coding agents invent plausible package names, and attackers
// pre-register those invented names with malware ("slopsquatting"). `npm
// audit` only knows about real packages with known advisories; it says
// nothing about a name an agent made up. A 404 for a newly added name is the
// signature of a hallucinated or typo'd package. A very young package is the
// signature of a freshly registered squat, so it gets a human glance.
//
// Base: env BASE_REF → config `baseRef` → "origin/main", compared at the
// merge-base (lib/git-base.mjs). A base that is not a commit in this clone
// skips the gate with a note.
//
// Config (`newDependencies`):
//   baseRef      - default "origin/main" (env BASE_REF wins).
//   registry     - default "https://registry.npmjs.org".
//   minAgeDays   - warn below this age. Default 30.
//   timeoutMs    - per-request timeout. Default 10000.
//   packageFiles - package.json files compared. Default ["package.json"].
//   fields       - dependency maps read. Default dependencies,
//                  devDependencies, optionalDependencies, peerDependencies.
//
// Specs that do not come from the registry by name (file:, link:,
// workspace:, git URLs, tarball URLs) are not looked up; an `npm:` alias is
// looked up by the aliased name. The lockfile gate polices where those
// resolve.
//
// Escape hatch: none for a 404 (fix the name). For a network failure, rerun
// where the registry is reachable.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileAtCommit, resolveBase } from "./git-base.mjs";

export const NEW_DEPENDENCIES_DEFAULTS = {
  baseRef: "origin/main",
  registry: "https://registry.npmjs.org",
  minAgeDays: 30,
  timeoutMs: 10_000,
  packageFiles: ["package.json"],
  fields: ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"],
};

const NON_REGISTRY_SPEC = /^(file:|link:|workspace:|portal:|git\+|git:|github:|gitlab:|bitbucket:|https?:)/;

/**
 * Map of dependency name → spec across the configured fields.
 *
 * @param {string} json - package.json text.
 * @param {string[]} fields
 * @returns {Map<string, string>}
 */
export function dependencySpecs(json, fields) {
  const parsed = JSON.parse(json);
  const out = new Map();
  for (const f of fields) {
    for (const [name, spec] of Object.entries(parsed[f] ?? {})) {
      out.set(name, String(spec));
    }
  }
  return out;
}

/**
 * The registry name to look up for one dependency, or null when the spec does
 * not come from the registry by name.
 *
 * @param {string} name
 * @param {string} spec
 * @returns {string|null}
 */
export function registryName(name, spec) {
  if (spec.startsWith("npm:")) {
    const target = spec.slice(4);
    const at = target.lastIndexOf("@");
    return at > 0 ? target.slice(0, at) : target;
  }
  if (NON_REGISTRY_SPEC.test(spec) || /^[\w.-]+\/[\w.-]+(#.*)?$/.test(spec)) {
    // The last pattern is the `owner/repo` GitHub shorthand.
    return null;
  }
  return name;
}

/**
 * Verify one package against the registry.
 *
 * @param {string} name
 * @param {object} opts
 * @param {typeof fetch} opts.fetch
 * @param {string} opts.registry
 * @param {number} opts.timeoutMs
 * @param {number} opts.minAgeDays
 * @param {number} opts.now - epoch ms.
 * @returns {Promise<{ kind: "ok"|"missing"|"young"|"error", ageDays?: number, detail?: string }>}
 */
export async function verifyPackage(name, { fetch: doFetch, registry, timeoutMs, minAgeDays, now }) {
  const url = `${registry.replace(/\/+$/, "")}/${name.replace("/", "%2f")}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await doFetch(url, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (res.status === 404) return { kind: "missing" };
    if (!res.ok) return { kind: "error", detail: `registry returned HTTP ${res.status}` };
    const body = await res.json();
    const created = body?.time?.created;
    if (created) {
      const ageDays = (now - new Date(created).getTime()) / 86_400_000;
      if (ageDays < minAgeDays) {
        return { kind: "young", ageDays: Math.max(0, Math.round(ageDays)) };
      }
    }
    return { kind: "ok" };
  } catch (err) {
    return { kind: "error", detail: err?.message ?? String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run the new-dependencies gate. Async: it queries the registry.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `newDependencies` config block.
 * @param {typeof fetch} [opts.fetch] - injectable for tests; defaults to global fetch.
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {number} [opts.now] - epoch ms, injectable for tests.
 * @returns {Promise<{ ok: boolean, skipped?: boolean, reason?: string, base?: string, added: string[], missing: string[], young: Array<{name: string, ageDays: number}>, errors: Array<{name: string, detail: string}>, verified: string[], notLookedUp: string[] }>}
 */
export async function runNewDependencies({
  root,
  config = {},
  fetch: doFetch = globalThis.fetch,
  env = process.env,
  now = Date.now(),
}) {
  const o = { ...NEW_DEPENDENCIES_DEFAULTS, ...config };
  const empty = { added: [], missing: [], young: [], errors: [], verified: [], notLookedUp: [] };

  const base = resolveBase(root, o, env);
  if (base.mergeBase === null) {
    return { ok: true, skipped: true, reason: base.reason, ...empty };
  }

  const added = new Map();
  for (const file of o.packageFiles) {
    const headPath = join(root, file);
    if (!existsSync(headPath)) continue;
    const head = dependencySpecs(readFileSync(headPath, "utf8"), o.fields);
    const baseText = fileAtCommit(root, base.mergeBase, file);
    const before = baseText === null ? new Map() : dependencySpecs(baseText, o.fields);
    for (const [name, spec] of head) {
      if (!before.has(name)) added.set(name, spec);
    }
  }

  const result = { ...empty, base: base.ref, added: [...added.keys()].sort() };
  if (added.size === 0) {
    return { ok: true, ...result };
  }
  if (typeof doFetch !== "function") {
    return {
      ok: false,
      ...result,
      errors: [{ name: "(all)", detail: "no fetch implementation available (Node >= 20 required)" }],
    };
  }

  for (const name of result.added) {
    const lookup = registryName(name, added.get(name));
    if (lookup === null) {
      result.notLookedUp.push(name);
      continue;
    }
    const v = await verifyPackage(lookup, {
      fetch: doFetch,
      registry: o.registry,
      timeoutMs: o.timeoutMs,
      minAgeDays: o.minAgeDays,
      now,
    });
    if (v.kind === "missing") result.missing.push(lookup);
    else if (v.kind === "error") result.errors.push({ name: lookup, detail: v.detail });
    else {
      if (v.kind === "young") result.young.push({ name: lookup, ageDays: v.ageDays });
      result.verified.push(lookup);
    }
  }

  return { ok: result.missing.length === 0 && result.errors.length === 0, ...result };
}

export default runNewDependencies;
