# Multi-agent coordination

Several agents often work this repository at once. These rules keep them from
corrupting each other's files, conflicting on shared hot files, or multiplying
into a pile of branches that all conflict.

## Isolation

- **Never switch branches in the primary checkout.** A `git checkout <branch>`
  or `git switch` there rewrites the files under every other agent.
  `iv-hook block-branch-switch` blocks it. File checkouts
  (`git checkout -- <path>`) and linked worktrees are exempt.
- **Every branch lives in its own git worktree.** Use the bootstrap script
  (scripts/worktree-bootstrap.sh, run as
  `scripts/worktree-bootstrap.sh ../<project>-<topic> -b <branch>`). It
  creates the worktree, links the local env file from the main checkout, and
  installs a real dependency tree.
- **Never symlink `node_modules` into a worktree.** An install there writes
  through the link and corrupts the main checkout. A worktree without
  dependencies cannot push, because the gate fails closed.
- **Subagents that edit code run with worktree isolation.**
- Shared caches (gate verdicts, mutation results) live outside the tree, keyed
  by the shared git directory, so every worktree of one clone starts warm.

## Sequence the shared hot files

Never edit a shared hot file in parallel with another agent. Typical hot files:

- the database schema and migrations;
- the test database DDL or setup helper;
- the global stylesheet;
- the root layout or app shell;
- `<project-specific: list yours in AGENTS.md → Project specifics>`.

Label issues that touch one `sequenced`, allow at most one such item per
batch, and run it alone. `package.json` is exempt: its conflicts resolve
trivially. Be bold _inside_ your worktree, never _across_ another agent's
edits.

## No PR fan-out

- **An agent given several units of work does them in sequence, in one
  worktree,** and groups them into as few coherent PRs as make sense.
- It may spawn read-only, test-writing and `review-triage` subagents freely.
  Those open no PRs and are never rationed, so the fresh-reviewer rule stays
  affordable.
- **It must never spawn another agent that opens a PR.** One agent per issue
  is how two branches become twenty, and twenty branches leaving `main` at once
  conflict with each other.
- How many agents run at once is the human's call, or a dispatcher command's
  (`/backlog-burndown`) within its own run. It is never a cap an agent applies
  to its own finished work: when the work is done, open the PR.
- An agent that needs its own helpers (test writer, review fan-out) runs as a
  top-level session, not a subagent, because a subagent cannot spawn agents.

## Review every subagent diff

The parent reads every subagent edit as a diff before committing. Stop and
tell the human if the diff contains:

- files outside the task;
- a new dependency or a new `package.json` script;
- a change to `.claude/settings.json`, hooks or CI workflows;
- a secret, an env file, or anything that looks like one.

Only the parent commits and pushes.

## Dispatcher commands

- **`/backlog-burndown`** ranks open issues by leverage, groups them by file
  ownership (including files held by open PRs), scopes each group read-only,
  settles every open decision in one upfront interview, then launches two or
  three agents that each work several groups in sequence.
- **`/merge-train`** lands open PRs oldest to youngest: resolve threads through
  `review-triage`, update the branch, run the heavy tier, then hand the merge
  to a human. It stops on any judgment call or settings problem.
- **`/release`** runs the full tier, hands the privileged writes to a human,
  then folds the changesets in one serialized PR.
