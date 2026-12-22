// Shared fixtures for the @iv/agent-hooks black-box tests.
//
// Every test spawns bin/iv-hook.mjs exactly as Claude Code would: one JSON
// payload on stdin, then exit code + stdout + stderr. Fixture repositories
// live in temp dirs and are removed after each test file.
//
// GitHub is never reached: the hook environment's PATH holds node's own
// directory, /usr/bin and /bin (where `gh` is not installed), plus an
// optional per-test stub directory. `ghStub()` writes a `gh` shell script
// there that prints canned JSON when a test wants gh to "answer".

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const BIN = join(HERE, "..", "bin", "iv-hook.mjs");

/** A fresh temp dir (realpath'd, so macOS /private/tmp aliases do not matter). */
export function tempDir(prefix = "iv-hooks-test-") {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

/** Remove a temp dir. */
export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/** A PATH with no `gh` on it, optionally with a stub dir first. */
export function pathWithoutGh(stubDir) {
  const parts = [dirname(process.execPath), "/usr/bin", "/bin"];
  if (stubDir) parts.unshift(stubDir);
  return parts.join(":");
}

/**
 * A clean environment for a hook: nothing from the session running the
 * tests (CLAUDE_PROJECT_DIR, IV_* escape hatches, CLAUDE_CODE_REMOTE) leaks
 * in, git ignores the user's and system config, and `gh` is absent.
 */
export function hookEnv(extra = {}, { stubDir, home } = {}) {
  return {
    PATH: pathWithoutGh(stubDir),
    HOME: home ?? tmpdir(),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "IV Test",
    GIT_AUTHOR_EMAIL: "iv-test@example.invalid",
    GIT_COMMITTER_NAME: "IV Test",
    GIT_COMMITTER_EMAIL: "iv-test@example.invalid",
    GIT_TERMINAL_PROMPT: "0",
    ...extra,
  };
}

/**
 * Run `iv-hook <name> [...args]` with `payload` on stdin (an object is
 * JSON-encoded; a string is sent as-is).
 */
export function runHook(name, payload, { env = {}, args = [], cwd, stubDir, home } = {}) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
  const r = spawnSync(process.execPath, [BIN, name, ...args], {
    input,
    cwd: cwd ?? tmpdir(),
    env: hookEnv(env, { stubDir, home }),
    encoding: "utf8",
    timeout: 60000,
  });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Parse a PreToolUse decision from stdout, or null when the hook gave none. */
export function decisionOf(result) {
  if (result.stdout.trim() === "") return null;
  return JSON.parse(result.stdout).hookSpecificOutput.permissionDecision;
}

/** Run git in a fixture; throws with git's stderr on failure. */
export function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, env: hookEnv(), encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}:\n${r.stderr}`);
  return r.stdout.trim();
}

/**
 * A fixture clone: `<base>/acme/widget` (primary checkout on `main`, with a
 * package.json and any `files` given), a bare origin at
 * `<base>/remote/acme/widget.git` (so originSlug reads `acme/widget`), and a
 * linked worktree at `<base>/acme/widget-wt` on branch `feature`.
 */
export function makeRepo(base, { files = {}, worktree = true } = {}) {
  const origin = join(base, "remote", "acme", "widget.git");
  const primary = join(base, "acme", "widget");
  mkdirSync(origin, { recursive: true });
  mkdirSync(primary, { recursive: true });
  git(origin, "init", "--bare", "-q", "-b", "main");
  git(primary, "init", "-q", "-b", "main");
  const all = { "package.json": '{ "name": "widget", "private": true }\n', "README.md": "# widget\n", ...files };
  for (const [rel, content] of Object.entries(all)) {
    const p = join(primary, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  git(primary, "add", "-A");
  git(primary, "commit", "-q", "-m", "init");
  git(primary, "remote", "add", "origin", origin);
  git(primary, "push", "-q", "origin", "main");
  let wt = null;
  if (worktree) {
    wt = join(base, "acme", "widget-wt");
    git(primary, "worktree", "add", "-q", wt, "-b", "feature");
  }
  const commonDir = join(primary, ".git");
  return { base, origin, primary, wt, commonDir };
}

/** Write an executable `gh` stub into `dir` that runs `body` (POSIX sh). */
export function ghStub(dir, body) {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, "gh");
  writeFileSync(p, `#!/bin/sh\n${body}\n`);
  chmodSync(p, 0o755);
  return p;
}
