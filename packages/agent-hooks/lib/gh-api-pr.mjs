// Read the pull-request writes a Bash command makes through the GitHub CLI,
// for the ready gate (PreToolUse) and the draft-PR ledger (PostToolUse).
//
// Covered spellings:
//   - `gh api -X POST repos/<o>/<r>/pulls -f draft=true ...`   (open a draft)
//   - `gh api -X POST repos/<o>/<r>/pulls/<n>[/ccr]/ready_for_review`
//   - `gh api -X POST repos/<o>/<r>/pulls/<n>[/ccr]/convert_to_draft`
//   - `gh pr create --draft ...`                             (open a draft)
//   - `gh pr ready [<n>|<url>] [--undo]`                     (flip / re-draft)
//   - `gh api graphql` naming markPullRequestReadyForReview (unreadable: refused)
//
// Two rules keep the parse honest:
//   1. A command that mentions marking a PR ready, however quotes splice the
//      word, must be one plain call (plus any `cd`): no second command, no
//      substitution, heredoc or variable in the path. Any other shape reads
//      as "unknown", and the ready gate refuses it, so a search or a commit
//      message that names the endpoint is refused too. Reading shell for
//      where a mention is inert is a scanner that keeps missing shapes.
//   2. The request is not the outcome. A PostToolUse event counts only when
//      the command's output shows the write happened.
//
// Neither mode sees a flip that runs from a script file (`bash flip.sh`):
// the hooks guard against an agent's mistakes, not one set on hiding a flip.

import { hasExpansion, isGhWord, parseGhApi, programOf, runsHiddenText, splitCommand, withoutRedirects } from "./shell.mjs";

const REPO = "[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+";
const PULLS = new RegExp(`^/?repos/(${REPO})/pulls$`);
const FLIP = new RegExp(`^/?repos/(${REPO})/pulls/(\\d+)/(?:ccr/)?(ready_for_review|convert_to_draft)$`);
const GRAPHQL = /^\/?graphql$/;
const PR_URL = /https:\/\/github\.com\/([^/\s"]+\/[^/\s"]+)\/pull\/(\d+)/;
/** Matched against the command with quotes and backslashes removed. */
const MENTIONS_READY = /ready_?for_?review|markpullrequestreadyforreview|\bpr\s+ready\b/i;

/** True when the command names a ready flip, however quotes splice it. */
export function mentionsReady(cmd) {
  return MENTIONS_READY.test(cmd.replace(/['"\\]/g, ""));
}

/** Segments with fd duplications (`2>&1`) removed, since they hold an `&`. */
function segmentsOf(cmd) {
  return splitCommand(cmd.replace(/\d*>&\d+/g, " ").replace(/&>>?/g, " > "));
}

/** The segments that are not a plain `cd`, which changes nothing gh sends. */
function workOf(cmd) {
  return segmentsOf(cmd).filter((s) => programOf(s).words[0]?.text !== "cd");
}

/** The PR number as GitHub reads it: `05` is PR 5. */
function prNumber(digits) {
  return String(Number(digits));
}

/** The `gh api` request a segment makes, or null when it is not a plain `gh api` call. */
function ghApiRequest(segment) {
  const { words } = programOf(segment);
  if (!isGhWord(words[0]) || words[1]?.text !== "api") return null;
  const args = withoutRedirects(words.slice(2));
  const req = parseGhApi(args.map((w) => w.text));
  if (!req) return null;
  const endpointExpands = args.some((w) => w.text === req.endpoint && hasExpansion(w.raw));
  return { ...req, expands: args.some((w) => hasExpansion(w.raw)), endpointExpands };
}

/**
 * A `gh pr <sub>` call: `{ sub, repo, positional, flags, expands }`, or null.
 * `-R/--repo` may come before or after the subcommand.
 */
function ghPrCall(segment) {
  const { words } = programOf(segment);
  if (!isGhWord(words[0])) return null;
  const rest = withoutRedirects(words.slice(1));
  let repo = null;
  const plain = [];
  const flags = [];
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i].text;
    if (t === "-R" || t === "--repo") {
      repo = rest[++i]?.text ?? null;
    } else if (t.startsWith("--repo=")) {
      repo = t.slice("--repo=".length);
    } else if (t.startsWith("-")) {
      flags.push(t);
    } else {
      plain.push(t);
    }
  }
  if (plain[0] !== "pr") return null;
  return {
    sub: plain[1] ?? "",
    repo: repo ? repo.toLowerCase() : null,
    positional: plain.slice(2),
    flags,
    expands: rest.some((w) => hasExpansion(w.raw)),
  };
}

/**
 * The ready flips a command would make, for the PreToolUse gate. Each is
 * `{ kind: "pr", slug, number }`, `{ kind: "head", slug }` (the PR of the
 * current branch: check local HEAD), or `{ kind: "unknown", reason }`.
 * `slug` is null when the command does not name a repository (use origin).
 */
export function readyTargets(cmd) {
  const segments = segmentsOf(cmd);
  if (!mentionsReady(cmd)) {
    // No mention, but a `gh api` POST whose path is built from a variable
    // where a flip would go could still flip a PR.
    const built = segments.some((s) => {
      const req = ghApiRequest(s);
      if (req === null || req.method === "GET") return false;
      if (GRAPHQL.test(req.endpoint) && req.expands) return true;
      return req.endpointExpands && (/\/ccr\//.test(req.endpoint) || req.endpoint.split("/").pop().includes("$"));
    });
    return built ? [{ kind: "unknown", reason: "path" }] : [];
  }
  const work = workOf(cmd);
  if (work.length !== 1 || runsHiddenText(cmd)) return [{ kind: "unknown", reason: "shape" }];
  const req = ghApiRequest(work[0]);
  if (req !== null) {
    if (req.expands || GRAPHQL.test(req.endpoint)) return [{ kind: "unknown", reason: "shape" }];
    const flip = FLIP.exec(req.endpoint);
    if (flip) {
      return flip[3] === "ready_for_review"
        ? [{ kind: "pr", slug: flip[1].toLowerCase(), number: prNumber(flip[2]) }]
        : [];
    }
    // A plain call to another endpoint names the flip only in a field (a
    // comment body). A path that names it but is not the flip is unknown.
    return mentionsReady(req.endpoint) ? [{ kind: "unknown", reason: "shape" }] : [];
  }
  const pr = ghPrCall(work[0]);
  if (pr !== null && pr.sub === "ready") {
    if (pr.flags.includes("--undo")) return [];
    if (pr.expands || pr.positional.length > 1) return [{ kind: "unknown", reason: "shape" }];
    const arg = pr.positional[0];
    if (arg === undefined) return [{ kind: "head", slug: pr.repo }];
    if (/^#?\d+$/.test(arg)) return [{ kind: "pr", slug: pr.repo, number: prNumber(arg.replace("#", "")) }];
    const url = PR_URL.exec(arg);
    if (url) return [{ kind: "pr", slug: url[1].toLowerCase(), number: prNumber(url[2]) }];
    return [{ kind: "unknown", reason: "branch" }];
  }
  // Mentioned, but not a call this parse reads (a commit message, a grep).
  return [{ kind: "unknown", reason: "shape" }];
}

/** The PR number and URL that output names (for `slug` when given), or null. */
function createdPr(output, slug) {
  for (const m of output.matchAll(new RegExp(PR_URL.source, "g"))) {
    if (slug === null || m[1].toLowerCase() === slug) return { number: m[2], slug: m[1].toLowerCase(), url: m[0] };
  }
  if (slug === null) return null;
  const fieldMatch = output.match(/"number"\s*:\s*(\d+)/);
  if (fieldMatch) return { number: fieldMatch[1], slug, url: "" };
  const bare = output.trim();
  if (/^\d+$/.test(bare)) return { number: bare, slug, url: "" };
  return null;
}

/** True when output reports the PR's draft flag as `want`. */
function draftIs(output, want) {
  return new RegExp(`"draft"\\s*:\\s*${want}\\b`).test(output) || output.trim() === String(want);
}

/**
 * The PR write a finished command's output confirms, for the ledger:
 * `{ type: "open" | "redraft" | "ready", slug, number, url }`, or null.
 * `originSlug` names the repository for `gh pr` calls that do not.
 */
export function prEvent(cmd, stdout, stderr, originSlug) {
  const work = workOf(cmd);
  if (work.length !== 1) return null;
  const output = `${stdout}\n${stderr}`;
  const req = ghApiRequest(work[0]);
  if (req !== null) {
    if (req.endpointExpands || req.method !== "POST") return null;
    const open = PULLS.exec(req.endpoint);
    // An open counts with a variable in a field (`-f body="$(cat b.md)"`):
    // arming the ledger for a draft that exists is never wrong.
    if (open) {
      if (!req.fields.some((f) => f.name === "draft" && f.value === "true")) return null;
      const pr = createdPr(stdout, open[1].toLowerCase());
      return pr ? { type: "open", ...pr } : null;
    }
    // A flip clears the ledger, so it counts only from a call read exactly.
    const flip = FLIP.exec(req.endpoint);
    if (!flip || req.expands || runsHiddenText(cmd)) return null;
    const slug = flip[1].toLowerCase();
    const number = prNumber(flip[2]);
    const url = `https://github.com/${slug}/pull/${number}`;
    if (flip[3] === "ready_for_review") return draftIs(stdout, false) ? { type: "ready", slug, number, url } : null;
    return draftIs(stdout, true) ? { type: "redraft", slug, number, url } : null;
  }
  const pr = ghPrCall(work[0]);
  if (pr === null) return null;
  const slug = pr.repo ?? originSlug ?? null;
  if (pr.sub === "create") {
    if (!pr.flags.some((f) => f === "--draft" || f === "-d")) return null;
    const created = createdPr(stdout, slug);
    return created ? { type: "open", ...created } : null;
  }
  if (pr.sub === "ready" && !pr.expands && !runsHiddenText(cmd)) {
    // gh reports `✓ Pull request owner/repo#12 is marked as "ready for review"`
    // or `... is converted to "draft"` on success.
    const undo = pr.flags.includes("--undo");
    const confirmed = undo ? /converted to "?draft/i.test(output) : /marked as "?ready for review/i.test(output);
    if (!confirmed) return null;
    const named = /([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)/.exec(output);
    const arg = pr.positional[0];
    const number = named ? named[2] : arg && /^#?\d+$/.test(arg) ? arg.replace("#", "") : null;
    const target = named ? named[1].toLowerCase() : slug;
    if (number === null || target === null) return null;
    const n = prNumber(number);
    return { type: undo ? "redraft" : "ready", slug: target, number: n, url: `https://github.com/${target}/pull/${n}` };
  }
  return null;
}

/** The PR number in a GitHub PR URL, HTML or API form, or null. */
export function prNumberFromUrl(url) {
  const m = /\/pulls?\/(\d+)/.exec(String(url ?? ""));
  return m ? m[1] : null;
}
