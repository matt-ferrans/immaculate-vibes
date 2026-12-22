// PostToolUse (Bash, MCP `*create_pull_request` / `*update_pull_request`) — arm the draft-PR gate.
//
// What it enforces: nothing by itself. When the agent opens a pull request as
// a DRAFT, or re-drafts one, this records it in the agent's ledger
// (`<git-common-dir>/iv/draft-prs/<session>/<agent>.json`). The Stop hook
// draft-pr-ready-gate then refuses to end the turn while that PR is still a
// draft.
//
// Covered: MCP `*create_pull_request` with `draft: true`; MCP
// `*update_pull_request` with `draft: true` (a re-draft, the documented
// response to a Critical review finding); `gh pr create --draft`;
// `gh api -X POST repos/<o>/<r>/pulls -f draft=true`;
// `gh api ... pulls/<n>[/ccr]/convert_to_draft`; `gh pr ready --undo`.
// Only a write the tool's OUTPUT confirms is recorded: a command that merely
// mentions `gh pr create --draft` arms nothing.
//
// Why: the workflow says open a draft, run `/review` on it, resolve every
// Critical/Major finding, then mark it ready. Only the first step is a tool
// call, so agents opened the draft and ended the turn; in one audit most open
// PRs were unreviewed drafts, invisible to every human reviewer.
//
// Exit codes: always 0. PostToolUse runs after the PR exists; this hook
// NEVER blocks and fails OPEN on any error (it only records state).
//
// Escape hatch: not needed here; see draft-pr-ready-gate.

import { commandOf, cwdOf, field, pass, stderrOf, stdoutOf } from "../payload.mjs";
import { prEvent, prNumberFromUrl } from "../gh-api-pr.mjs";
import { originSlug } from "../git.mjs";
import { draftLedgerFile, recordOpened } from "../draft-prs.mjs";


/** The PR an MCP create/update response names, or null. */
function mcpPr(payload) {
  const number = field(payload, "tool_input.pullNumber") ?? field(payload, "tool_input.pull_number");
  const url = field(payload, "tool_response.html_url") ?? field(payload, "tool_response.url") ?? "";
  const confirmed = prNumberFromUrl(url) ?? field(payload, "tool_response.number");
  const owner = field(payload, "tool_input.owner");
  const repo = field(payload, "tool_input.repo");
  if (!owner || !repo || confirmed == null || !/^\d+$/.test(String(confirmed))) return null;
  // An update must name the same PR back: an error response confirms nothing.
  if (number != null && String(Number(number)) !== String(Number(confirmed))) return null;
  const n = String(Number(confirmed));
  return { number: n, slug: `${owner}/${repo}`.toLowerCase(), url: String(url) };
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  const tool = String(payload.tool_name ?? "");
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  let pr = null;
  if (tool === "Bash") {
    const cmd = commandOf(payload);
    const event = prEvent(cmd, stdoutOf(payload), stderrOf(payload), /\bgh\b/.test(cmd) ? originSlug(project) : null);
    if (event && (event.type === "open" || event.type === "redraft")) pr = event;
  } else if (/(^|__)(create|update)_pull_request$/.test(tool)) {
    const draft = field(payload, "tool_input.draft");
    if (draft === true || draft === "true") pr = mcpPr(payload);
  }
  if (pr === null) return pass();
  if (!recordOpened(draftLedgerFile(project, payload), pr)) {
    return pass(`[draft-pr-track] could not record draft PR #${pr.number}; the ready gate will not hold this turn for it.`);
  }
  return pass();
}
