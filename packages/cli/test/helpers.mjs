// Shared fixtures for the immaculate-vibes CLI black-box tests. Each test
// spawns bin/immaculate-vibes.mjs in an empty temp dir. Nothing here touches
// the network: the CLI makes no outward calls, and PATH carries no `gh`.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const PKG = join(HERE, "..");
export const BIN = join(PKG, "bin", "immaculate-vibes.mjs");
export const VERSION = JSON.parse(readFileSync(join(PKG, "package.json"), "utf8")).version;

/** A fresh, empty temp dir. */
export function tempDir(prefix = "iv-cli-test-") {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

/** Remove a temp dir. */
export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/** Run the CLI in `cwd`. */
export function cli(cwd, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    env: { PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(":"), HOME: tmpdir(), ...extraEnv },
    encoding: "utf8",
    timeout: 60000,
  });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** The parsed .iv/manifest.json of a fixture. */
export function manifest(root) {
  return JSON.parse(readFileSync(join(root, ".iv", "manifest.json"), "utf8"));
}
