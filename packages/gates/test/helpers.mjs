// Shared fixture helpers for the @iv/gates tests. Not a test file itself.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = join(PACKAGE_DIR, "bin", "iv-gate.mjs");

const made = [];

/** A fresh, empty temp directory (removed by cleanup()). */
export function tempDir(prefix = "iv-gates-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

/** Run git in `dir`; throw with stderr on failure. */
export function git(dir, args, opts = {}) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", ...opts });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  }
  return r.stdout;
}

/** A temp dir holding an initialized git repo with a test identity. */
export function makeRepo(prefix) {
  const dir = tempDir(prefix);
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  return dir;
}

/** Write `content` to `rel` under `dir`, creating parent directories. */
export function write(dir, rel, content) {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

/** Stage everything and commit. Returns the new HEAD sha. */
export function commitAll(dir, message = "commit") {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]).trim();
}

/** Remove every temp dir made through these helpers. */
export function cleanup() {
  while (made.length > 0) {
    rmSync(made.pop(), { recursive: true, force: true });
  }
}
