// PreToolUse (Bash, and MCP `*update_pull_request`) — no ready flip before the heavy gate.
//
// What it enforces: a pull request may be marked ready for review only after
// the heavy gate passed on its head commit, i.e. the file
// `<git-common-dir>/iv/gate-heavy/<sha>` exists (written by @iv/gates when
// the heavy tier passes; see `heavyPassPath`). `sha` is the PR's head commit
// (from `git ls-remote origin refs/pull/<n>/head`, else `gh api`), or local
// HEAD when the flip names no PR (`gh pr ready` on the current branch) or the
// PR head cannot be resolved.
//
// Flips it sees:
//   - `gh pr ready [<n>|<url>]` (not `--undo`, which re-drafts)
//   - `gh api -X POST repos/<o>/<r>/pulls/<n>[/ccr]/ready_for_review`
//   - an MCP tool named `*update_pull_request` with `draft: false`
//   - anything else that MENTIONS the flip (a GraphQL mutation, a second
//     command, a variable in the path, a commit message): refused, because
//     the hook cannot tell which head to check, or whether a push in the same
//     command moves it first. Run the flip as a command of its own.
// Only PRs of this repository (`origin`) are gated.
//
// Why: the slow tier (the full test suite) is the only place tests run, and
// while "run it before you mark the PR ready" was a written rule, lint
// warnings and smell findings piled up into the hundreds on PRs that reached
// reviewers green-looking but never tested. The ready step now checks for
// the pass instead of trusting the rule.
//
// Exit codes: 0 allows; 2 refuses, telling the agent which commit needs the
// heavy gate. Fails CLOSED on a payload or command it cannot parse, and on a
// repository whose origin it cannot read.
//
// Escape hatch: none in the hook. Run the heavy gate (`npx iv-gate run
// heavy`) on the head commit, or a human marks the PR ready on GitHub.

import { existsSync } from "node:fs";
import { commandOf, cwdOf, field, pass, block } from "../payload.mjs";
import { readyTargets } from "../gh-api-pr.mjs";
import { headSha, heavyPassPath, originSlug, prHeadSha } from "../git.mjs";


const HEAVY_COMMAND = "npx iv-gate run heavy";

/** Refuse with an instruction. */
function refuse(message) {
  return block(`[ready-gate] ${message}`);
}

/** Check one target; return a refusal result, or null when it may proceed. */
function checkTarget(target, project, origin) {
  if (target.kind === "unknown") {
    if (target.reason === "path") {
      return refuse(
        "This gh api call builds its path from a variable where a ready flip would go, so the hook cannot tell whether it marks a PR ready. Write the path literally (a read can pass -X GET).",
      );
    }
    if (target.reason === "branch") {
      return refuse("Name the PR by number (`gh pr ready <n>`) so the hook can check its head commit.");
    }
    return refuse(
      "This command mentions marking a PR ready but is not one plain call, so the hook cannot check it. Run the flip as a command of its own (`gh pr ready <n>`, or `gh api -X POST repos/<owner>/<repo>/pulls/<n>/ready_for_review`). To search for the text, use the Grep tool; to put it in a commit message or comment, write the text to a file and pass the file.",
    );
  }
  const slug = target.slug ?? origin;
  if (slug !== origin) return null;
  const local = headSha(project);
  let sha = local;
  let label = "local HEAD";
  if (target.kind === "pr") {
    const remote = prHeadSha(project, slug, target.number);
    if (remote) {
      sha = remote;
      label = `the head of PR #${target.number}`;
    } else {
      label = `local HEAD (the head of PR #${target.number} could not be resolved)`;
    }
  }
  if (!sha) return refuse(`Could not resolve ${label}, so there is no way to confirm the heavy gate passed on it.`);
  const passFile = heavyPassPath(project, sha);
  if (passFile && existsSync(passFile)) return null;
  const which = target.kind === "pr" ? `PR #${target.number}` : "this PR";
  return refuse(
    [
      `${which} is not ready: the heavy gate has not passed on ${label}, commit ${sha.slice(0, 12)}.`,
      `In a clean checkout of that commit run:`,
      `  ${HEAVY_COMMAND}`,
      "then mark the PR ready again. (Push first if the commit is not on the PR yet.)",
    ].join("\n"),
  );
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  const tool = String(payload.tool_name ?? "");
  if (tool === "") return refuse("Could not read the tool name from the hook payload, so this call cannot be checked.");
  const project = env.CLAUDE_PROJECT_DIR || cwdOf(payload, env);
  let targets;
  if (tool === "Bash") {
    targets = readyTargets(commandOf(payload));
  } else if (/(^|__)update_pull_request$/.test(tool)) {
    const draft = field(payload, "tool_input.draft");
    if (draft !== false && draft !== "false") return pass();
    const number = String(field(payload, "tool_input.pullNumber") ?? field(payload, "tool_input.pull_number") ?? "");
    if (!/^\d+$/.test(number)) return refuse("Could not read the PR number from this call, so it cannot be checked.");
    const owner = field(payload, "tool_input.owner");
    const repo = field(payload, "tool_input.repo");
    const slug = owner && repo ? `${owner}/${repo}`.toLowerCase() : null;
    targets = [{ kind: "pr", slug, number: String(Number(number)) }];
  } else {
    return pass();
  }
  if (targets.length === 0) return pass();
  const origin = originSlug(project);
  if (!origin) {
    return refuse(`Could not read the origin remote of ${project}, so there is no way to tell whether this PR is this repository's.`);
  }
  for (const target of targets) {
    const refusal = checkTarget(target, project, origin);
    if (refusal) return refusal;
  }
  return pass();
}
