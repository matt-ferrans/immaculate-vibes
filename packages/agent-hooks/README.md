# @iv/agent-hooks

Claude Code harness hooks for repositories where AI agents write the code.
Each hook turns a written rule that agents kept skipping into one the harness
enforces. All of them run behind a single CLI, `iv-hook <name>`, which reads
the Claude Code hook payload on stdin.

Plain ESM, Node >= 20, no dependencies.

## Contract

| Exit | Meaning |
| --- | --- |
| `0` | Allow the call, or let the turn end. A PreToolUse decision (`allow` / `ask`) may be JSON on stdout. |
| `2` | Block. stderr is shown to the agent, written as an instruction: what to do next. |
| `1` | `record-draft-hold` could not record the hold; usage errors. |

Design rules every hook follows:

- **Cheap pre-filter first.** A regex on the raw payload runs before `JSON.parse`, so most tool calls cost one test and load no hook module (about 25 ms per call).
- **Fail open on environment problems, fail closed on verdicts.** No git, no `gh`, no `node_modules`: allow and say so. A red gate, or a ready flip the hook cannot read: block.
- **Stop hooks arm only when relevant.** They are silent no-ops unless their ledger exists.
- **Loop safety.** A Stop hook releases after N reminders (default 5) with a loud warning, and each has a named skip variable.
- **State per agent**, under `<git-common-dir>/iv/`, shared by every worktree of one clone.

## Hooks

| Hook | Event | What it enforces | Escape hatch |
| --- | --- | --- | --- |
| `auto-approve` | PreToolUse (all) | `allow` for routine work; `ask` for the hold-list; no answer otherwise (see below) | Answer the prompt; extend via `agentHooks.autoApprove` |
| `block-branch-switch` | PreToolUse (Bash) | Blocks `git switch` / `git checkout <branch\|commit>` / `-b` / `--detach` in the primary checkout. Linked worktrees and file checkouts are exempt. | Run it in your own terminal; `IV_ALLOW_BRANCH_SWITCH=1` |
| `ensure-staged-formatted` | PreToolUse (Bash) | Before a real `git commit`, runs prettier (worktree's or main checkout's `node_modules/.bin`) over fully staged files and re-stages them. Never blocks. | `IV_FORMAT_SKIP=1` |
| `push-gate` | PreToolUse (Bash) | Before a real `git push` (not `--dry-run`), runs the gate in the checkout being pushed (`cd x && git push`, `git -C x push` are followed). Non-zero blocks with the output tail. | `IV_GATE_SKIP=1` in the environment or inline (`IV_GATE_SKIP=1 git push`); `auto-approve` holds the inline form for a human |
| `ready-requires-heavy-gate` | PreToolUse (Bash, `mcp__*update_pull_request`) | Refuses to mark a PR ready unless `<git-common-dir>/iv/gate-heavy/<sha>` exists for the PR head (or local HEAD). Covers `gh pr ready`, `gh api ... /ready_for_review`, MCP `draft: false`. Refuses any command that mentions the flip but is not one plain call. | Run the heavy gate on that commit; a human can flip the PR on GitHub |
| `draft-pr-track` | PostToolUse (Bash, `mcp__*create_pull_request`, `mcp__*update_pull_request`) | Records each draft PR this agent opens or re-drafts, only when the tool output confirms it. | None needed |
| `draft-pr-mark-ready` | PostToolUse (Bash, `mcp__*update_pull_request`) | Clears a ledger entry when the PR is marked ready, only when the output confirms the flip. | None needed |
| `draft-pr-ready-gate` | Stop, SubagentStop | Blocks the turn from ending while a draft this agent opened is still a draft. Asks GitHub first (`gh api`, when available). | `iv-hook record-draft-hold <pr> "<reason>"`; `IV_DRAFT_PR_SKIP=1`; `IV_DRAFT_PR_MAX_BLOCKS` (default 5) |
| `screenshot-track` | PostToolUse (Bash, Write) | Records PNGs a command produced (named in the command or its output, modified within `IV_SCREENSHOT_WINDOW_SEC`, default 600) or the Write tool wrote. | None needed |
| `screenshot-mark-reviewed` | PostToolUse (Read) | Marks a tracked PNG reviewed when the agent Reads it (lexical and symlink-aware path match). | None needed |
| `screenshot-review-gate` | Stop | Blocks the turn from ending while a tracked screenshot, in its current version, has not been Read. | `IV_SCREENSHOT_SKIP=1`; `IV_SCREENSHOT_MAX_BLOCKS` (default 5); delete the shot |
| `session-start` | SessionStart | When `CLAUDE_CODE_REMOTE=true`, runs `scripts/web-setup.sh` (output to stderr, never to the model's context). Never fails. | `IV_SESSION_SETUP_SKIP=1` |

`iv-hook record-draft-hold <pr-number> "<reason>"` is a CLI subcommand, not a
hook. It records that a draft stays a draft on purpose and clears it from the
Stop gate in every ledger of the clone. The reason is mandatory (at least 15
characters): an abandoned draft and a held one otherwise look identical. Post
the same reason as a PR comment.

### auto-approve: the three answers

- **allow**: read-only tools (Read, Grep, Glob, TodoWrite, Agent, Skill, ...);
  Edit/Write outside guard paths; read-only shell pipelines whatever they name
  (`cat .claude/settings.json | grep x`); git on feature branches (push to a
  non-protected branch, commit, add, fetch, worktree, ...); `npm run`/`test`/
  `ci`; `npx iv-gate`, `iv-hook`; `node <file>`; `bash scripts/...`; routine
  `gh` (`pr view/create/edit/comment`, `api` GET); file utilities inside the
  working tree. A `$(cat <<'EOF' ...)` commit message counts as literal text.
- **ask** (the hold-list): releases and publishes, `gh pr merge/close`, repo
  create/delete, workflow runs, `--allow-prod`, tag pushes, pushes to a URL,
  new remotes, hook bypasses (`--no-verify`, `commit -n`, `core.hooksPath`,
  `SKIP=`, `IV_GATE_SKIP=`, `HUSKY=0`), any `git config` write, `git -c`
  settings that run programs, `npm config set`, uploads (`curl -d/-F/-T`,
  `wget --post-*`), `ssh`/`scp`/`rsync`/`nc`, anything naming `.git/iv/`
  (forged gate or ledger state), edits to guard paths (`.claude/`, `.git/`,
  `.github/workflows/`, `scripts/hooks/`, `iv.config.*`, `.mcp.json`, shell
  profiles), and MCP tools that merge, delete, fork, create repositories or
  schedule work.
- **no answer**: everything else, including a held phrase only inside a quoted
  string, inline code (`node -e`, `python -c`, `bash -c`, `eval`), command
  substitution, `npm install <pkg>`, pushes the deny list covers, and unknown
  tools or MCP servers. Claude Code's normal flow decides (in auto mode, its
  classifier).

Text matching stops accidents, not an attacker; `permissions.deny` in
`.claude/settings.json` is the hard boundary.

## Configuration (`iv.config` → `agentHooks`)

```js
export default {
  agentHooks: {
    autoApprove: {
      allow: ["^make (test|lint)$"], // regexes; a matching shell segment is routine
      hold: ["\\bterraform apply\\b"], // regexes; a matching command asks a human
      mcpPrefixes: ["mcp__github__"], // MCP servers whose tools may be approved
      guardPaths: ["(^|/)infra/prod/"], // extra guard paths (lowercased, normalized)
    },
    pushGate: { command: "npx iv-gate run fast", timeoutMs: 900000 },
    screenshots: { producers: ["scripts/capture\\.sh"] }, // limit tracking to these commands
    sessionStart: { script: "scripts/web-setup.sh" },
  },
};
```

Config is loaded with `@iv/gates`' loader when installed (a local copy of the
same logic otherwise). `iv.config.*` is a guard path: an agent cannot widen its
own auto-approve list without a human.

## State and contracts

| Path | Written by | Read by |
| --- | --- | --- |
| `<git-common-dir>/iv/gate-heavy/<sha>` | `@iv/gates` heavy tier, on a pass | `ready-requires-heavy-gate` (`heavyPassPath(root, sha)` in `lib/git.mjs`) |
| `<git-common-dir>/iv/draft-prs/<session>/<agent\|main>.json` | `draft-pr-track`, `draft-pr-mark-ready`, `record-draft-hold` | `draft-pr-ready-gate` |
| `<git-common-dir>/iv/screenshots/<session>.json` | `screenshot-track`, `screenshot-mark-reviewed` | `screenshot-review-gate` |

## Wiring (`.claude/settings.json`)

`immaculate-vibes init` writes this. Hooks call node directly, not `npx`,
because some run on every tool call.

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs session-start" }] }
    ],
    "PreToolUse": [
      { "matcher": "", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs auto-approve" }] },
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs block-branch-switch" },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs ensure-staged-formatted" },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs push-gate", "timeout": 1200 },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs ready-requires-heavy-gate" }
        ]
      },
      { "matcher": "mcp__.*update_pull_request", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs ready-requires-heavy-gate" }] }
    ],
    "PostToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs screenshot-track" },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs draft-pr-track" },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs draft-pr-mark-ready" }
        ]
      },
      { "matcher": "Write", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs screenshot-track" }] },
      { "matcher": "Read", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs screenshot-mark-reviewed" }] },
      { "matcher": "mcp__.*create_pull_request", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs draft-pr-track" }] },
      {
        "matcher": "mcp__.*update_pull_request",
        "hooks": [
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs draft-pr-track" },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs draft-pr-mark-ready" }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs screenshot-review-gate" },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs draft-pr-ready-gate" }
        ]
      }
    ],
    "SubagentStop": [
      { "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs draft-pr-ready-gate" }] }
    ]
  }
}
```

Notes:

- The hooks live in `node_modules`, so they do nothing until dependencies are
  installed. Node exits 1 on a missing module, which Claude Code treats as a
  non-blocking error: the session works, unguarded. In cloud sessions, point
  the environment's setup script at `scripts/web-setup.sh`, which installs
  dependencies. The git pre-push hook is the backstop for the push gate.
- Give `push-gate` a `timeout` (seconds) at least as long as your gate.
- `gh pr ready` is the default way to mark a PR ready; the ready gate parses it.
  Deny it only if you want agents on a single flip path (`gh api` or MCP).
- Hook config is a guard path. Keep a mirror (`docs/agent-permissions.settings.json`)
  agents may edit; a human applies it to `.claude/settings.json`.
