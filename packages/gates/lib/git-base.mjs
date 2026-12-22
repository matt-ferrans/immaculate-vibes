// IV helper: git plumbing shared by the diff-scoped gates.
//
// Every gate that compares the working tree against a base ref resolves the
// ref the same way, so one `BASE_REF=...` answers for all of them:
//
//   env BASE_REF  →  the gate's `baseRef` config  →  "origin/main"
//
// Diff gates compare against the MERGE-BASE with that ref, not its tip:
// against the tip, a change that landed on the base after the branch point
// reads as a change the branch made.
//
// A base ref that is not a commit in this clone (a shallow clone, a repo
// with no remote) makes the caller skip with a note. Every other git failure
// throws: a gate must never report a pass it did not verify.

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

export const DEFAULT_BASE_REF = "origin/main";

/**
 * Run git and return stdout, or null on a non-zero exit.
 *
 * @param {string} root - working directory.
 * @param {string[]} args - git arguments.
 * @param {object} [opts] - extra spawnSync options (env, input).
 * @returns {string|null}
 */
export function tryGit(root, args, opts = {}) {
  const r = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    ...opts,
  });
  if (r.error || r.status !== 0) {
    return null;
  }
  return r.stdout;
}

/**
 * Run git and return stdout, or throw naming the command.
 *
 * @param {string} root
 * @param {string[]} args
 * @param {object} [opts]
 * @returns {string}
 */
export function git(root, args, opts = {}) {
  const out = tryGit(root, args, opts);
  if (out === null) {
    throw new Error(
      `\`git ${args.join(" ")}\` failed in ${root}. This gate must run inside a git repository.`,
    );
  }
  return out;
}

/**
 * The base ref name a gate should compare against.
 *
 * @param {object} [config] - the gate's config slice (reads `baseRef`).
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function baseRefName(config = {}, env = process.env) {
  return env.BASE_REF || config.baseRef || DEFAULT_BASE_REF;
}

/**
 * Resolve the base for a diff gate.
 *
 * @param {string} root
 * @param {object} [config] - the gate's config slice.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ ref: string, sha: string|null, mergeBase: string|null, reason?: string }}
 *   `mergeBase` is null (with a `reason`) when the ref is not a commit here.
 */
export function resolveBase(root, config = {}, env = process.env) {
  const ref = baseRefName(config, env);
  const sha = tryGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (sha === null) {
    return {
      ref,
      sha: null,
      mergeBase: null,
      reason: `${ref} is not a commit in this clone — set BASE_REF or fetch the base branch`,
    };
  }
  const mb = tryGit(root, ["merge-base", "HEAD", sha.trim()]);
  if (mb === null) {
    return {
      ref,
      sha: sha.trim(),
      mergeBase: null,
      reason: `HEAD has no merge-base with ${ref}`,
    };
  }
  return { ref, sha: sha.trim(), mergeBase: mb.trim() };
}

/**
 * The text of `path` at `commit`, or null when the file does not exist there.
 *
 * @param {string} root
 * @param {string} commit
 * @param {string} path - relative to `root` (read as `<commit>:./<path>`).
 * @returns {string|null}
 */
export function fileAtCommit(root, commit, path) {
  return tryGit(root, ["show", `${commit}:./${path}`]);
}

/**
 * The repo's top-level directory.
 *
 * @param {string} root
 * @returns {string}
 */
export function gitTopLevel(root) {
  return git(root, ["rev-parse", "--show-toplevel"]).trim();
}

/**
 * The shared `.git` directory, identical across worktrees of one clone, as an
 * absolute path.
 *
 * @param {string} root
 * @returns {string}
 */
export function gitCommonDir(root) {
  return resolve(root, git(root, ["rev-parse", "--git-common-dir"]).trim());
}

/**
 * Split NUL- or newline-separated git output into non-empty paths.
 *
 * @param {string} out
 * @returns {string[]}
 */
export function splitPaths(out) {
  return out
    .split(/[\0\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Every tracked file plus every untracked, non-ignored file, as paths
 * relative to `root`. Untracked files count so a check works before the
 * commit that adds them.
 *
 * @param {string} root
 * @param {string[]} [pathspecs]
 * @returns {string[]}
 */
export function listTrackedAndUntracked(root, pathspecs = []) {
  const tail = pathspecs.length > 0 ? ["--", ...pathspecs] : [];
  const tracked = splitPaths(git(root, ["ls-files", "-z", ...tail]));
  const untracked = splitPaths(
    git(root, ["ls-files", "-z", "--others", "--exclude-standard", ...tail]),
  );
  return [...new Set([...tracked, ...untracked])].sort();
}

/**
 * Every file the branch ADDS relative to `base` (committed, staged or
 * untracked), relative to `root`. `--no-renames` so a move into a watched
 * directory reads as an add.
 *
 * @param {string} root
 * @param {string} base - a commit.
 * @returns {string[]}
 */
export function addedFiles(root, base) {
  const committed = splitPaths(
    git(root, ["diff", "-z", "--name-only", "--relative", "--diff-filter=A", "--no-renames", base]),
  );
  const untracked = splitPaths(git(root, ["ls-files", "-z", "--others", "--exclude-standard"]));
  return [...new Set([...committed, ...untracked])].sort();
}

export default resolveBase;
