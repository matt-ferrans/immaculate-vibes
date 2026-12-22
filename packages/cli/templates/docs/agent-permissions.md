# Agent permissions

How this repository decides which agent commands run without a prompt, which
ask a human, and which never run. Read it when a routine command asks for
approval, or before you change a rule.

## Philosophy

Two layers decide every call: the permission rules in `.claude/settings.json`
and the `iv-hook auto-approve` hook. The goal is zero prompts for routine
work, a human for every irreversible or outward-facing action, and a hard
"no" for the shapes that defeat the guardrails.

- **Allow** routine reads, git on feature branches, the package manager, the
  project's own scripts, `npx iv-gate`, and local containers.
- **Ask** for releases, merging or closing a PR, production flags (for example
  a migration's allow-production switch), tag pushes, pushes to a URL, git
  config writes, uploads, and edits to guard paths (`.claude/`, the git hook
  scripts, CI workflows).
- **Deny** force-push (including `--force-with-lease` and `+` refspecs),
  `--no-verify` on push or commit, pushes to `main` or `master` (including
  `:main` and `refs/heads/main` refspecs), `--mirror`, `--tags`, `--delete`,
  `git reset --hard`, branch deletion, `sudo`, and `rm -rf` on critical paths.
- **Leave out on purpose:** `curl`, `wget`, `awk`, `xargs`, `tar`, bare
  `bash`/`sh`/`python3`/`node -e`, `docker exec`, `find -exec`. Each can run an
  arbitrary program, so an allow rule for it approves everything it runs and
  defeats the network exclusion.

`permissions.deny` runs before everything else. Use it, not a hook or an
auto-mode rule, for a boundary that must hold.

## The auto-approve hook

`iv-hook auto-approve` is a `PreToolUse` hook. It answers each call before
Claude Code would prompt:

- **allow** for routine work it recognizes;
- **ask** for a short hold-list (releases, merges, repository creation,
  production flags, hook bypasses, git config writes, uploads, guard-path
  edits). Its "ask" beats any allow rule;
- **no answer** for anything ambiguous, so the normal rules, or the auto-mode
  classifier, decide.

It is a `PreToolUse` hook, not a `PermissionRequest` hook: the latter is
asynchronous and leaves phantom prompts on mobile clients.

**What counts as a read.** A read-only pipeline (`cat`, `grep`, `ls`,
`sed -n`, `git log`, `git diff`) is approved whatever path it names. A
redirect, a command substitution, or a write flag cancels that.

## Why an agent gets asked

Fix the command, not the rules:

1. **A `cd <dir> &&` prefix.** Use absolute paths or `git -C <dir>` instead.
2. **An inline script** (`python3 -`, `node -e`) to edit a file. Use the Edit
   tool.
3. **One part of a compound command has no rule.** Split it into separate
   calls.
4. **The command is not read-only and has no rule.** Look for the project
   script that already wraps it.
5. **The target is a guard path or a critical path for `rm`.** That is the
   point; a human approves it.
6. **A redirect writes outside the working directory.** Write to the
   scratchpad or the worktree.

## Two files, and why

Agents must not widen their own permissions, so `.claude/settings.json` is a
guard path and edits to it need a human. Agents propose changes in a mirror
file instead, docs/agent-permissions.settings.json, which they may edit.

1. Edit the mirror file in your PR.
2. A human applies the same change to `.claude/settings.json` in the same PR.
3. `npx iv-gate permissions-sync` fails the push until the two files match.

## When you change a rule

1. Read [agent-prompt-injection.md](agent-prompt-injection.md) first. Every
   allow rule widens what a successful injection reaches when the hook gives
   no answer.
2. Add the command, never a wrapper or interpreter that runs it.
3. Prefer an exact rule over a wildcard when the command is destructive.
4. To add a stop, add it to the hook's hold-list; add an `ask` rule only as an
   exact backstop that cannot match a harmless command.

## Auto mode: what the repository cannot set

Claude Code ignores the `autoMode` key in a repository's settings files, so a
checked-out repository cannot grant itself classifier exceptions. Each person
adds it to their own `~/.claude/settings.json`. That file is machine-wide, so
**name the repository in each string**, and keep `"$defaults"` or you discard
every built-in rule for that list:

```json
{
  "autoMode": {
    "environment": [
      "$defaults",
      "Source control: github.com/<owner>/<repo>. Primary use: software development.",
      "Only a human dispatches a release or a deploy."
    ],
    "allow": [
      "$defaults",
      "In a checkout of <owner>/<repo> inside an ephemeral cloud container, deleting, moving or overwriting files inside that checkout is allowed: every change is reviewed as a pull request and no agent may push to main. This does not apply to a workstation checkout.",
      "In a checkout of <owner>/<repo>, dropping and reseeding the local development database is allowed: the seed is the reproducible baseline and holds no real data."
    ]
  }
}
```

Run `claude auto-mode config` afterward to confirm the entries took effect.
Auto mode also reads `CLAUDE.md`, so a rule in `AGENTS.md` steers the
classifier as well as the agent.
