// PreToolUse (Bash) — block branch switches in the PRIMARY checkout.
//
// What it enforces: `git switch ...` and `git checkout <branch|commit>` (also
// `-b`, `-B`, `--orphan`, `--detach`) are refused in the primary checkout.
// Linked worktrees are exempt, and so is every file checkout:
// `git checkout -- <path>`, `git checkout <ref> <path>`, `git checkout <file>`.
//
// Why: several agents often share one clone. A branch switch in the primary
// checkout moves HEAD and rewrites the files under every other agent
// mid-task; their next edit lands on the wrong branch, or their diff
// silently includes someone else's work. Branch work belongs in a worktree
// (`scripts/worktree-bootstrap.sh ../<repo>-<topic> -b <branch>`).
//
// Exit codes: 0 allows; 2 blocks, with the worktree instruction on stderr.
// Fails OPEN on anything it cannot read (no git, an unparseable payload, a
// `cd` it cannot follow): a spurious block costs more than a missed one here.
//
// Escape hatch: run the switch yourself in a terminal (hooks only see agent
// tool calls), or set IV_ALLOW_BRANCH_SWITCH=1 in the environment Claude Code
// runs in, for a repository only one agent ever works in.

import { commandOf, cwdOf, pass, block } from "../payload.mjs";
import { gitCall, gitDirOf, walkSegments } from "../shell.mjs";
import { git, isLinkedWorktree } from "../git.mjs";


/** True when `token` names something checkout would switch to (branch, remote branch, commit). */
function namesRef(token, dir) {
  if (git(["rev-parse", "--verify", "--quiet", `${token}^{commit}`], dir) !== null) return true;
  // `git checkout feature` creates a local branch from a unique remote one.
  const remote = git(["for-each-ref", "--count=1", "--format=%(refname)", `refs/remotes/*/${token}`], dir);
  return remote !== null && remote !== "";
}

/** Why a git call switches branches, or null when it does not. */
function switchReason(call, dir) {
  if (call.sub === "switch") {
    return call.args.some((a) => a === "-h" || a === "--help") ? null : "git switch changes branches";
  }
  if (call.sub !== "checkout") return null;
  // `git checkout [<tree-ish>] -- <path>...` restores files. A bare trailing
  // `--` with no paths after it does not: `git checkout topic --` switches.
  const sep = call.args.indexOf("--");
  if (sep !== -1 && sep < call.args.length - 1) return null;
  const args = sep === -1 ? call.args : call.args.slice(0, sep);
  if (args.some((a) => /^-(b|B)$|^--orphan$|^--detach$/.test(a))) return "it creates or detaches a branch";
  // `git checkout -` and `@{-N}` switch to a previously checked-out branch.
  if (args.some((a) => a === "-" || /^@\{-\d+\}$/.test(a))) return "it switches to the previous branch";
  const positional = args.filter((a) => !a.startsWith("-"));
  // `git checkout <tree-ish> <path>...` restores files.
  if (positional.length !== 1) return null;
  return namesRef(positional[0], dir) ? `"${positional[0]}" is a branch or commit` : null;
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object }} ctx
 */
export async function run({ payload, env }) {
  if (env.IV_ALLOW_BRANCH_SWITCH === "1") return pass();
  const cmd = commandOf(payload);
  if (cmd === "") return pass();
  for (const { words, cwd } of walkSegments(cmd, cwdOf(payload, env))) {
    const call = gitCall(words);
    if (call === null || (call.sub !== "switch" && call.sub !== "checkout")) continue;
    const dir = gitDirOf(call, cwd);
    if (dir === null) continue;
    const reason = switchReason(call, dir);
    if (reason === null) continue;
    if (isLinkedWorktree(dir) !== false) continue;
    const text = words.map((w) => w.raw).join(" ");
    return block(
      [
        `BLOCKED: \`${text}\` switches branches in the PRIMARY checkout (${reason}).`,
        "",
        "Other agents may share this working tree; a branch switch here moves HEAD under",
        "them and corrupts their in-progress work. Do branch work in a linked worktree:",
        "  scripts/worktree-bootstrap.sh ../<repo>-<topic> -b <branch>",
        "  (or: git worktree add ../<repo>-<topic> -b <branch>)",
        "",
        "File checkouts (`git checkout -- <path>`) are not blocked.",
      ].join("\n"),
    );
  }
  return pass();
}
