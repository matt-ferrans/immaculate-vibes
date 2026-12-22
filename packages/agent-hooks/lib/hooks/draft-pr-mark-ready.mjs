// PostToolUse (Bash, MCP `*update_pull_request`) — clear the draft-PR gate for one PR.
//
// What it enforces: when the agent marks a tracked draft ready for review,
// this records the PR as resolved in the agent's ledger, so the Stop hook
// draft-pr-ready-gate stops holding the turn for it.
//
// Covered: MCP `*update_pull_request` with `draft: false`; `gh pr ready <n>`;
// `gh api -X POST repos/<o>/<r>/pulls/<n>[/ccr]/ready_for_review`. The request
// is not the outcome: PostToolUse fires whether GitHub accepted the flip or
// not (a 422, a 403, a wrong repo), so a flip counts only when the response
// names the same PR back (MCP) or the output reports it (`"draft": false`,
// gh's "marked as ready for review"). Failing closed is the safe direction: a
// spurious hold is recoverable, a spurious release is not. The ready gate
// also asks GitHub directly before it blocks, which covers a flip this hook
// could not confirm.
//
// Why: see draft-pr-track. The other way to resolve a PR is
// `iv-hook record-draft-hold`, for a draft held on purpose, with a reason.
//
// Exit codes: always 0. NEVER blocks; fails OPEN, but reports a ledger it
// could not write, so a correct agent is not held without explanation.
//
// Escape hatch: not needed here; see draft-pr-ready-gate.

import { commandOf, cwdOf, field, pass, stderrOf, stdoutOf } from "../payload.mjs";
import { prEvent, prNumberFromUrl } from "../gh-api-pr.mjs";
import { originSlug } from "../git.mjs";
import { draftLedgerFile, recordResolved } from "../draft-prs.mjs";


/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  const tool = String(payload.tool_name ?? "");
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  const file = draftLedgerFile(project, payload);
  let pr = null;
  if (tool === "Bash") {
    const cmd = commandOf(payload);
    const event = prEvent(cmd, stdoutOf(payload), stderrOf(payload), /\bgh\b/.test(cmd) ? originSlug(project) : null);
    // A re-draft (`gh pr ready --undo`) is draft-pr-track's to record.
    if (event?.type === "ready") pr = event;
  } else if (/(^|__)update_pull_request$/.test(tool)) {
    const draft = field(payload, "tool_input.draft");
    if (draft !== false && draft !== "false") return pass();
    const number = field(payload, "tool_input.pullNumber") ?? field(payload, "tool_input.pull_number");
    const url = field(payload, "tool_response.html_url") ?? field(payload, "tool_response.url") ?? "";
    const confirmed = prNumberFromUrl(url) ?? field(payload, "tool_response.number");
    const owner = field(payload, "tool_input.owner");
    const repo = field(payload, "tool_input.repo");
    if (number == null || confirmed == null || !owner || !repo) return pass();
    if (String(Number(number)) !== String(Number(confirmed))) return pass();
    pr = { number: String(Number(number)), slug: `${owner}/${repo}`.toLowerCase() };
  }
  if (pr === null) return pass();
  // False when this agent never tracked the PR (nothing to clear), or when the
  // write failed, which writeLedger already reported on stderr.
  recordResolved(file, pr, "ready for review");
  return pass();
}
