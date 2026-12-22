// PostToolUse (Read) — record that the agent actually looked at a screenshot.
//
// What it enforces: nothing by itself. When the agent Reads a PNG that
// screenshot-track recorded, this marks that version of the file reviewed. A
// Read of an image puts its pixels in the model's context, which is the act of
// looking the review gate requires. Reads of untracked files change nothing.
//
// Why: see screenshot-track. Paths are compared lexically and through
// symlinks, so a shot recorded as `/tmp/shots/a.png` and read as
// `/private/tmp/shots/a.png` (macOS) still matches.
//
// Exit codes: always 0. NEVER blocks; fails OPEN on any error.
//
// Escape hatch: not needed here; see screenshot-review-gate.

import { cwdOf, pass } from "../payload.mjs";
import { writeLedger } from "../ledger.mjs";
import { absPath, loadShotLedger, mtimeOf, samePath, shotLedgerFile } from "../screenshots.mjs";


/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  if (payload.tool_name !== "Read") return pass();
  const fp = payload?.tool_input?.file_path;
  if (typeof fp !== "string" || !/\.png$/i.test(fp)) return pass();
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  const file = shotLedgerFile(project, payload);
  const ledger = loadShotLedger(file);
  if (ledger === null) return pass();
  const path = absPath(fp, cwdOf(payload, env));
  const shot = ledger.produced.find((p) => samePath(p.path, path));
  if (!shot) return pass();
  const mtimeMs = mtimeOf(shot.path) ?? shot.mtimeMs;
  ledger.reviewed = ledger.reviewed.filter((r) => !samePath(r.path, shot.path));
  ledger.reviewed.push({ path: shot.path, mtimeMs });
  writeLedger(file, ledger);
  return pass();
}
