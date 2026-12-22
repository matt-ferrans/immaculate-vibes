# @iv/eslint-config

A framework-agnostic guardrail ESLint flat config, as a
composable factory. **Pre-1.0.**

```js
// consuming eslint.config.mjs
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { ivConfig } from "@iv/eslint-config";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  ...ivConfig(), // a11y promotions, security, complexity caps, test-quality rules, prettier-last
  globalIgnores([".next/**", "coverage/**"]),
]);
```

## What it includes

- jsx-a11y promotions to `error` (WCAG 2.1 AA subset), JSX/TSX scoped
- `eslint-plugin-security` recommended
- `sonarjs/cognitive-complexity` cap on source (off in tests)
- complexity / size / maintainability caps on source
- `no-only-tests` in test + e2e files
- every `@iv/eslint-plugin` rule, each in its own file scope (table below)
- `eslint-config-prettier` last

## What it leaves to the consumer

- the framework preset (e.g. `eslint-config-next`) — that's the app's choice
- `globalIgnores` — that's the app's path layout

## IV rules and where they apply

| Scope (option) | Default glob | Rules |
| --- | --- | --- |
| `actionTests` | `src/__tests__/actions/**/*.test.{ts,tsx}` | `no-session-mock-in-actions` |
| `unitTests` | `src/__tests__/**/*.test.{ts,tsx}` | `no-mock-only-assertions`, `require-assertion-count`, `no-tautological-assertions`, `no-snapshot-without-inline` |
| `tests` + `e2eDir` | `src/__tests__/**`, `**/*.test.{ts,tsx}`, `e2e/**` | `no-unconditional-skip` |
| `e2e` | `e2e/**/*.spec.ts` | `no-nav-only-e2e` |
| `src` + `frontend`, minus `tests` and `e2eDir` | `src/**/*.{ts,tsx,mts}`, `src/**/*.{jsx,tsx}` | `require-exported-jsdoc` (off for `jsdocIgnores`, default `**/*.d.ts`), `no-raw-token-nanoid`, `no-iso-text-compare`, `no-uncast-bigint-sql`, `no-unpinned-date-format`, `no-literal-smooth-scroll`, `rethrow-navigation-in-client-catch` |
| `frontend`, minus `tests` and `e2eDir` | `src/**/*.{jsx,tsx}` | `require-svg-a11y`, `require-th-scope`, `require-input-autocomplete`, `no-conditional-live-region` |

See the `@iv/eslint-plugin` README for what each rule bans and its options.

## Options

All options are optional; `ivConfig()` with no argument uses the defaults.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `src` | glob or globs | `src/**/*.{ts,tsx,mts}` | Production source: complexity caps and the IV source rules |
| `frontend` | glob or globs | `src/**/*.{jsx,tsx}` | JSX source: the IV accessibility rules |
| `tests` | globs | `src/__tests__/**`, `**/*.test.{ts,tsx}` | Test files: relaxed limits, excluded from source rules |
| `unitTests` | glob or globs | `src/__tests__/**/*.test.{ts,tsx}` | Unit tests: the test-quality rules |
| `actionTests` | glob or globs | `src/__tests__/actions/**/*.test.{ts,tsx}` | Action/handler tests: `no-session-mock-in-actions` |
| `e2e` | glob or globs | `e2e/**/*.spec.ts` | Playwright specs: `no-nav-only-e2e` |
| `e2eDir` | glob or globs | `e2e/**` | Everything e2e: relaxed limits, `no-unconditional-skip` |
| `jsdocIgnores` | glob or globs | `**/*.d.ts` | Files where `require-exported-jsdoc` is off |
| `complexity` | object | see below | `cognitive` 15, `cyclomatic` 15, `maxLines` 500, `maxLinesPerFunction` 75, `maxParams` 4, `maxDepth` 3, `maxNestedCallbacks` 3 |
| `ruleOptions` | object | `{}` | Per-rule options for IV rules, keyed by rule name without `iv/`. An object becomes the rule's options; `false` turns the rule off. An unknown rule name throws. |

```js
...ivConfig({
  ruleOptions: {
    "no-raw-token-nanoid": {
      allowedFiles: ["src/lib/tokens.ts"],
      tokenFunction: "newToken",
      tokenModule: "src/lib/tokens.ts",
    },
    "no-session-mock-in-actions": { modules: ["@/server/session"] },
    "no-unpinned-date-format": { bannedLocaleLiterals: ["en-US"], localeConstant: "APP_LOCALE" },
    "no-conditional-live-region": { liveRegionComponents: ["StatusMessage"] },
    "no-uncast-bigint-sql": false, // no SQL tagged templates here
  },
}),
```

`no-uncast-bigint-sql` reads the `sql<number>` type argument, so it reports
only when the consumer parses with a TypeScript parser (typescript-eslint).

## jsx-a11y

`eslint-plugin-jsx-a11y` is an optional peer. When it is installed, `ivConfig()`
registers it and raises its WCAG 2.1 AA subset to error on `.jsx`/`.tsx`. Pass
`jsxA11y: "preset"` when another preset (such as `eslint-config-next`) already
registers the plugin, a plugin object to use a specific copy, or `false` for a
project without JSX. If it is missing and not set, `ivConfig()` warns and
leaves those rules off.
