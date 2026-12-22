// IV helper: the heavy-tier pass record.
//
// `iv-gate run heavy` writes `<git-common-dir>/iv/gate-heavy/<HEAD sha>` when
// the heavy tier passed on a clean worktree whose HEAD did not move during
// the run. That path is a CONTRACT: a ready-for-review hook (in another IV
// package or in a consumer repo) checks for it to refuse marking a pull
// request ready until the heavy tier has passed on its exact head commit.
// Keep the layout stable; read it only through these helpers.
//
// The record lives in the shared git directory, so every worktree of one
// clone sees the same passes, and it is never part of any tree.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gitCommonDir } from "./git-base.mjs";

/**
 * The pass-record path for a commit.
 *
 * @param {string} root - any directory inside the repository.
 * @param {string} sha - the full commit id.
 * @returns {string} `<git-common-dir>/iv/gate-heavy/<sha>`
 */
export function heavyPassPath(root, sha) {
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) {
    throw new Error(`heavyPassPath: "${sha}" is not a full commit id`);
  }
  return join(gitCommonDir(root), "iv", "gate-heavy", sha);
}

/**
 * Whether the heavy tier has a recorded pass for a commit.
 *
 * @param {string} root
 * @param {string} sha
 * @returns {boolean}
 */
export function hasHeavyPass(root, sha) {
  return existsSync(heavyPassPath(root, sha));
}

/**
 * Record a heavy-tier pass for a commit. Throws if it cannot be written: a
 * pass that silently fails to record would block the ready hook with no
 * explanation.
 *
 * @param {string} root
 * @param {string} sha
 * @param {object} [details] - written into the file as JSON, for humans.
 * @returns {string} the record path.
 */
export function recordHeavyPass(root, sha, details = {}) {
  const path = heavyPassPath(root, sha);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ sha, at: new Date().toISOString(), ...details })}\n`);
  return path;
}

export default heavyPassPath;
