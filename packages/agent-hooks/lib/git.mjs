// git and gh helpers for the IV hooks.
//
// Every call here is bounded by a timeout and never throws: a hook that
// cannot reach git or GitHub gets `null` back and decides for itself whether
// that is an environment problem (fail open) or a verdict it cannot confirm
// (fail closed).

import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** Run a program; return trimmed stdout on exit 0, else null. */
export function run(program, args, { cwd, timeout = 5000, env } = {}) {
  const r = spawnSync(program, args, {
    cwd,
    encoding: "utf8",
    timeout,
    env: env ?? process.env,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.error || r.status !== 0) return null;
  return r.stdout.trim();
}

/** Run git in `cwd`; trimmed stdout, or null on any failure. */
export function git(args, cwd, timeout = 5000) {
  return run("git", args, { cwd, timeout });
}

/** The absolute git common directory (shared by every worktree of a clone), or null. */
export function gitCommonDir(cwd) {
  const abs = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);
  if (abs) return abs;
  // git older than 2.31 has no --path-format; resolve the relative answer.
  const rel = git(["rev-parse", "--git-common-dir"], cwd);
  return rel ? (isAbsolute(rel) ? rel : resolve(cwd, rel)) : null;
}

/** The absolute git directory of this worktree, or null. */
export function gitDir(cwd) {
  const abs = git(["rev-parse", "--path-format=absolute", "--git-dir"], cwd);
  if (abs) return abs;
  const rel = git(["rev-parse", "--git-dir"], cwd);
  return rel ? (isAbsolute(rel) ? rel : resolve(cwd, rel)) : null;
}

/**
 * True when `cwd` is in a linked worktree, false in the primary checkout,
 * null when git cannot tell. A linked worktree's git dir is
 * `<common>/worktrees/<name>`; the primary's git dir is the common dir.
 */
export function isLinkedWorktree(cwd) {
  const common = gitCommonDir(cwd);
  const own = gitDir(cwd);
  if (!common || !own) return null;
  return resolve(common) !== resolve(own);
}

/** The worktree's top-level directory, or null. */
export function toplevel(cwd) {
  return git(["rev-parse", "--show-toplevel"], cwd);
}

/** The main checkout's top-level directory (the parent of the common dir), or null. */
export function mainCheckout(cwd) {
  const common = gitCommonDir(cwd);
  return common ? dirname(common) : null;
}

/** The commit HEAD points at, or null. */
export function headSha(cwd) {
  return git(["rev-parse", "HEAD"], cwd);
}

/**
 * Where `iv-gate` records a heavy-gate pass for a commit. This path is a
 * contract with @iv/gates: the heavy gate writes the file when it passes on
 * `sha`, and the ready gate only checks that it exists.
 */
export function heavyPassPath(root, sha) {
  const common = gitCommonDir(root);
  return common ? join(common, "iv", "gate-heavy", sha) : null;
}

/**
 * The directory IV hooks keep state in: `<git-common-dir>/iv`, shared by
 * every worktree of one clone, so a ledger written from a worktree is read
 * from the primary checkout too. Outside a repository: the OS temp dir.
 */
export function stateBase(cwd) {
  const common = gitCommonDir(cwd);
  return common ? join(common, "iv") : join(tmpdir(), "iv-hooks");
}

/** `owner/repo` of the `origin` remote, lowercased, or null. */
export function originSlug(cwd) {
  const url = git(["remote", "get-url", "origin"], cwd);
  if (!url) return null;
  const m = /[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(url);
  return m ? m[1].toLowerCase() : null;
}

/** True when the GitHub CLI is installed and answers. */
export function ghAvailable() {
  return run("gh", ["--version"], { timeout: 3000 }) !== null;
}

/** `gh api <endpoint>` parsed as JSON, or null on any failure. */
export function ghApiJson(endpoint, { cwd, timeout = 10000 } = {}) {
  const out = run("gh", ["api", endpoint], { cwd, timeout });
  if (out === null) return null;
  try {
    return JSON.parse(out);
  } catch (err) {
    process.stderr.write(`iv-hook: gh api ${endpoint} returned non-JSON (${err.message}).\n`);
    return null;
  }
}

/**
 * The head commit of PR `number` on `slug`, or null. Asks git first (no
 * GitHub token needed), then the GitHub CLI.
 */
export function prHeadSha(cwd, slug, number) {
  const line = git(["ls-remote", "origin", `refs/pull/${number}/head`], cwd, 15000);
  const sha = line?.split(/\s+/)[0];
  if (sha && /^[0-9a-f]{40,64}$/.test(sha)) return sha;
  const pr = ghApiJson(`repos/${slug}/pulls/${number}`, { cwd });
  const ghSha = pr?.head?.sha;
  return typeof ghSha === "string" && /^[0-9a-f]{40,64}$/.test(ghSha) ? ghSha : null;
}
