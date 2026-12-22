# @iv/gates

Immaculate Vibes CI/quality gates behind a single `iv-gate` CLI. **Pre-1.0.**

Scaffolded files in a consuming repo (pre-commit hooks, CI workflow steps)
call `npx iv-gate <name>` so the gate logic lives in this versioned package
rather than being copy-pasted into every project.

```bash
iv-gate <name> [--json]   # run a gate; exit 0 = clean, 1 = findings, 2 = usage error
iv-gate --list            # list available gates
```

## Gates

| Gate | What it checks |
| --- | --- |
| `doc-paths` | Every backtick-quoted file/dir path in the configured docs (default: `CLAUDE.md`, `AGENTS.md`, `docs/testing-obligations.md`) actually exists. Catches stale references that poison an agent's context. |
| `prompt-injection` | Scans tracked source for prompt-injection marker strings (`ignore previous instructions`, fake system/assistant prefixes, `[INST]` markers). A tripwire for hostile content arriving via review channels. |
| `changelog` | Parses a Keep-a-Changelog `CHANGELOG.md` and keeps a bundled type-safe mirror in sync. `iv-gate changelog` checks (fails if stale); `iv-gate changelog --sync` rewrites the mirror. |
| `routes` | Scans an app dir for page files, derives the route list (minus an exclude set), and keeps a manifest in sync. `iv-gate routes` checks; `iv-gate routes --sync` rewrites. Manifest body is overridable via `routes.render` for app-specific shapes. |
| `coverage-exclude` | Fails if a coverage config's `exclude` list grew (vs a git base ref) without an inline `// TODO(...)` comment justifying each added entry. Set `BASE_REF` env or `coverageExclude.baseRef`. |
| `banned-patterns` | Scans tracked source for "silent compromise" anti-patterns: empty catch blocks, error-swallowing returns, sentinel name fallbacks (`"Unknown"`/`"N/A"`…), and TODO/FIXME markers without a `(ref)`. The pure, dependency-free core of the smell system. |

The full aggregate smell report (`jscpd` duplication, `knip` unused
exports/files/deps, eslint complexity) shells out to those tools and lands
in a later phase; `banned-patterns` is the part that runs with zero deps.

### Library-only: `coderabbit-evaluate`

The pure CodeRabbit-gate **evaluator** (`@iv/gates/coderabbit-evaluate`) is
exported as a library, not wired into the `iv-gate` CLI. It's a pure
function from GitHub-API-shaped data (PR title, inline comments, reviews,
threads, commits) to a verdict (`clean` / `skip` / `pending` /
`unresolved` / `fresh-agent` / `error`) plus `render()` and `exitCode()`.
The `gh`-fetching wrapper that feeds it — the non-portable, network-bound
half — lands in a later slice; exporting the evaluator now keeps the
testable core available for unit tests.

## Config

Gates read their slice of `iv.config.{mjs,js,json}` at the project root
(found by walking up to the nearest `package.json`). Every key has a
default, so a repo with no config file still runs.

```jsonc
// iv.config.json
{
  "docPaths": {
    "targets": ["AGENTS.md", "README.md"],
    "allowlist": [".claude/settings*.json"],
    "knownPrefixes": ["src/", "scripts/"],
    "rootFiles": ["package.json", "tsconfig.json"]
  }
}
```

Each field falls back to the gate's default when omitted (see
`lib/doc-paths.mjs` → `DOC_PATHS_DEFAULTS`).

## Why `.mjs`, not `.ts`

The gates run via `npx iv-gate` in hooks and CI with no build step, so they
ship as plain ESM with no TypeScript toolchain required to execute. (A typed
public API can come later via `.d.ts` without changing the runtime shape.)
