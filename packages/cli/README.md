# immaculate-vibes (CLI)

The Immaculate Vibes **scaffolder + maintainer**. **Pre-1.0.**

```bash
immaculate-vibes init    [--dry-run] [--force] [--tier core,recommended]
immaculate-vibes doctor  [--json]
immaculate-vibes sync    [--dry-run] [--force]
```

`init` stamps the files that must physically live in a repo — config plus
thin shims that call into the versioned `@iv/*` packages. The logic stays in
the dependency; the stamped files stay near-empty, so `npm update @iv/*`
upgrades behavior without re-scaffolding. `doctor` reports drift; `sync`
re-emits drifted templates after an `@iv/*` update.

## What it stamps

| File | Tier | What it is |
| --- | --- | --- |
| `iv.config.mjs` | core | Project config. Every gate and hook reads its slice; omitted keys fall back to defaults. Generated minimal (everything commented). |
| `.pre-commit-config.yaml` | recommended | Pre-commit gates plus the pre-push `iv-gate run fast`, fail-closed (`npx --no-install`). |
| `.github/workflows/iv-ci.yml` | recommended | Optional CI running the fast tier (heavy tier commented). |
| `.github/dependabot.yml` | recommended | Weekly npm + monthly actions bumps (keeps `@iv/*` patched). |
| `.claude/settings.json` | recommended | Allow/ask/deny permission set and every `@iv/agent-hooks` hook wired to its event. |
| `docs/agent-permissions.settings.json` | recommended | The reviewed mirror of the settings; `iv-gate permissions-sync` keeps the two equal. |
| `.claude/agents/review-triage.md` | recommended | Restricted triage subagent (Read, Grep, Glob, Edit, Write only). |
| `.claude/commands/*.md` | recommended | `/review`, `/review-panel`, the single-lens reviews, `/screenshot-verify`, `/backlog-burndown`, `/merge-train`, `/release`. |
| `AGENTS.md` (+ `CLAUDE.md` symlink) | recommended | The always-on agent core with a read-on-demand table into `docs/`. An existing `CLAUDE.md` is never replaced. |
| `docs/*.md` | recommended | Gate, testing obligations, PR workflow, review rubric and taxonomy, permissions, prompt injection, project tracking, multi-agent, decisions, and a docs map. |
| `scripts/worktree-bootstrap.sh`, `scripts/web-setup.sh` | recommended | One-step worktree setup; idempotent cloud-session setup (never exits non-zero). |
| `.github/CODEOWNERS` | optional | Auto-request review on IV-managed + sensitive paths (opt-in via `--tier`). |

Markers go after YAML frontmatter and after a shebang, so commands, agents
and scripts stay valid.

## Safety model

- **Re-runnable.** An existing file is skipped (reported `skipped (exists)`),
  never clobbered, unless `--force`.
- **`--dry-run`** prints the plan and writes nothing.
- **Version-stamped + manifested.** Comment-friendly files carry an
  `iv:managed v<version>` marker; the authoritative record (per-file sha256 +
  version) lives in `.iv/manifest.json`, which also covers files that can't
  carry a comment (JSON uses a `$iv` key instead).
- **Tiers.** `--tier core` for the minimum; `core,recommended` (default)
  adds the hooks/CI/agent layer; `optional` for opt-in extras like CODEOWNERS.

## Drift maintenance (`doctor` / `sync`)

After `npm update @iv/*` ships newer templates, keep your repo current:

- **`doctor`** — read-only. Classifies each managed file as `ok`,
  `outdated` (IV's template moved on), `locally-modified` (you edited it),
  `missing`, or `untracked`. Exits **1** when anything needs action (except
  purely-informational `untracked`), so it doubles as a CI check.
- **`sync`** — re-emits `outdated`/`missing` files. It **never clobbers a
  locally-modified file** — those are reported and left alone unless you pass
  `--force`. `--dry-run` previews.

The three-way hash comparison (recorded in the manifest vs. on-disk vs. what
the current template produces) is what lets `sync` tell "IV's template
changed" apart from "the user edited this" — and only auto-update the former.
