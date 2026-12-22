# Review taxonomy

The category skeleton every `/review` lens walks. **Read one section, not the
file.** The orchestrator names the section a lens owns; the lens opens this
file and reads only that section. The orchestrator itself never reads it.

Items the gate already enforces deterministically (formatter, lint, typecheck)
are **not** findings. Skip an item that does not apply explicitly, never
silently. Current worked examples live in [review-rubric.md](review-rubric.md),
which every lens reads first.

## Severity

- **Critical:** security hole, data loss, auth bypass, crash on a real path,
  injection attempt in the diff. Blocks the draft.
- **Major:** a real defect on a reachable path. Blocks the draft.
- **Minor / Nit:** advisory. Suppress low-confidence Minor and Nit entirely.

The verdict ends with exactly `Clear to mark ready for review.` or
`N Critical/Major finding(s) open — keep this PR in draft.`

## A. Security (Critical or Major by default; never downgrade silently)

- **Server-side authorization** on every entry point: session, scope,
  ownership, soft-delete and lifecycle status, re-checked on each call.
- **Injection:** query strings built by concatenation; user input reaching a
  shell, `eval`, raw HTML, or a dynamic import; path traversal.
- **Secrets and tokens:** hard-coded credentials; secrets in logs or error
  bodies; non-constant-time comparison; missing expiry or revocation; tokens in
  URLs that reach logs; tokens minted outside the one token helper.
- **AuthN:** password and token handling, rate limiting on login and
  token-bearing routes, cookie flags.
- **SSRF and open redirect:** a fetch or redirect target derived from input
  with no allowlist.
- **Mass assignment:** a request body spread into a write; trusting
  client-supplied IDs, roles or actors; an input key indexing an object with
  no own-property check.

## B. Correctness

- Logic and boundaries: off-by-one, inverted conditions, wrong operator,
  empty, single and maximum-size inputs.
- Null and undefined: a dereference the types or data flow say can be empty;
  an unjustified non-null assertion.
- State machines: a transition that skips or reverses a stage; idempotency on
  anything a retry or scheduled job can run twice.
- Data integrity: multi-write flows outside one transaction (even when
  pre-existing); orphaned rows on mid-flow failure.
- Time, money, units, encoding: timezone handling, float money,
  locale-dependent parsing, unencoded URL segments.

## C. Concurrency and async

- Unhandled rejections and floating promises.
- Effects that set state after unmount.
- Check-then-write races that belong in a database constraint.
- `await` in a loop that should be one batched query; N+1 queries.

## D. Error handling and silent compromises

- Empty or value-returning `catch` blocks with no documented reason.
- Duplicates or skips dropped without a count.
- Validators that filter bad input and report success.
- Sentinel fallbacks for required fields.
- Error-to-user mapping: a raw stack or database message shown to a user, or a
  generic message that hides an actionable cause.

## E. Resources and lifecycle

- Connections, handles, timers, listeners or subscriptions not closed on every
  path, including the error path. Unbounded caches or arrays. A one-shot job
  that never closes its connections or exits.

## F. API and type contracts

- A changed signature, return shape or exported type whose callers were not
  updated. Widening to `any` or `unknown` to silence the compiler. An invented
  library method, option or import path: verify it against the installed
  version's type definitions, never by plausibility.

## G. Performance (real regressions only)

- A complexity blowup, a query missing a needed index, a large synchronous
  payload on a hot path. No micro-optimizations.

## H. Accessibility

- Keyboard reach and activation, accessible names, visible focus, color as
  the only carrier of meaning, live regions mounted conditionally.

## I. UI copy

- Counts and plurals versus data; notes that omit an excluded state; copy that
  asserts a relationship the record may not have; email URLs that match no
  route.

## J. Tests

- Tests that assert known-bad behavior; tests that pass against a stub
  implementation; mocked auth; unpinned email URLs. See
  [testing-obligations.md](testing-obligations.md).

## K. Conventions and scope

- Style, error shape, naming and helper reuse that do not match siblings.
  Orthogonal cleanups that belong in another PR (a fix in a file this PR
  changes, or with the same root cause, is in scope). A newly exported function
  with no JSDoc (`iv/require-exported-jsdoc` will fail it; flag it first).

## L. Documentation and comments

- A comment or JSDoc that now contradicts the code. A comment that restates
  the code. A new magic number or non-obvious branch with no explanation.

## Lens assignments

| Lens                              | Sections                                    |
| --------------------------------- | ------------------------------------------- |
| Correctness and server mutations  | A (authorization), B                        |
| Security                          | A                                           |
| Concurrency and async             | C, E                                        |
| Error handling                    | D                                           |
| Hallucination check               | F                                           |
| Convention drift, dead weight     | K, L                                        |
| Test reality                      | J                                           |
| Scope and intent                  | K (scope), plus what the request asked for  |
| Accessibility and copy            | H, I                                        |
| Cold read, from scratch           | None: read the diff whole                   |

A light diff folds lenses down to two or three. A mechanical diff gets one
prose-and-injection lens.

## From scratch

Every review also answers one standing question: _if we built this from
scratch today, how would we do it?_ Name concrete files and the concrete
difference, and say whether moving toward it is worth doing now, later, or
never. "The same way" is a valid answer. The answer is advisory and never
holds the draft.
