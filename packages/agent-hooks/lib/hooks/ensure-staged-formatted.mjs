// PreToolUse (Bash, on `git commit`) — format the staged files before the commit.
//
// What it enforces: right before a real `git commit`, runs prettier over the
// fully staged files and re-stages them, so the commit carries no formatting
// drift. Files with unstaged edits are skipped: re-staging them would sweep
// unstaged hunks into the commit. Respects .prettierignore (`--ignore-unknown`
// skips file types prettier does not know).
//
// Why: a fresh worktree often has no working pre-commit formatter yet, so
// drift was caught only by the pre-push gate: one wasted push round-trip and
// an extra "format" commit per occurrence. Formatting at the agent layer
// closes that gap whatever the git-hook state.
//
// Exit codes: always 0. This hook NEVER blocks and fails OPEN on any error;
// it only rewrites files the agent already chose to commit.
//
// Escape hatch: none needed (it cannot block). To turn it off, remove it from
// .claude/settings.json, or set IV_FORMAT_SKIP=1.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { commandOf, cwdOf, pass } from "../payload.mjs";
import { gitCall, gitDirOf, walkSegments } from "../shell.mjs";
import { git, mainCheckout, toplevel } from "../git.mjs";


/** The prettier binary for a checkout: its own node_modules, else the main checkout's. */
function findPrettier(root) {
  const own = join(root, "node_modules", ".bin", "prettier");
  if (existsSync(own)) return own;
  const main = mainCheckout(root);
  const shared = main ? join(main, "node_modules", ".bin", "prettier") : null;
  return shared && existsSync(shared) ? shared : null;
}

/** Format and re-stage the fully staged files of the checkout at `dir`. Returns a note. */
function formatStaged(dir) {
  const root = toplevel(dir);
  if (!root) return "";
  const prettier = findPrettier(root);
  if (!prettier) return "";
  const listed = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], root);
  if (!listed) return "";
  const staged = listed.split("\0").filter((f) => f !== "");
  // `git diff --quiet -- f` exits 0 when the work tree matches the index.
  const clean = staged.filter((f) => spawnSync("git", ["diff", "--quiet", "--", f], { cwd: root }).status === 0);
  if (clean.length === 0) return "";
  const r = spawnSync(prettier, ["--write", "--ignore-unknown", "--", ...clean], {
    cwd: root,
    encoding: "utf8",
    timeout: 60000,
  });
  if (r.status !== 0) {
    return `[ensure-staged-formatted] prettier failed (${r.error?.message ?? `exit ${r.status}`}); committing as staged.`;
  }
  const add = spawnSync("git", ["add", "--", ...clean], { cwd: root, encoding: "utf8" });
  if (add.status !== 0) return "[ensure-staged-formatted] could not re-stage formatted files; committing as staged.";
  return `[ensure-staged-formatted] formatted ${clean.length} staged file(s) before commit.`;
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  if (env.IV_FORMAT_SKIP === "1") return pass();
  const cmd = commandOf(payload);
  const notes = [];
  const seen = new Set();
  for (const { words, cwd } of walkSegments(cmd, cwdOf(payload, env))) {
    const call = gitCall(words);
    if (call === null || call.sub !== "commit") continue;
    const dir = gitDirOf(call, cwd);
    if (dir === null || seen.has(dir)) continue;
    seen.add(dir);
    const note = formatStaged(dir);
    if (note) notes.push(note);
  }
  return pass(notes.join("\n"));
}
