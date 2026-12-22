// CLI: `iv-hook record-draft-hold <pr-number> "<reason>"` — hold a draft on purpose.
//
// What it does: records that a draft PR stays a draft deliberately, with a
// written reason, which clears it from draft-pr-ready-gate. It scans every
// draft-PR ledger of this clone (`<git-common-dir>/iv/draft-prs/`), because
// the agent's shell has no agent id, and resolves the PR wherever a ledger
// lists it. It posts nothing: post the same reason as a PR comment.
//
// Why the reason is mandatory: on GitHub an abandoned draft and one held for
// a real cause (a blocked dependency, a decision pending) look identical. A
// one-word "wip" would recreate exactly the ambiguity the gate removes, so a
// reason shorter than 15 characters is refused.
//
// Exit codes: 0 when the hold was recorded; 1 (with an explanation) when the
// arguments are invalid, no ledger lists the PR, or the write failed, so the
// caller knows the gate is still armed. Never 2: this is not a hook event.

import { cwdOf } from "../payload.mjs";
import { allDraftLedgers, loadDraftLedger, recordResolved } from "../draft-prs.mjs";

const MIN_REASON = 15;

/** A CLI result. */
function done(exit, message) {
  return { exit, stdout: "", stderr: `${message}\n` };
}

/**
 * Run the subcommand.
 *
 * @param {{ args: string[], env: object }} ctx
 */
export async function run({ args, env }) {
  const [number, ...rest] = args;
  const reason = rest.join(" ").replace(/\s+/g, " ").trim();
  if (!/^\d+$/.test(number ?? "")) {
    return done(1, '[draft-pr-hold] Usage: iv-hook record-draft-hold <pr-number> "<reason>" (the number is digits only).');
  }
  if (reason.length < MIN_REASON) {
    return done(
      1,
      [
        `[draft-pr-hold] Refusing to record a hold with no real reason (got: "${reason}").`,
        "[draft-pr-hold] Write why the PR stays a draft and what would clear it, for example:",
        '[draft-pr-hold]   "Blocked on the schema PR #41; rebase and flip once it merges."',
      ].join("\n"),
    );
  }
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(null, env);
  const n = String(Number(number));
  let recorded = 0;
  for (const file of allDraftLedgers(project)) {
    const ledger = loadDraftLedger(file);
    for (const entry of ledger?.opened ?? []) {
      if (String(entry.number) !== n) continue;
      if (recordResolved(file, entry, `held: ${reason}`)) recorded++;
    }
  }
  if (recorded > 0) {
    return done(
      0,
      `[draft-pr-hold] Recorded the hold on PR #${n}; the ready gate is cleared for it.\n[draft-pr-hold] Post the same reason as a comment on the PR so the human sees it.`,
    );
  }
  return done(
    1,
    `[draft-pr-hold] PR #${n} is not in any draft-PR ledger of this clone — nothing was cleared.\n[draft-pr-hold] Check the number; the gate tracks only drafts opened by agents in this clone.`,
  );
}
