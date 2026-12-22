# @iv/gates

Immaculate Vibes quality gates and the tiered gate runner behind a single
`iv-gate` CLI. **Pre-1.0.**

Scaffolded files in a consuming repo (pre-commit and pre-push hooks, harness
hooks, CI steps) call `npx iv-gate <name>` or `npx iv-gate run <tier>`, so the
gate logic lives in this versioned package rather than being copy-pasted into
every project.

```bash
iv-gate <name> [--json] [flags]           # run one gate
iv-gate run <tier> [--no-cache] [--json]  # run a tier: fast, heavy, full
iv-gate --list                            # list available gates
```

Exit codes: `0` clean, `1` findings, `2` usage or config error.

## Gates

| Gate | Fails on | Default tier |
| --- | --- | --- |
| `agent-context-size` | A file that loads whole into agent context (`AGENTS.md`, `.claude/commands/review.md`) over its byte budget (30,000); `CLAUDE.md` present but not a symlink to `AGENTS.md`. | fast |
| `doc-paths` | A backtick-quoted file/dir path in the configured docs that no longer exists. | fast |
| `prompt-injection` | Prompt-injection marker strings (`ignore previous instructions`, fake system/assistant prefixes, `[INST]`) in tracked source. | fast |
| `banned-patterns` | Silent-compromise patterns: empty catch blocks, error-swallowing returns, sentinel name fallbacks, TODO markers without a `(ref)`. | fast |
| `spelling` | A listed word in the other spelling variant (default: British forms in an American codebase), in prose, comments and identifiers. | fast |
| `lockfile` | A `package-lock.json` entry off the allowed registry or without an integrity hash; a duplicated single-copy package; an undocumented, drifted or stale `overrides` entry; a missing or empty lockfile. | fast |
| `changesets` | A malformed `.changelog/*.md` changeset. Also writes (`--add`) and folds (`--release`) them. | fast |
| `permissions-sync` | `.claude/settings.json` differs from the reviewed proposal (`docs/agent-permissions.settings.json`) on `permissions`/`hooks`. Skips when the proposal is absent. | fast |
| `new-file-has-test` | A source file added since the base ref (default `src/lib/**`, `src/app/actions/**`) that no test imports, directly or transitively. Type-only imports do not count. | heavy |
| `assertion-density` | A test file with 4+ tests and at most 1.5 assertions per test. | heavy |
| `coverage-floors` | A threshold in `coverage-thresholds.json` lowered or removed since the base ref without a new `floorNotes` reason. | heavy |
| `mutation-floors` | A floor in `mutation-thresholds.json` lowered or removed since the base ref without a new `floorNotes` reason. | heavy |
| `new-dependencies` | A dependency added since the base ref that 404s on the registry, or that cannot be verified (network failure). Warns on packages younger than 30 days. | full |
| `changelog` | A Keep-a-Changelog `CHANGELOG.md` whose generated, type-safe mirror is stale. `--sync` rewrites it. | — |
| `routes` | A route manifest out of sync with the app directory. `--sync` rewrites it. | — |
| `coverage-exclude` | A coverage config `exclude` list that grew without an inline `// TODO(...)` per added entry. | — |

Each gate's source file (`lib/<name>.mjs`) opens with what it fails on, why,
its config keys and its escape hatches.

### Diff gates and the base ref

`new-dependencies`, `new-file-has-test`, `coverage-floors`, `mutation-floors`
and `coverage-exclude` compare against a base ref, resolved one way for all of
them (`lib/git-base.mjs`): env `BASE_REF`, then the gate's `baseRef` config,
then `origin/main`. The floors, new-file and new-dependency gates compare
against the **merge-base** with that ref. When the ref is not a commit in the
clone, they skip with a note rather than guess.

### Changesets

```bash
iv-gate changesets                                   # validate every changeset
iv-gate changesets --add Fix "Stop the crash on empty input" --pr 207
iv-gate changesets --release v1.4.0 [--date 2026-06-01]
```

A changeset is `.changelog/<random id>.md`:

```markdown
---
category: Fix
pr: 207
---

Plain-language description of what changed and why it matters.
```

`--release` folds every pending changeset into `CHANGELOG.md` as
`## [v1.4.0] - 2026-06-01` (after `## [Unreleased]`), grouped by category in
configured order, newest PR first, as `- **Fix** — text (#207)` bullets that
the `changelog` gate parses. It then deletes the folded files. It refuses to
fold while any changeset is malformed, and a version already present is a
no-op. Run it once per release, serialized: it is the only step that edits
`CHANGELOG.md`.

### Floors files

Both floor gates read plain JSON (they never parse test-runner config; have
the runner read its thresholds from the same file):

```jsonc
{
  "default": 70,                                   // any top-level number is a floor
  "global": { "lines": 80, "branches": 70 },        // key: global.lines
  "files": {
    "src/lib/auth.ts": 92,                          // key: src/lib/auth.ts
    "src/lib/parser.ts": { "lines": 95 }            // key: src/lib/parser.ts#lines
  },
  "floorNotes": {
    "global": "Re-measured after removing the legacy importer."
  }
}
```

A lowered or removed floor passes only when `floorNotes` has an entry for the
floor's key or its group (`global`, or the file path) with at least
`minNoteWords` words **that is new or changed versus the base**. A floor on a
file the branch renamed carries over to the new path.

### Library-only: `coderabbit-evaluate`

The pure CodeRabbit-gate **evaluator** (`@iv/gates/coderabbit-evaluate`) is
exported as a library, not wired into the CLI. It's a pure function from
GitHub-API-shaped data to a verdict (`clean` / `skip` / `pending` /
`unresolved` / `fresh-agent` / `error`) plus `render()` and `exitCode()`.

## The tier runner

`iv-gate run <tier>` runs an ordered list of steps, cheapest first. A step is
a gate name (run in-process) or `{ "name": "...", "cmd": "..." }` (a shell
command run from the project root). `"tier:<name>"` includes another tier.

| Tier | Default steps | On failure |
| --- | --- | --- |
| `fast` | the fast gates above | stops at the first failure |
| `heavy` | `tier:fast`, the heavy gates, then `commands.heavy` (default `npm test`) | runs every step, reports each exit code |
| `full` | `tier:heavy`, `new-dependencies`, then `commands.full` (default none) | runs every step, reports each exit code |

Wire `fast` to the pre-push hook, `heavy` to the ready-for-review hook, and
`full` to the release script.

### Verdict cache

After a **complete** success, the runner stores a verdict under
`<git-common-dir>/iv/gate-cache/<key>`. The key is sha256 of:

- the working-tree id — `git write-tree` over a throwaway copy of the index
  with every change and untracked, non-ignored file added, so staged,
  unstaged and committed forms of one tree share a verdict;
- the resolved tier steps (JSON);
- the base ref name (env `BASE_REF`, else `origin/main`) and the commit it
  names;
- the Node version, the `@iv/gates` version, and a digest of its source.

A matching key skips the run with a note. `--no-cache` forces a run (and
re-stores on success). Failures are never stored. Any cache error degrades to
a full run. The store is in the shared git directory, so every worktree of a
clone shares it.

### Heavy pass record

When the tier named `heavy` passes on a clean worktree whose `HEAD` did not
change during the run (or is a cache hit on a clean worktree), the runner
writes:

```text
<git-common-dir>/iv/gate-heavy/<full HEAD sha>
```

This path is a contract: a ready-for-review hook checks it before letting a
pull request leave draft. Read and write it only through
`@iv/gates/heavy-pass` (`heavyPassPath(root, sha)`, `hasHeavyPass`,
`recordHeavyPass`). A dirty tree passes but records nothing.

### Escape hatch

`IV_GATE_SKIP=1 iv-gate run <tier>` passes without running anything, prints a
loud banner, and is never cached or recorded. Use it for a docs-only push
without a toolchain, never to get past a failure.

## Config

Gates read their slice of `iv.config.{mjs,js,json}` at the project root
(found by walking up to the nearest `package.json`). Every key has a default,
so a repo with no config file still runs. Defaults live in each gate's
`<NAME>_DEFAULTS` export.

```jsonc
// iv.config.json — every key optional; values shown are the defaults
{
  "agentContextSize": {
    "defaultMaxBytes": 30000,
    "budgets": [
      { "file": "AGENTS.md", "reason": "loads into every session and every subagent" },
      { "file": ".claude/commands/review.md", "reason": "loads whole on every review run" }
    ],
    "symlink": { "link": "CLAUDE.md", "target": "AGENTS.md" }   // null turns it off
  },
  "permissionsSync": {
    "live": ".claude/settings.json",
    "proposal": "docs/agent-permissions.settings.json",
    "keys": ["permissions", "hooks"]
  },
  "lockfile": {
    "lockfile": "package-lock.json",
    "allowedRegistry": "https://registry.npmjs.org/",
    "singleCopy": {},                       // { "<package>": "<what breaks with two copies>" }
    "overridesFile": "security/package-overrides.json"
    // { "overrides": [ { "key", "range", "reason", "removeWhen" } ] }
  },
  "newDependencies": {
    "baseRef": "origin/main",
    "registry": "https://registry.npmjs.org",
    "minAgeDays": 30,
    "timeoutMs": 10000,
    "packageFiles": ["package.json"],
    "fields": ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
  },
  "spelling": {
    "variant": "american",                  // or "british"
    "builtins": true,
    "families": {},                         // { ize, yze, or, er, nse, ll: [American forms], pairs: { wrong: right } }
    "allowedRuns": [],                      // [{ "text": "...", "reason": "..." }]
    "extensions": ["ts", "tsx", "js", "jsx", "mjs", "cjs", "css", "scss", "md", "mdx", "sh",
                   "yml", "yaml", "html", "toml", "txt", "py", "rb", "go", "rs"],
    "exclude": ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock",
                "CHANGELOG.md", "iv.config.mjs", "iv.config.js", "iv.config.json"],
    "maxFileBytes": 2097152
  },
  "coverageFloors": { "file": "coverage-thresholds.json", "baseRef": "origin/main", "minNoteWords": 3 },
  "mutationFloors": { "file": "mutation-thresholds.json", "baseRef": "origin/main", "minNoteWords": 3 },
  "newFileHasTest": {
    "sourceGlobs": ["src/lib/**", "src/app/actions/**"],
    "sourceExtensions": ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"],
    "testGlobs": ["**/*.test.*", "**/*.spec.*", "**/__tests__/**", "test/**", "tests/**"],
    "excludeTestGlobs": ["e2e/**"],
    "aliases": { "@/": "src/" },
    "allowlist": [],                        // [{ "file": "...", "reason": "..." }]
    "baseRef": "origin/main"
  },
  "assertionDensity": {
    "testGlobs": ["**/*.test.*", "**/*.spec.*", "**/__tests__/**/*.*"],
    "excludeGlobs": [],
    "minTests": 4,
    "maxDensity": 1.5
    // assertionPatterns / exactPatterns: regex sources; see lib/assertion-density.mjs
  },
  "changesets": {
    "dir": ".changelog",
    "changelog": "CHANGELOG.md",
    "categories": ["Feature", "Fix", "Security", "Infra", "Docs", "Internal"]  // else changelog.categories
  },
  "docPaths": {
    "targets": ["CLAUDE.md", "AGENTS.md", "docs/testing-obligations.md"]
  },

  // Tier runner (top level)
  "tiers": {},                              // { "<tier>": [ "gate-name" | "tier:<name>" | { "name", "cmd" } ] }
  "commands": {
    "heavy": [{ "name": "test", "cmd": "npm test" }],
    "full": []
  },
  "failFastTiers": ["fast"]
}
```

### Spelling families

The spelling gate lists words explicitly, never by suffix rule (a rule cannot
tell a listed verb from `advise` or `supervise`). Each family entry is written
in its **American** form and expands to every inflection; the other spelling
is derived:

| Family | Entry | Also covers |
| --- | --- | --- |
| `ize` | `organize` | `organise`, `organised`, `organising`, `organiser`, `organisation`, … |
| `yze` | `analyze` | `analyse`, `analysed`, `analysing`, `analyser` |
| `or` | `color` | `colour`, `colours`, `coloured`, `colourful`, … |
| `er` | `center` | `centre`, `centres`, `centred`, `centring` |
| `nse` | `defense` | `defence`, `defences` (American variant only) |
| `ll` | `canceled` | `cancelled` |
| `pairs` | `{ "grey": "gray" }` | used as written |

Markdown code spans and fenced blocks are skipped, and `allowedRuns` entries
(with a reason) exempt external names. Neither is for keeping prose in the
other variant.

## Why `.mjs`, not `.ts`

The gates run via `npx iv-gate` in hooks and CI with no build step, so they
ship as plain ESM with no TypeScript toolchain required to execute, and they
use Node built-ins only.
