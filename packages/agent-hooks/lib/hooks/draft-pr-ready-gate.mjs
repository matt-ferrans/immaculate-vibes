// Stop and SubagentStop — do not end the turn on an unreviewed draft PR.
//
// What it enforces: if this agent opened (or re-drafted) a pull request as a
// draft this session, and that PR is still a draft, the turn may not end.
// The agent is told to finish the loop: run the heavy gate, run `/review` on
// the PR, resolve every Critical/Major finding, and mark it ready, or record
// in writing why it stays a draft (`iv-hook record-draft-hold`).
//
// Before blocking, it asks GitHub (`gh api repos/<o>/<r>/pulls/<n>`, when gh
// is installed and answers) whether each PR is still an open draft; one that
// was marked ready, merged or closed elsewhere is resolved, not held. Without
// gh, the ledger alone decides.
//
// Why: a draft PR is invisible to human reviewers, and opening one is not the
// deliverable. Agents opened drafts and ended the turn; in one audit most
// open PRs were drafts and none of the sampled ones had a review posted.
// Registered on SubagentStop too, because subagents ship most PRs; state is
// per agent, so an agent is held only to drafts it opened.
//
// Exit codes: 0 lets the turn end; 2 blocks it, with the instruction on
// stderr. A no-op unless this agent's ledger exists. Loop safety: after
// IV_DRAFT_PR_MAX_BLOCKS reminders (default 5) it releases with a loud
// warning instead of trapping the session.
//
// Escape hatches: `iv-hook record-draft-hold <pr> "<reason>"` for one PR
// (mandatory reason); IV_DRAFT_PR_SKIP=1 in Claude Code's environment for the
// whole gate.

import { cwdOf, pass, block } from "../payload.mjs";
import { ghApiJson, ghAvailable } from "../git.mjs";
import { envInt, spendBlock, writeLedger } from "../ledger.mjs";
import { draftLedgerFile, loadDraftLedger, outstanding, samePr } from "../draft-prs.mjs";


const DEFAULT_MAX_BLOCKS = 5;

/** Resolve the PRs GitHub says are no longer open drafts. Mutates `ledger`. */
function reconcileWithGitHub(ledger, items, project) {
  if (items.length === 0 || !ghAvailable()) return items;
  const still = [];
  for (const pr of items) {
    const remote = ghApiJson(`repos/${pr.slug}/pulls/${pr.number}`, { cwd: project });
    if (remote && (remote.draft === false || remote.state !== "open")) {
      const note = remote.state !== "open" ? `${remote.merged ? "merged" : "closed"} on GitHub` : "ready on GitHub";
      ledger.resolved = ledger.resolved.filter((r) => !samePr(r, pr));
      ledger.resolved.push({ number: pr.number, slug: pr.slug, note, at: new Date().toISOString() });
      continue;
    }
    still.push(pr);
  }
  return still;
}

/** One display line per PR. */
function listing(items) {
  return items.map((pr) => `  - #${pr.number}  ${pr.url || `https://github.com/${pr.slug}/pull/${pr.number}`}`).join("\n");
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  const file = draftLedgerFile(project, payload);
  const ledger = loadDraftLedger(file);
  if (ledger === null) return pass();
  if (env.IV_DRAFT_PR_SKIP === "1") return pass("[draft-pr-gate] IV_DRAFT_PR_SKIP=1 — skipping the draft-PR ready gate.");
  let open = outstanding(ledger);
  if (open.length === 0) return pass();
  const before = ledger.resolved.length;
  open = reconcileWithGitHub(ledger, open, project);
  if (ledger.resolved.length !== before) writeLedger(file, ledger);
  if (open.length === 0) return pass();

  const max = envInt(env, "IV_DRAFT_PR_MAX_BLOCKS", DEFAULT_MAX_BLOCKS);
  const spent = spendBlock(ledger, max, (l) => writeLedger(file, l));
  if (spent.release) {
    return pass(
      `[draft-pr-gate] WARNING: ${open.length} PR(s) are still drafts after ${spent.count} reminders — releasing the gate so the session is not trapped. They still need a review and a ready flip:\n${listing(open)}`,
    );
  }
  return block(
    [
      "",
      `BLOCKED (${spent.count}/${max}): ${open.length} pull request(s) this agent opened are still DRAFTS.`,
      "",
      listing(open),
      "",
      "A draft PR is invisible to human reviewers; opening it is not the deliverable.",
      "Finish the loop for each PR above:",
      "  1. Run the heavy gate on the pushed head (`npx iv-gate run heavy`) and report",
      "     the result. Marking the PR ready is refused until it passed on that commit.",
      "  2. Run `/review` on the PR and post its verdict.",
      "  3. Resolve every Critical/Major finding: fix it, or reply on its thread with a",
      "     written rationale.",
      "  4. Mark the PR ready: `gh pr ready <n>` where allowed, the GitHub MCP",
      "     update_pull_request tool with draft: false, or",
      "     `gh api -X POST repos/<owner>/<repo>/pulls/<n>/ready_for_review`.",
      "",
      "If a PR must STAY a draft, say why in writing; a held PR and a forgotten one",
      "look identical otherwise:",
      '  npx iv-hook record-draft-hold <pr-number> "<reason>"',
      "Post the same reason as a PR comment so the human sees it too.",
      "",
      "Escape hatch (whole gate, human decision): IV_DRAFT_PR_SKIP=1.",
    ].join("\n"),
  );
}
