# @iv/eslint-plugin

Custom ESLint rules for Immaculate Vibes, exposed under the plugin name `iv`.
Each rule encodes an antipattern that AI-written code and tests fall into.
Every rule is plain ESM in flat-config rule format and works on a plain
JS/JSX AST, so it runs under espree or a TypeScript parser. Each rule file
opens with a header that states what it bans, why, and its options.

`@iv/eslint-config` turns every rule on in its own file scope; use the plugin
directly only if you assemble your own config.

## Rules

### Test quality

| Rule | What it bans | Options |
| --- | --- | --- |
| `iv/no-session-mock-in-actions` | Mocking the session/auth module in action tests: stubbing the auth boundary deletes the test's value. | `modules`: your session module specifier(s) |
| `iv/no-mock-only-assertions` | `it()`/`test()` blocks whose only `expect()`s are against mocks. | none |
| `iv/no-nav-only-e2e` | Playwright specs whose only assertion is heading visibility. | none |
| `iv/require-assertion-count` | `it()`/`test()` blocks with zero `expect()` calls (`expect.assertions(n)` does not count). | none |
| `iv/no-tautological-assertions` | Blocks whose every assertion is filler: `toBeDefined`, `toBeTruthy`, `toBeFalsy`, `not.toThrow`, or a value compared with itself (`expect(x).toBe(x)`). | `weakMatchers`: replaces the filler list |
| `iv/no-snapshot-without-inline` | External `toMatchSnapshot()` / `toMatchFileSnapshot()` in unit tests; use `toMatchInlineSnapshot()`. | `matchers`: replaces the banned list |
| `iv/no-unconditional-skip` | `it.skip` / `test.skip` / `describe.skip` declaring a test, a bare `test.skip()`, `.skip.each`, `.todo`, and `xit` / `xtest` / `xdescribe`. `skipIf` / `runIf` and a conditional `test.skip(cond, why)` are allowed. | `allowTodo` (default `false`), `blocks` (default `it`, `test`, `describe`, `suite`) |

### Documentation

| Rule | What it bans | Options |
| --- | --- | --- |
| `iv/require-exported-jsdoc` | An exported function, class, or arrow/function-expression const (also one handed to `memo`/`forwardRef`/`cache`/`lazy`) with no non-empty `/** … */` block before it. A `//` comment does not count. | `wrappers`, `wrapperNamespaces` (default `React`) |

### Security

| Rule | What it bans | Options |
| --- | --- | --- |
| `iv/no-raw-token-nanoid` | A sized `nanoid(n)` outside the token module; a bare `nanoid()` or `Math.random()` filling a token-named target; any `nanoid/non-secure` import; `customAlphabet` / `customRandom`. | `allowedFiles` (globs), `tokenNamePattern` (default `"token"`), `tokenFunction` (default `"newToken"`), `tokenModule` |
| `iv/no-iso-text-compare` | Ordering an ISO-8601 timestamp string with `<`, `<=`, `>`, `>=` (a database's text timestamp format sorts differently). | `isoNamePattern`, `compareHelper` |
| `iv/no-uncast-bigint-sql` | A `sql<number>` template over `count`/`sum`/`avg`/rank/`extract` with no outer `::int` / `::float8` cast or `.mapWith(Number)`. Postgres drivers return bigint and numeric as strings. Needs a TypeScript parser to see the type argument. | `tags` (default `["sql"]`), `decoderMethods` (default `["mapWith"]`) |

### Frontend and accessibility

| Rule | What it bans | Options |
| --- | --- | --- |
| `iv/require-svg-a11y` | An inline `<svg>` that neither hides itself (`aria-hidden`) nor names itself (`aria-label`, `aria-labelledby`, or a `<title>` child). | none |
| `iv/require-th-scope` | A `<th>` with no `scope`, or a literal `scope` other than `col`, `row`, `colgroup`, `rowgroup`. | none |
| `iv/require-input-autocomplete` | A text-like `<input>` with no `autoComplete`, or an empty or non-string one (`"off"` is a valid answer). | none |
| `iv/no-conditional-live-region` | A `role="status"` or `aria-live` region mounted under `&&`, `\|\|`, `??` or a ternary; screen readers announce a change, not an insertion. | `liveRegionComponents`: your status components |
| `iv/no-literal-smooth-scroll` | A literal `behavior: "smooth"` in `scrollIntoView` / `scrollTo` / `scrollBy` / `scroll`, which ignores reduced motion. | `helper`: named in the message |
| `iv/no-unpinned-date-format` | `toLocaleDateString`, `toLocaleTimeString`, `Intl.DateTimeFormat`, or a date `toLocaleString` without both a locale and a `timeZone`; a bare `toLocaleString()`. | `bannedLocaleLiterals`, `localeConstant`, `helper` |
| `iv/rethrow-navigation-in-client-catch` | In a `"use client"` module, a `catch` around an `await`, or a `.catch()` callback, whose first statement does not rethrow the framework's navigation error (`unstable_rethrow(err)` or `if (isRedirectError(err)) throw err`). Excuse with a `// navigation-handled: <why>` comment. | `rethrowFunctions`, `guardFunctions`, `clientOnly` (default `true`), `excuseComment` |

See `docs/testing-obligations.md` (stamped by `immaculate-vibes init`) for the
full testing rationale.

## Not ported

Rules from the source project that encode one app's helpers rather than a
general failure (a tenant-scope query helper, URL-mirroring, mailto and
email-normalization helpers, a "today" helper) are left out; write your own
with the same shape if your app has the helper. `no-number-and-render` needs
type information and is not included yet.
