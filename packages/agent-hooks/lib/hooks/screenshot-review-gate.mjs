// Stop — do not end the turn with an unread screenshot.
//
// What it enforces: if screenshots were captured this session (see
// screenshot-track) and any of them, in its current version, has not been
// opened with Read, the turn may not end. The agent is told to Read each
// one, say what it shows, and fix and re-capture if it is wrong. A deleted
// shot no longer counts.
//
// Why: producing a PNG is not verification. Agents reported "verified with
// screenshots" for images they never opened, and visual regressions reached
// review. Forcing the Read makes the claim true.
//
// Exit codes: 0 lets the turn end; 2 blocks it, listing the unread shots on
// stderr. A no-op unless the session's ledger exists. Loop safety: after
// IV_SCREENSHOT_MAX_BLOCKS reminders (default 5) it releases with a loud
// warning instead of trapping the session.
//
// Escape hatch: IV_SCREENSHOT_SKIP=1 in Claude Code's environment, for a
// deliberate non-visual capture (fixtures, test artifacts). Or delete the
// shots you do not intend to review.

import { cwdOf, pass, block } from "../payload.mjs";
import { envInt, spendBlock, writeLedger } from "../ledger.mjs";
import { loadShotLedger, outstandingShots, shotLedgerFile } from "../screenshots.mjs";


const DEFAULT_MAX_BLOCKS = 5;

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  const file = shotLedgerFile(project, payload);
  const ledger = loadShotLedger(file);
  if (ledger === null) return pass();
  if (env.IV_SCREENSHOT_SKIP === "1") return pass("[screenshot-gate] IV_SCREENSHOT_SKIP=1 — skipping the visual-review gate.");
  const open = outstandingShots(ledger);
  if (open.length === 0) return pass();
  const list = open.map((s) => `  - ${s.path}`).join("\n");
  const max = envInt(env, "IV_SCREENSHOT_MAX_BLOCKS", DEFAULT_MAX_BLOCKS);
  const spent = spendBlock(ledger, max, (l) => writeLedger(file, l));
  if (spent.release) {
    return pass(
      `[screenshot-gate] WARNING: ${open.length} screenshot(s) still unread after ${spent.count} reminders — releasing the gate so the session is not trapped. Please still look at them:\n${list}`,
    );
  }
  return block(
    [
      "",
      `BLOCKED (${spent.count}/${max}): ${open.length} screenshot(s) captured this session have not been looked at.`,
      "",
      list,
      "",
      "A screenshot is only evidence once you have looked at it. For each one:",
      "  1. Read the PNG (this puts the image in your context).",
      "  2. Say what it shows and whether it matches the intended change.",
      "  3. If anything is wrong, fix it and re-capture.",
      "  4. Show the shots to the user.",
      "",
      "Escape hatch (deliberate non-visual capture only): IV_SCREENSHOT_SKIP=1.",
    ].join("\n"),
  );
}
