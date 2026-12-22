// IV gate: coverage-floors.
//
// Fails when the branch lowers or removes a coverage threshold in the
// coverage floors file (default `coverage-thresholds.json`) versus the
// merge-base with the base ref, unless `floorNotes` carries a new written
// reason for that floor.
//
// Why: when a file is hard to test, the cheapest way to turn a red coverage
// run green is to lower the number. Each such edit looks reasonable on its
// own and none of them is reviewed as policy, so the floor erodes one
// "temporary" step at a time. Floors only go up; a deliberate drop leaves its
// reason in the diff, where a reviewer sees it.
//
// File format (JSON only; the gate does not parse test-runner config, so
// have your runner read its thresholds from this file):
//
//   {
//     "global": { "lines": 80, "branches": 70, "functions": 80, "statements": 80 },
//     "files": { "src/lib/parser.ts": { "lines": 95 } },
//     "floorNotes": { "global.branches": "Reason in at least three words." }
//   }
//
// Any top-level number is also a floor. See lib/floor-ratchet.mjs for the
// key and note rules.
//
// Config (`coverageFloors`):
//   file         - floors file. Default "coverage-thresholds.json".
//   baseRef      - default "origin/main" (env BASE_REF wins).
//   minNoteWords - words a floorNotes reason needs. Default 3.
//
// Skips with a note when the base ref is not a commit in this clone, or the
// floors file does not exist at the merge-base.
//
// Escape hatch: a NEW or CHANGED `floorNotes` entry keyed by the floor
// (`global.lines`, `src/a.ts#lines`) or its group (`global`, `src/a.ts`).

import { runFloorRatchet } from "./floor-ratchet.mjs";

export const COVERAGE_FLOORS_DEFAULTS = {
  file: "coverage-thresholds.json",
  baseRef: "origin/main",
  minNoteWords: 3,
};

/**
 * Run the coverage-floors gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `coverageFloors` config block.
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @returns {ReturnType<typeof runFloorRatchet>}
 */
export function runCoverageFloors({ root, config = {}, env = process.env }) {
  const o = { ...COVERAGE_FLOORS_DEFAULTS, ...config };
  return runFloorRatchet({ root, file: o.file, config: o, env });
}

export default runCoverageFloors;
