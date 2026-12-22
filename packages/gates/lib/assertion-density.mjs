// IV gate: assertion-density.
//
// Fails on a test file with at least `minTests` test blocks and at most
// `maxDensity` assertions per test block (defaults 4 and 1.5).
//
// Why: an agent asked to "add tests" can produce a wide, shallow suite — many
// `it()` blocks that each call the code and assert almost nothing. Per-test
// lint rules catch a block with zero assertions; this catches the file-level
// shape where every block clears that bar by the barest margin. Coverage
// rises, confidence does not.
//
// Counting is line-based on purpose (this judges a whole file):
//   - a test block is a statement-leading `it(` / `test(` (chained modifiers
//     such as `it.only(` count). An `.each` table is NOT a block: its rows
//     are data through one body, and its assertions still count.
//   - an assertion is any match of `assertionPatterns` (default `expect(`,
//     `expect.soft(`, `assert(`, `assert.<fn>(`, `t.assert.<fn>(`).
//   - an exact whole-value match (`exactPatterns`, default toEqual,
//     toStrictEqual, toMatchInlineSnapshot, deepEqual, deepStrictEqual, not
//     negated) counts twice, capped at the assertion count: one exact match
//     pins as much as several piecemeal assertions.
//
// Config (`assertionDensity`):
//   testGlobs         - default **/*.test.*, **/*.spec.*, **/__tests__/**/*.*.
//   excludeGlobs      - default [] (add fixtures directories here).
//   minTests          - files with fewer blocks are not judged. Default 4.
//   maxDensity        - fail at or below this ratio. Default 1.5.
//   assertionPatterns - regex sources (global flag added).
//   exactPatterns     - regex sources (global flag added).
//
// Escape hatch: `excludeGlobs` for a file that is not a test suite (a
// fixture that happens to match a test glob). For a real suite, add the
// missing assertions.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listTrackedAndUntracked } from "./git-base.mjs";
import { globMatcher } from "./glob.mjs";

export const ASSERTION_DENSITY_DEFAULTS = {
  testGlobs: ["**/*.test.*", "**/*.spec.*", "**/__tests__/**/*.*"],
  excludeGlobs: [],
  minTests: 4,
  maxDensity: 1.5,
  assertionPatterns: [
    String.raw`\bexpect(?:\.soft)?\s*\(`,
    String.raw`(?<![.\w])assert(?:\.\w+)?\s*\(`,
    String.raw`\bt\.assert\.\w+\s*\(`,
  ],
  exactPatterns: [
    String.raw`(?<!\.not)\.(?:toEqual|toStrictEqual|toMatchInlineSnapshot)\s*\(`,
    String.raw`\bassert\.(?:deepEqual|deepStrictEqual)\s*\(`,
  ],
};

const TEST_BLOCK_RE = /^\s*(?:it|test)(?!(?:\.\w+)*\.each\b)(?:\.\w+)*\s*(?:\(|`)/gm;
const CODE_FILE_RE = /\.(?:[cm]?[jt]sx?)$/;

function countAll(text, sources) {
  return sources.reduce((n, src) => n + (text.match(new RegExp(src, "g")) ?? []).length, 0);
}

/**
 * Measure one test file's assertion density.
 *
 * @param {string} text
 * @param {object} [opts]
 * @param {string[]} [opts.assertionPatterns]
 * @param {string[]} [opts.exactPatterns]
 * @returns {{ tests: number, assertions: number, exact: number, density: number }}
 */
export function measureDensity(text, opts = {}) {
  const assertionPatterns = opts.assertionPatterns ?? ASSERTION_DENSITY_DEFAULTS.assertionPatterns;
  const exactPatterns = opts.exactPatterns ?? ASSERTION_DENSITY_DEFAULTS.exactPatterns;
  const tests = (text.match(TEST_BLOCK_RE) ?? []).length;
  const assertions = countAll(text, assertionPatterns);
  const exact = Math.min(countAll(text, exactPatterns), assertions);
  const density = tests === 0 ? Infinity : (assertions + exact) / tests;
  return { tests, assertions, exact, density };
}

/**
 * Run the assertion-density gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `assertionDensity` config block.
 * @returns {{ ok: boolean, scanned: number, findings: Array<{ file: string, tests: number, assertions: number, exact: number, density: number }> }}
 */
export function runAssertionDensity({ root, config = {} }) {
  const o = { ...ASSERTION_DENSITY_DEFAULTS, ...config };
  const isTest = globMatcher(o.testGlobs);
  const isExcluded = globMatcher(o.excludeGlobs);
  const files = listTrackedAndUntracked(root).filter(
    (p) => CODE_FILE_RE.test(p) && isTest(p) && !isExcluded(p),
  );

  const findings = [];
  let scanned = 0;
  for (const file of files) {
    let text;
    try {
      text = readFileSync(join(root, file), "utf8");
    } catch (err) {
      // Listed by git but unreadable (deleted in the worktree): not a density
      // finding, but say so rather than skip it silently.
      console.warn(`[assertion-density] cannot read ${file} (${err.code ?? err.message})`);
      continue;
    }
    scanned += 1;
    const m = measureDensity(text, o);
    if (m.tests >= o.minTests && m.density <= o.maxDensity) {
      findings.push({ file, ...m });
    }
  }
  return { ok: findings.length === 0, scanned, findings };
}

export default runAssertionDensity;
