// IV gate: mutation-floors.
//
// Fails when the branch lowers or removes a mutation-score floor in the
// mutation floors file (default `mutation-thresholds.json`) versus the
// merge-base with the base ref, unless `floorNotes` carries a new written
// reason for that floor.
//
// Why: a mutation score measures whether the tests notice a change in
// behavior. Coverage says a line ran; mutation says an assertion would fail
// if the line were wrong. Agents under pressure to get green lower the floor
// rather than add the assertion, and nothing else in the toolchain notices.
// Floors only go up; a deliberate drop leaves its reason in the diff.
//
// File format (JSON):
//
//   {
//     "default": 70,                     // floor for any unlisted file
//     "break": 60,                       // optional aggregate floor
//     "files": { "src/lib/auth.ts": 92 },
//     "floorNotes": { "src/lib/auth.ts": "Two equivalent mutants remain after the rewrite." }
//   }
//
// Any top-level number is a floor; keys starting with "_" are ignored. See
// lib/floor-ratchet.mjs for the key and note rules.
//
// Config (`mutationFloors`):
//   file         - floors file. Default "mutation-thresholds.json".
//   baseRef      - default "origin/main" (env BASE_REF wins).
//   minNoteWords - words a floorNotes reason needs. Default 3.
//
// Skips with a note when the base ref is not a commit in this clone, or the
// floors file does not exist at the merge-base.
//
// Escape hatch: a NEW or CHANGED `floorNotes` entry keyed by the file path,
// `default`, or `break`.

import { runFloorRatchet } from "./floor-ratchet.mjs";

export const MUTATION_FLOORS_DEFAULTS = {
  file: "mutation-thresholds.json",
  baseRef: "origin/main",
  minNoteWords: 3,
};

/**
 * Run the mutation-floors gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `mutationFloors` config block.
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @returns {ReturnType<typeof runFloorRatchet>}
 */
export function runMutationFloors({ root, config = {}, env = process.env }) {
  const o = { ...MUTATION_FLOORS_DEFAULTS, ...config };
  return runFloorRatchet({ root, file: o.file, config: o, env });
}

export default runMutationFloors;
