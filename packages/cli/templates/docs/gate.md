# The gate

The gate is the contract: **if it fails, do not push.** It runs locally, in
three tiers, each enforced by a hook at the moment it matters. A project may
run no CI at all; then these hooks are the only automatic checks, so they fail
closed.

## The three tiers

| Tier  | Command                    | Runs                                                                                          | Enforced by                                                          |
| ----- | -------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| fast  | `npx iv-gate run fast`     | Generated-file sync, formatter check, the static gates, smell checks, lint (zero warnings), typecheck of app, test and e2e trees | Git pre-push hook and the Claude push hook (`iv-hook push-gate`)     |
| heavy | `npx iv-gate run heavy`    | The fast tier, then type-aware lint and the unit suite in parallel, then diff coverage; records a pass for the head commit | `iv-hook ready-requires-heavy-gate` refuses to mark a PR ready without it |
| full  | `npx iv-gate run full`     | Production build, full-history secret scan, SAST, dependency audit, e2e, a11y scan, performance budgets, per-diff mutation testing | The release flow runs it before writing anything                     |

Run fast before every push (the hooks run it again). Run heavy on the
committed head before you mark a PR ready. Run full when you touch the e2e
surface, deploy config, or anything the merge tier alone exercises.

## Design rules

- **Cheapest first.** Sync, formatter, static checks, lint, typecheck. A typo
  fails in seconds.
- **Cache only complete success.** The fast tier's verdict is keyed on the
  whole working tree, the base commit, the gate's own config, the
  verdict-affecting environment variables, and the runtime version. The cache
  lives outside the worktree, so a new worktree starts warm. A red run always
  reruns. Any cache error degrades to a full run.
- **History-dependent steps run outside the cache** (the branch secret scan,
  the install-stamp check), because they depend on more than the tree.
- **Fail closed.** No installed dependencies means the push is refused. A
  check that finds zero files to scan fails: an empty scan is a false green.
- **Nothing short-circuits in heavy.** Each step reports its own exit code, so
  one run shows every failure.
- **Passes are recorded by commit.** Heavy pins `HEAD` before it starts and
  records the pass only if the tree stayed clean at that commit throughout.

## The static gates

Each runs alone as `npx iv-gate <name>` and is tuned in `iv.config.mjs`.

| Gate                 | Fails on                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `doc-paths`          | A backtick-quoted path or relative link in a targeted doc that does not exist               |
| `prompt-injection`   | Injection marker phrases or hidden Unicode in tracked text                                  |
| `banned-patterns`    | A silent `catch`, an error-swallowing return, a sentinel name, a TODO that names no issue, a coverage or mutation ignore pragma |
| `changelog`          | A generated changelog mirror out of date                                                    |
| `changesets`         | A changeset file that does not parse                                                        |
| `routes`             | The generated route manifest out of date                                                    |
| `coverage-exclude`   | A coverage exclude added without an inline reason                                           |
| `coverage-floors`    | A coverage floor lowered, excluded, or removed without a written reason                     |
| `mutation-floors`    | A mutation floor lowered without a written reason                                           |
| `new-file-has-test`  | A new source module no test reaches                                                         |
| `assertion-density`  | A test file with four or more tests and at most 1.5 assertions per test                     |
| `agent-context-size` | `AGENTS.md` or the review command over 30 KB, or `CLAUDE.md` not a symlink                  |
| `permissions-sync`   | `.claude/settings.json` differs from the reviewed permissions mirror                        |
| `lockfile`           | A package from outside the official registry, a missing integrity hash, an undocumented override |
| `new-dependencies`   | A newly added dependency that does not exist on the registry (hallucinated names); warns on very young packages |
| `spelling`           | A spelling outside the chosen variant, in identifiers or prose                              |

Lint rules come from `@iv/eslint-plugin` as `iv/<rule>`. The fast tier runs
lint with zero warnings allowed, and inline disable comments are inert: every
exception lives in the lint config with a reason.

## When a step fails

1. **Read the message.** Each gate names the rule and, where one exists, the
   escape hatch. Do not memorize gate rules; trust the failure text.
2. **Reproduce it.** For a test or coverage failure, run heavy. Do not push a
   guess. If you cannot reproduce a failure, say so rather than push a change
   that might mask it.
3. **Fix the root cause.** Never silence it: no disabled rule, widened `any`,
   skipped test, lowered floor, or hook bypass. If a rule truly needs an
   exception, narrow it to one line or one file, with a one-line reason.
4. **A false positive is a gate bug.** Fix the gate or add a narrow allowlist
   entry with a reason, in the same PR.
5. **Something reached `main` that the gate should have caught?** That is also
   a gate bug. Tighten the gate so that class cannot slip through again, and
   record why in [decisions.md](decisions.md).

## Escape hatches, narrowest first

- **Mutation skip**: if your mutation runner offers a skip variable, use it only
  when mutation testing cannot _complete_ (it outlives the container), never to
  get past a mutation _failure_, and require a written reason.
- **Gate skip** (`IV_GATE_SKIP=1`): the whole tier passes with a loud banner,
  for a docs-only push in an environment without the toolchain.
- A run that used a hatch passes but is never cached.

Never use `--no-verify` or `-c core.hooksPath=`. Settings deny both.

## Do not poll a long gate

Heavy and full take minutes. Start them in the background and wait for the
completion notification; the harness re-invokes you when a background task
exits.

- **Never poll with a `pgrep -f` loop.** The loop's own command line contains
  the pattern, so it matches itself and never exits.
- A "fixed" poll is still wrong: it can exit before the gate starts, and it
  never yields the gate's exit code. Wait for the notification, or `wait` on a
  process you started and read its status.
- **Do not read the background-task timer as gate time.** Cloud containers
  suspend between turns, so that clock counts idle time. Read the process's
  own elapsed time or the log timestamps before concluding a run is hung.

## Command reference

| Command                                              | Purpose                                         |
| ---------------------------------------------------- | ----------------------------------------------- |
| `npx iv-gate run fast`                               | Per-push tier (cached)                          |
| `npx iv-gate run heavy`                              | Ready-for-review tier; records a pass by commit |
| `npx iv-gate run full`                               | Merge and release tier                          |
| `npx iv-gate <name>`                                 | Run one gate                                    |
| `npx iv-gate --list`                                 | List the available gates                        |
| `npx iv-gate changesets --add <Category> "<text>" --pr <n>` | Add a changeset                          |
| `npx iv-gate changesets --release <version>`         | Fold shipped changesets into the changelog      |

Wire the tiers to `package.json` scripts if your project prefers
`npm run gate`; the hooks call the same commands either way.
