// IV gate: new-file-has-test.
//
// Fails when a source file ADDED since the base ref, under the configured
// source globs, is not imported — directly or transitively — by any test
// file. Type-only imports do not count: TypeScript erases them, so they
// execute nothing.
//
// Why: a new module can reach the main branch at 0% coverage because no test
// ever loads it, and a coverage floor that only runs in a slow tier catches
// that late or never. This is the cheap static half: one git diff plus one
// pass over the test tree answers "does any test execute this new file?".
// It does not measure coverage; a shallow test still passes here and is the
// coverage floors' job.
//
// What counts as an edge: `import ... from "x"`, `export ... from "x"`,
// `import "x"`, `import("x")`, `require("x")` — with comments stripped, so a
// path named in prose is not an edge. `import type` / `export type` are
// dropped; an inline `import { type X }` still counts because the statement
// runs. Relative specifiers and configured aliases (default `@/` → `src/`)
// are resolved with the usual extension and index-file probing; a `.js`
// specifier also resolves to its `.ts` source.
//
// Base: env BASE_REF → config `baseRef` → "origin/main", at the merge-base.
// Added means committed, staged or untracked since then. Skips with a note
// when the base ref is not a commit in this clone.
//
// Config (`newFileHasTest`):
//   sourceGlobs      - default ["src/lib/**", "src/app/actions/**"].
//   sourceExtensions - default ts, tsx, js, jsx, mjs, cjs, mts, cts.
//   testGlobs        - default **/*.test.*, **/*.spec.*, **/__tests__/**,
//                      test/**, tests/**.
//   excludeTestGlobs - test files whose imports do not count (out-of-process
//                      runners instrument nothing). Default ["e2e/**"].
//   aliases          - { "<prefix>": "<dir>/" }. Default { "@/": "src/" }.
//   allowlist        - [{ file, reason }] new files exempt from the rule.
//   baseRef          - default "origin/main".
//
// Escape hatch: an `allowlist` entry with a reason (generated code, a pure
// type module, a file only an e2e suite can reach).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addedFiles, listTrackedAndUntracked, resolveBase } from "./git-base.mjs";
import { globMatcher } from "./glob.mjs";

export const NEW_FILE_HAS_TEST_DEFAULTS = {
  sourceGlobs: ["src/lib/**", "src/app/actions/**"],
  sourceExtensions: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"],
  testGlobs: ["**/*.test.*", "**/*.spec.*", "**/__tests__/**", "test/**", "tests/**"],
  excludeTestGlobs: ["e2e/**"],
  aliases: { "@/": "src/" },
  allowlist: [],
  baseRef: "origin/main",
};

/**
 * Remove line and block comments. String literals are kept (specifiers live
 * in them); a `//` preceded by `:` is kept so URLs survive.
 *
 * @param {string} source
 * @returns {string}
 */
export function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

const FROM_CLAUSE_RE = /\b(import|export)\b([^;'"]*)\bfrom\s*["']([^"']+)["']/g;
const BARE_IMPORT_RE = /\bimport\s+["']([^"']+)["']/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"']+)["']/g;
const REQUIRE_RE = /\brequire\s*\(\s*["']([^"']+)["']/g;

/**
 * Every module specifier `source` loads at run time.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function runtimeSpecifiers(source) {
  const code = stripComments(source);
  const out = [];
  for (const m of code.matchAll(FROM_CLAUSE_RE)) {
    if (/^\s*type\s/.test(m[2])) continue;
    out.push(m[3]);
  }
  for (const re of [BARE_IMPORT_RE, DYNAMIC_IMPORT_RE, REQUIRE_RE]) {
    for (const m of code.matchAll(re)) out.push(m[1]);
  }
  return out;
}

function dirnamePosix(p) {
  const cut = p.lastIndexOf("/");
  return cut === -1 ? "" : p.slice(0, cut);
}

function joinPosix(dir, spec) {
  const parts = dir === "" ? [] : dir.split("/");
  for (const seg of spec.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

/**
 * Resolve a specifier to a repo file, or null for a package or a miss.
 *
 * @param {string} from - importing file (root-relative).
 * @param {string} spec
 * @param {(p: string) => boolean} exists
 * @param {Record<string, string>} aliases
 * @param {string[]} extensions
 * @returns {string|null}
 */
export function resolveSpecifier(from, spec, exists, aliases, extensions) {
  let base = null;
  for (const [prefix, dir] of Object.entries(aliases)) {
    if (spec.startsWith(prefix)) {
      base = joinPosix("", `${dir}${spec.slice(prefix.length)}`);
      break;
    }
  }
  if (base === null) {
    if (!spec.startsWith(".")) return null;
    base = joinPosix(dirnamePosix(from), spec);
  }
  const candidates = [base];
  const jsExt = /\.(m|c)?jsx?$/.exec(base);
  if (jsExt) {
    const stem = base.slice(0, -jsExt[0].length);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`);
  }
  for (const ext of extensions) candidates.push(`${base}.${ext}`);
  for (const ext of extensions) candidates.push(`${base}/index.${ext}`);
  return candidates.find((c) => exists(c)) ?? null;
}

/**
 * Every repo module reachable from `entryPoints` over runtime imports.
 *
 * @param {string[]} entryPoints
 * @param {(p: string) => string|null} readSource
 * @param {(p: string) => boolean} exists
 * @param {Record<string, string>} aliases
 * @param {string[]} extensions
 * @returns {Set<string>}
 */
export function reachableModules(entryPoints, readSource, exists, aliases, extensions) {
  const targetsOf = (p) => {
    const src = readSource(p);
    if (src === null) return [];
    return runtimeSpecifiers(src)
      .map((s) => resolveSpecifier(p, s, exists, aliases, extensions))
      .filter((t) => t !== null);
  };
  const reached = new Set();
  const queue = entryPoints.flatMap(targetsOf);
  while (queue.length > 0) {
    const next = queue.pop();
    if (reached.has(next)) continue;
    reached.add(next);
    queue.push(...targetsOf(next));
  }
  return reached;
}

/**
 * Run the new-file-has-test gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `newFileHasTest` config block.
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @returns {{ ok: boolean, skipped?: boolean, reason?: string, base?: string, added: string[], untested: string[], allowlisted: string[], tests: number, error?: string }}
 */
export function runNewFileHasTest({ root, config = {}, env = process.env }) {
  const o = { ...NEW_FILE_HAS_TEST_DEFAULTS, ...config };
  const empty = { added: [], untested: [], allowlisted: [], tests: 0 };

  const badAllow = o.allowlist.filter((a) => !a?.file || !a?.reason?.trim?.());
  if (badAllow.length > 0) {
    return {
      ok: false,
      ...empty,
      error: `newFileHasTest.allowlist entries need { file, reason }: ${JSON.stringify(badAllow)}`,
    };
  }

  const base = resolveBase(root, o, env);
  if (base.mergeBase === null) {
    return { ok: true, skipped: true, reason: base.reason, ...empty };
  }

  const isSource = globMatcher(o.sourceGlobs);
  const isTest = globMatcher(o.testGlobs);
  const isExcludedTest = globMatcher(o.excludeTestGlobs);
  const extRe = new RegExp(`\\.(${o.sourceExtensions.join("|")})$`);
  const isCode = (p) => extRe.test(p) && !/\.d\.[mc]?ts$/.test(p);

  const all = listTrackedAndUntracked(root);
  const files = new Set(all);
  const tests = all.filter((p) => isCode(p) && isTest(p) && !isExcludedTest(p));
  const allow = new Set(o.allowlist.map((a) => a.file));

  const added = addedFiles(root, base.mergeBase).filter(
    (p) => isSource(p) && isCode(p) && !isTest(p) && files.has(p),
  );

  const cache = new Map();
  const readSource = (p) => {
    if (!cache.has(p)) {
      let text = null;
      try {
        text = readFileSync(join(root, p), "utf8");
      } catch (err) {
        // A listed file that cannot be read yields fewer reached modules, so
        // the gate reports MORE untested files, never fewer: it fails closed.
        console.warn(`[new-file-has-test] cannot read ${p} (${err.code ?? err.message})`);
      }
      cache.set(p, text);
    }
    return cache.get(p);
  };
  const reached = reachableModules(
    tests,
    readSource,
    (p) => files.has(p),
    o.aliases,
    o.sourceExtensions,
  );

  const untested = [];
  const allowlisted = [];
  for (const p of added) {
    if (reached.has(p)) continue;
    if (allow.has(p)) allowlisted.push(p);
    else untested.push(p);
  }
  return {
    ok: untested.length === 0,
    base: base.ref,
    added,
    untested,
    allowlisted,
    tests: tests.length,
  };
}

export default runNewFileHasTest;
