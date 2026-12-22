# Testing obligations

The authoritative testing contract. Agents once gamed the suite with stubbed
auth, mock-only assertions, heading-visibility e2e specs and high-stakes code
excluded from coverage. Each rule below closes one of those holes, and each
names what enforces it. Where a lint rule or gate enforces a rule, a push that
breaks it is refused.

## The rules

| #   | Rule | Enforced by |
| --- | ---- | ----------- |
| 1   | **Auth is not mockable.** Tests of server-side mutations never mock the session module. Mock only the request boundary (cookies, headers) and sign in through a real helper that seeds a user and installs a real signed token. Add one negative test per action: no session gives the auth-failure shape. | `iv/no-session-mock-in-actions` |
| 2   | **Assert observable state.** Every test asserts on a database row, a return value, a thrown error or rendered output, not only on mock calls. A test that passes against `return null` tests nothing. | `iv/no-mock-only-assertions` |
| 3   | **No empty or filler tests.** Zero `expect()` calls, or only `toBeDefined`, `toBeTruthy` or `not.toThrow`, asserts nothing. So does comparing a value to itself. | `iv/require-assertion-count`, `iv/no-tautological-assertions`, `npx iv-gate assertion-density` |
| 4   | **No external snapshot files** in unit tests. Use `toMatchInlineSnapshot()`, so the expected value is reviewed in the diff. | `iv/no-snapshot-without-inline` |
| 5   | **E2E asserts behavior**, not heading visibility. Write one behavior-asserting spec per critical user journey, ranked by impact, before any navigation smoke test. | `iv/no-nav-only-e2e` |
| 6   | **No unconditional skip or focus.** No `.only`, `.skip` or `.todo` left in. Use a conditional skip (`it.skipIf(cond)`) for a real platform guard. | Lint (focused- and skipped-test rules in the shared config) |
| 7   | **E2E uses the runner's own waiting.** No fixed sleeps, no network-idle waits, no forced clicks, no `expect(await loc.textContent())`. Use retrying web-first matchers. | Lint (the e2e runner's plugin, in the shared config) |
| 8   | **Run a new e2e spec before you push it.** A spec once shipped asserting copy that never existed. Run it green locally and say so in the PR. | Process |
| 9   | **Coverage floors only rise.** Floors are per file. A new exclude carries an inline reason; a lowered floor carries a written reason. Every new source module is reached by a test. | `npx iv-gate coverage-floors`, `npx iv-gate coverage-exclude`, `npx iv-gate new-file-has-test` |
| 10  | **Mutation score matters.** Run per-diff mutation testing on high-stakes files and paste its verdict line word for word into the PR body. | `npx iv-gate mutation-floors`; mutation runs in the full tier |
| 11  | **Fresh-reviewer rule.** The agent that writes production code does not write its tests. | Process (see below) |

Grandfather lists in the lint config may only shrink. Never add an entry to
pass your own change.

## Coverage and mutation

- **Coverage is per file.** Suggested floors: 90 lines, 90 functions, 80
  branches, 90 statements by default; 95 / 95 / 90 / 95 for auth, session,
  token, password and email-template code.
- **Diff coverage** in the heavy tier fails on any new or changed statement
  that no test runs.
- **Mutation testing is the ground truth.** Coverage proves a line ran; a
  killed mutant proves a test fails when the line is wrong. Run it only on
  changed files inside a high-stakes set: server-side mutations, auth,
  email templates, scoring or money math, rate limiting.
- **Two mutation floors:** a global break threshold over the changed set, and
  per-file floors set to each file's measured score, rounded down. A floor
  drop needs a written reason; `mutation-floors` checks for it.
- **One verdict line:** `PASSED` (exit 0), `FAILED` (exit 1), or `SKIPPED`
  (exit 2, nothing measured). `SKIPPED` is not a pass.
- A mutation tool cannot mutate a _deleted_ method call (a dropped filter or
  limit), so assert those calls directly, for example on the built query.
- Run mutation testing before you open a PR that changes high-stakes code,
  even though the per-push tier does not.

## Test infrastructure

- **Use the production database dialect in tests.** Prefer an in-memory
  engine of the same database that replays the committed migrations, so the
  test schema tracks production with no hand-kept DDL.
- **A database costs per file, not per test.** Add cases to an existing
  database-backed file. Test pure code without a database.
- **Split unit tests by environment:** a server project (server code and
  static render) and a DOM project (interaction). Never assert tab order,
  focus traps or `:focus-visible` in a simulated DOM; that belongs in a real
  browser.
- **A partial unique index gets a behavioral test** that inserts two matching
  rows and asserts the violation.
- **Email URLs are regression-pinned.** Capture the send call's arguments and
  assert each URL against the real route shape. Route drift makes 404s for
  recipients and breaks no other test.

## Fresh-reviewer test authoring

1. The author commits the implementation.
2. A separate agent reads only the spec or PR description and writes the
   tests, with no view into the author's reasoning.
3. The author may bring those tests into the PR but may not weaken an
   assertion. A test that fails is a finding, not a test to fix.

Test-writing subagents open no PRs and are never rationed.

## Reviewer checklist

- Does every new or changed server-side mutation have a test through a real
  session, plus a no-session negative test?
- Is every mock assertion paired with an assertion on a real outcome?
- Does a test assert a known-bad behavior as correct? That entrenches the bug.
- Does each new e2e spec change state, or only navigate?
- Did a coverage exclude grow, and is it justified inline?
- Did the schema add a partial or unique index, and is there a test that it
  rejects duplicates?
- Did the change stop rendering a string? Search the test trees for that
  literal; an untouched spec may assert on it.
