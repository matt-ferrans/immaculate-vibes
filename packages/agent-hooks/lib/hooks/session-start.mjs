// SessionStart — make a cloud session able to run the repository's toolchain.
//
// What it enforces: in a Claude Code on the web session
// (CLAUDE_CODE_REMOTE=true), runs the repository's idempotent setup script
// (default `scripts/web-setup.sh`; iv.config `agentHooks.sessionStart.script`)
// before any agent work, so system build deps and the Node version are right
// before the first install or gate run. Local sessions are untouched:
// developers manage their own toolchain.
//
// Why: a cloud base image routinely lacks a header package or carries the
// wrong Node on PATH, so the first `npm ci` or gate run failed in a fresh
// container and the agent spent its first turns diagnosing the environment.
// The environment's cached setup script should run the same file once per
// container; this hook is the per-session backstop where no setup script is
// configured, and a fast no-op once everything is present.
//
// Exit codes: always 0. A toolchain hiccup must never stop a session from
// starting. The script's output goes to stderr, not stdout, because
// SessionStart stdout is added to the model's context.
//
// Escape hatch: IV_SESSION_SETUP_SKIP=1 in the environment.

import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { spawnSync } from "node:child_process";
import { cwdOf, pass } from "../payload.mjs";


const DEFAULT_SCRIPT = "scripts/web-setup.sh";
const TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object, config: object }} ctx
 */
export async function run({ payload, env, config }) {
  if (env.CLAUDE_CODE_REMOTE !== "true" || env.IV_SESSION_SETUP_SKIP === "1") return pass();
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  const configured = config?.sessionStart?.script;
  const rel = typeof configured === "string" && configured !== "" ? configured : DEFAULT_SCRIPT;
  const script = isAbsolute(rel) ? rel : join(project, rel);
  if (!existsSync(script)) return pass(`[session-start] ${rel} not found; skipping cloud setup.`);
  const r = spawnSync("bash", [script], {
    cwd: project,
    env,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trimEnd();
  const status = r.error ? `failed to run (${r.error.message})` : r.status === 0 ? "done" : `exited ${r.status} (ignored)`;
  return pass(`${output}${output ? "\n" : ""}[session-start] ${rel}: ${status}.`);
}
