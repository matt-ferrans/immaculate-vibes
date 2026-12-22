// IV runner: tiered gate runs with a verdict cache.
//
// `iv-gate run <tier>` runs an ordered list of steps. A step is a gate name
// (run in-process) or `{ name, cmd }` (a shell command). Tiers come from
// config `tiers`; the defaults are:
//
//   fast  - the cheap static gates (seconds). Stops at the first failure.
//   heavy - fast, then the diff/test-shape gates, then `commands.heavy`
//           (default `npm test`). Runs every step and reports each exit code.
//   full  - heavy, then new-dependencies (network), then `commands.full`.
//
// A tier entry may also be "tier:<name>" to include another tier's steps.
// Order is the contract: cheapest first, so a typo fails in seconds.
//
// Why tiers: the checks worth running on every push are not the checks worth
// running before review or release. One command per moment, each enforced by
// a hook, keeps the cheap tier cheap enough that nobody is tempted to skip it.
//
// Cache: after a COMPLETE success, a verdict is written under
// `<git-common-dir>/iv/gate-cache/<key>`, where key = sha256 of
//   - the working-tree id: `git write-tree` over a throwaway copy of the
//     index with every tracked change and untracked, non-ignored file added,
//     so staged, unstaged and committed forms of one tree agree;
//   - the resolved tier steps as JSON;
//   - the base ref (env BASE_REF, else origin/main) and the commit it names,
//     because diff-scoped gates answer a different question on a moved base;
//   - the Node version, the IV gates version, and a digest of the IV gates
//     source.
// A matching key skips the run with a note. `--no-cache` forces a run (and
// re-stores on success). A failure is never stored. Any cache error degrades
// to a full run: the cache can cost time, never correctness. The store sits
// in the shared git directory, so new worktrees start warm.
//
// Heavy pass record: when the tier named `heavy` passes on a clean worktree
// whose HEAD did not change during the run (or is a cache hit on a clean
// worktree), `<git-common-dir>/iv/gate-heavy/<HEAD sha>` is written (see
// lib/heavy-pass.mjs). A dirty tree passes but records nothing.
//
// Escape hatch: env IV_GATE_SKIP=1 passes without running anything, prints a
// loud banner, and is never cached or recorded.
//
// Config (top level of iv.config):
//   tiers          - { <tier>: Array<string | { name, cmd }> }; replaces the
//                    default for that tier.
//   commands       - { heavy: [...], full: [...] } shell steps appended to
//                    the default heavy/full tiers. Default heavy:
//                    [{ name: "test", cmd: "npm test" }], full: [].
//   failFastTiers  - tiers that stop at the first failure. Default ["fast"].

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { baseRefName, gitCommonDir, tryGit } from "./git-base.mjs";
import { recordHeavyPass } from "./heavy-pass.mjs";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const FAST_GATES = [
  "agent-context-size",
  "doc-paths",
  "prompt-injection",
  "banned-patterns",
  "spelling",
  "lockfile",
  "changesets",
  "permissions-sync",
];
export const HEAVY_GATES = [
  "new-file-has-test",
  "assertion-density",
  "coverage-floors",
  "mutation-floors",
];
export const FULL_GATES = ["new-dependencies"];

export const TIERS_DEFAULTS = {
  commands: { heavy: [{ name: "test", cmd: "npm test" }], full: [] },
  failFastTiers: ["fast"],
};

/**
 * The default tier definitions for a config.
 *
 * @param {object} config - the whole iv.config object.
 * @returns {Record<string, Array<string|{name: string, cmd: string}>>}
 */
export function defaultTiers(config = {}) {
  const commands = { ...TIERS_DEFAULTS.commands, ...(config.commands ?? {}) };
  return {
    fast: [...FAST_GATES],
    heavy: ["tier:fast", ...HEAVY_GATES, ...(commands.heavy ?? [])],
    full: ["tier:heavy", ...FULL_GATES, ...(commands.full ?? [])],
  };
}

/**
 * Resolve a tier to its flat step list.
 *
 * @param {object} config - the whole iv.config object.
 * @param {string} tier
 * @param {Set<string>} gateNames - registered gate names.
 * @returns {Array<{ kind: "gate", name: string } | { kind: "cmd", name: string, cmd: string }>}
 */
export function resolveTier(config, tier, gateNames) {
  const tiers = { ...defaultTiers(config), ...(config.tiers ?? {}) };
  const seen = new Set();
  const expand = (name, stack) => {
    if (!Object.hasOwn(tiers, name)) {
      throw new TierError(`unknown tier "${name}" (known: ${Object.keys(tiers).join(", ")})`);
    }
    if (stack.includes(name)) {
      throw new TierError(`tier include cycle: ${[...stack, name].join(" → ")}`);
    }
    const out = [];
    for (const entry of tiers[name]) {
      if (typeof entry === "string" && entry.startsWith("tier:")) {
        out.push(...expand(entry.slice(5), [...stack, name]));
      } else if (typeof entry === "string") {
        if (!gateNames.has(entry)) throw new TierError(`tier "${name}": unknown gate "${entry}"`);
        out.push({ kind: "gate", name: entry });
      } else if (entry && typeof entry.cmd === "string" && entry.cmd.trim()) {
        out.push({ kind: "cmd", name: entry.name || entry.cmd, cmd: entry.cmd });
      } else {
        throw new TierError(`tier "${name}": bad entry ${JSON.stringify(entry)}`);
      }
    }
    return out;
  };
  // A step reached twice (two includes of one tier) runs once.
  return expand(tier, []).filter((s) => {
    const id = s.kind === "gate" ? `gate:${s.name}` : `cmd:${s.name}:${s.cmd}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** A tier-definition error (unknown tier or gate); the CLI exits 2. */
export class TierError extends Error {}

/**
 * The working-tree id: `git write-tree` over a throwaway copy of the index
 * with every change and untracked, non-ignored file added. Null on error.
 *
 * @param {string} root
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string|null}
 */
export function workingTreeId(root, env = process.env) {
  let dir = "";
  try {
    dir = mkdtempSync(join(tmpdir(), "iv-gate-index-"));
    const index = join(dir, "index");
    const realIndex = tryGit(root, ["rev-parse", "--git-path", "index"]);
    if (realIndex !== null && existsSync(resolve(root, realIndex.trim()))) {
      // Copying the real index keeps git's stat cache, so `add -A` only
      // re-hashes files that changed.
      copyFileSync(resolve(root, realIndex.trim()), index);
    }
    const gitEnv = { ...env, GIT_INDEX_FILE: index };
    if (tryGit(root, ["add", "-A"], { env: gitEnv }) === null) return null;
    const tree = tryGit(root, ["write-tree"], { env: gitEnv });
    return tree === null ? null : tree.trim();
  } catch (err) {
    console.warn(`iv-gate: cannot hash the working tree (${err.message}); running uncached.`);
    return null;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

function packageFingerprint() {
  const pkg = JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8"));
  const h = createHash("sha256");
  for (const sub of ["bin", "lib"]) {
    const dir = join(PACKAGE_DIR, sub);
    for (const f of readdirSync(dir).sort()) {
      h.update(`${sub}/${f}\0`);
      h.update(readFileSync(join(dir, f)));
    }
  }
  return { version: pkg.version, digest: h.digest("hex") };
}

/**
 * Compute the cache key for a tier run, or null when any input is missing.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {Array} opts.steps
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @returns {string|null}
 */
export function tierCacheKey({ root, steps, env = process.env }) {
  try {
    const tree = workingTreeId(root, env);
    if (tree === null) return null;
    const ref = baseRefName({}, env);
    const baseSha = tryGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    const iv = packageFingerprint();
    return createHash("sha256")
      .update(
        JSON.stringify({
          tree,
          steps,
          baseRef: ref,
          baseSha: baseSha === null ? null : baseSha.trim(),
          node: process.version,
          ivVersion: iv.version,
          ivDigest: iv.digest,
        }),
      )
      .digest("hex");
  } catch (err) {
    console.warn(`iv-gate: cannot compute the cache key (${err.message}); running uncached.`);
    return null;
  }
}

/**
 * The verdict-cache directory: `<git-common-dir>/iv/gate-cache`.
 *
 * @param {string} root
 * @returns {string}
 */
export function cacheDir(root) {
  return join(gitCommonDir(root), "iv", "gate-cache");
}

function cacheHit(root, key) {
  try {
    return existsSync(join(cacheDir(root), key));
  } catch (err) {
    console.warn(`iv-gate: cannot read the gate cache (${err.message}); running.`);
    return false;
  }
}

function cacheStore(root, key, record) {
  try {
    const dir = cacheDir(root);
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `.${key}.${process.pid}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(record)}\n`);
    renameSync(tmp, join(dir, key));
    return true;
  } catch (err) {
    console.warn(`iv-gate: cannot write the gate cache (${err.message}); the pass stands.`);
    return false;
  }
}

function headSha(root) {
  const out = tryGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return out === null ? null : out.trim();
}

function isClean(root) {
  const out = tryGit(root, ["status", "--porcelain", "--untracked-files=normal"]);
  return out !== null && out.trim() === "";
}

function maybeRecordHeavy(root, tier, startSha, startClean, log) {
  if (tier !== "heavy") return null;
  const endSha = headSha(root);
  if (startSha === null || !startClean || !isClean(root) || endSha !== startSha) {
    log(
      "iv-gate: heavy tier passed, but the worktree was not one clean commit for the whole run, " +
        "so no pass is recorded. Commit, then run it again.",
    );
    return { recorded: false, sha: endSha };
  }
  const path = recordHeavyPass(root, startSha, { tier });
  log(`iv-gate: heavy pass recorded for ${startSha.slice(0, 12)} (${path}).`);
  return { recorded: true, sha: startSha, path };
}

/**
 * Run a tier.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} opts.config - the whole iv.config object.
 * @param {string} opts.tier
 * @param {Record<string, { run: Function, render: Function }>} opts.gates
 * @param {boolean} [opts.useCache] - default true.
 * @param {boolean} [opts.quiet] - suppress gate rendering (JSON mode).
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {(msg: string) => void} [opts.log]
 * @returns {Promise<{ ok: boolean, tier: string, steps: Array, cached: boolean, skippedByEnv?: boolean, key: string|null, heavyRecord: object|null }>}
 */
export async function runTier({
  root,
  config,
  tier,
  gates,
  useCache = true,
  quiet = false,
  env = process.env,
  log = (m) => console.error(m),
}) {
  const steps = resolveTier(config, tier, new Set(Object.keys(gates)));

  if (env.IV_GATE_SKIP === "1") {
    log(
      "\n" +
        "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!\n" +
        `!!  IV_GATE_SKIP=1 — the ${tier} tier was NOT run.\n` +
        "!!  Nothing was checked. This pass is not cached or recorded.\n" +
        "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!\n",
    );
    return { ok: true, tier, steps: [], cached: false, skippedByEnv: true, key: null, heavyRecord: null };
  }

  const startSha = headSha(root);
  const startClean = isClean(root);
  const key = tierCacheKey({ root, steps, env });

  if (useCache && key !== null && cacheHit(root, key)) {
    log(`iv-gate: ${tier} tier — cached pass for this exact tree and tier (key ${key.slice(0, 12)}). Use --no-cache to rerun.`);
    const heavyRecord = maybeRecordHeavy(root, tier, startSha, startClean, log);
    return { ok: true, tier, steps: [], cached: true, key, heavyRecord };
  }

  const failFast = (config.failFastTiers ?? TIERS_DEFAULTS.failFastTiers).includes(tier);
  const results = [];
  for (const step of steps) {
    const started = Date.now();
    if (!quiet) log(`\n=== ${step.name} ===`);
    let ok;
    let exitCode;
    let detail;
    if (step.kind === "gate") {
      try {
        const gate = gates[step.name];
        const r = await gate.run({ root, config, flags: [] });
        if (!quiet) gate.render(r);
        ok = r.ok;
        exitCode = r.ok ? 0 : 1;
        detail = r;
      } catch (err) {
        ok = false;
        exitCode = 2;
        detail = { error: err?.message ?? String(err) };
        log(`iv-gate: ${step.name} crashed: ${err?.stack ?? err}`);
      }
    } else {
      const r = spawnSync(step.cmd, {
        cwd: root,
        env,
        shell: true,
        stdio: quiet ? ["ignore", "ignore", "inherit"] : "inherit",
      });
      exitCode = r.error ? 127 : (r.status ?? 1);
      ok = exitCode === 0;
      if (r.error) log(`iv-gate: cannot start "${step.cmd}": ${r.error.message}`);
    }
    results.push({ name: step.name, kind: step.kind, ok, exitCode, ms: Date.now() - started, detail });
    if (!ok && failFast) break;
  }

  const ran = results.length;
  const ok = ran === steps.length && results.every((r) => r.ok);
  log(
    `\n${tier}: ${results.map((r) => `${r.name}=${r.exitCode}`).join("  ")}` +
      (ran < steps.length ? `  (stopped; ${steps.length - ran} step(s) not run)` : ""),
  );
  if (!ok) {
    log(`iv-gate: ${tier} tier FAILED — fix the first failing step above, then rerun.`);
    return { ok, tier, steps: results, cached: false, key, heavyRecord: null };
  }

  log(`iv-gate: ${tier} tier passed (${ran} step(s)).`);
  if (key !== null) {
    cacheStore(root, key, { tier, at: new Date().toISOString(), steps: results.map((r) => r.name) });
  }
  const heavyRecord = maybeRecordHeavy(root, tier, startSha, startClean, log);
  return { ok, tier, steps: results, cached: false, key, heavyRecord };
}

export default runTier;
