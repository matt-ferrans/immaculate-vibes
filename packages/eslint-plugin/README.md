# @iv/eslint-plugin

Custom ESLint rules for Immaculate Vibes, exposed under the plugin name `iv`.
Each rule encodes an antipattern that AI-written code and tests fall into.

## Rules

| Rule | What it bans |
| --- | --- |
| `iv/no-session-mock-in-actions` | Mocking the session/auth module in action tests — stubbing the auth boundary deletes the test's value. Option `modules` names your session module(s). |
| `iv/no-mock-only-assertions` | `it()`/`test()` blocks whose only `expect()`s are against mocks. Requires ≥1 assertion against observable state. |
| `iv/no-nav-only-e2e` | Playwright specs whose only assertion is heading visibility. Requires a behavior assertion. |

See `docs/testing-obligations.md` (stamped by `immaculate-vibes init`) for the
full rationale.
