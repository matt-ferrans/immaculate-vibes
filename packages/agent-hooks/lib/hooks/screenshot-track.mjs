// PostToolUse (Bash, Write) — arm the screenshot-review gate.
//
// What it enforces: nothing by itself. When a Bash command produces PNG files
// (a path named in the command or its output, that exists and was modified
// within the last IV_SCREENSHOT_WINDOW_SEC seconds, default 600), or the
// Write tool writes one, this records them in the session's ledger
// (`<git-common-dir>/iv/screenshots/<session>.json`). The Stop hook
// screenshot-review-gate then refuses to end the turn until each recorded
// shot has been opened with Read.
//
// The recency window keeps old images a command merely lists out of the
// ledger. To narrow tracking to your capture scripts, set
// iv.config `agentHooks.screenshots.producers` to a list of regular
// expressions matched against the Bash command.
//
// Why: capture scripts happily write PNGs, but nothing forced the agent to
// LOOK at them; "verified visually" was claimed for screenshots that were
// never opened, and broken layouts shipped. A Read of an image is the act of
// looking, so the loop is: capture, Read, judge.
//
// Exit codes: always 0. NEVER blocks; fails OPEN on any error.
//
// Escape hatch: not needed here; see screenshot-review-gate.

import { commandOf, cwdOf, pass, stdoutOf } from "../payload.mjs";
import { toRegExps } from "../config.mjs";
import { envInt, writeLedger } from "../ledger.mjs";
import { absPath, loadShotLedger, mtimeOf, pngPathsIn, samePath, shotLedgerFile } from "../screenshots.mjs";


const DEFAULT_WINDOW_SEC = 600;

/** The PNG files a payload shows were just produced. */
function producedShots(payload, env, config) {
  const cwd = cwdOf(payload, env);
  const tool = String(payload.tool_name ?? "");
  let candidates = [];
  if (tool === "Bash") {
    const cmd = commandOf(payload);
    const producers = toRegExps(config?.screenshots?.producers, "agentHooks.screenshots.producers");
    if (producers.length > 0 && !producers.some((re) => re.test(cmd))) return [];
    candidates = pngPathsIn(`${cmd}\n${stdoutOf(payload)}`);
  } else if (tool === "Write") {
    const fp = payload?.tool_input?.file_path;
    if (typeof fp === "string" && /\.png$/i.test(fp)) candidates = [fp];
  }
  const windowMs = envInt(env, "IV_SCREENSHOT_WINDOW_SEC", DEFAULT_WINDOW_SEC) * 1000;
  const now = Date.now();
  const shots = [];
  for (const c of candidates) {
    const path = absPath(c, cwd);
    if (/(^|\/)node_modules\//.test(path)) continue;
    const mtimeMs = mtimeOf(path);
    if (mtimeMs === null || now - mtimeMs > windowMs) continue;
    shots.push({ path, mtimeMs });
  }
  return shots;
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object, config: object }} ctx
 */
export async function run({ payload, env, config }) {
  const shots = producedShots(payload, env, config);
  if (shots.length === 0) return pass();
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  const file = shotLedgerFile(project, payload);
  const ledger = loadShotLedger(file) ?? { produced: [], reviewed: [], blocks: 0 };
  for (const shot of shots) {
    const known = ledger.produced.find((p) => samePath(p.path, shot.path));
    if (known) known.mtimeMs = shot.mtimeMs;
    else ledger.produced.push(shot);
  }
  // New captures re-arm the loop-safety counter.
  ledger.blocks = 0;
  writeLedger(file, ledger);
  return pass();
}
