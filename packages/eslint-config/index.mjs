// @iv/eslint-config — a framework-agnostic guardrail ESLint flat config,
// as a composable factory.
//
// What this DOES include (the reusable guardrails):
//   - jsx-a11y promotions to "error" for WCAG 2.1 AA (JSX/TSX scoped)
//   - eslint-plugin-security recommended
//   - sonarjs cognitive-complexity cap on source (off in tests)
//   - complexity / size / maintainability caps on source
//   - no-only-tests in test + e2e files
//   - the @iv/eslint-plugin rules, each on by default in its own file scope:
//       test quality on test globs, JSDoc and security on non-test source,
//       JSX accessibility on JSX/TSX source, rendering rules on all source
//   - eslint-config-prettier last
//
// What this DELIBERATELY does NOT include (app-specific, stays in the
// consumer's eslint.config.mjs):
//   - the eslint-config-next presets (framework choice is the app's)
//   - globalIgnores (path layout is the app's)
//
// Usage in a consuming flat config:
//
//   import { ivConfig } from "@iv/eslint-config";
//   export default [
//     ...nextVitals, ...nextTs,            // app's framework presets
//     ...ivConfig({ src: "src/**/*.{ts,tsx,mts}" }),
//     globalIgnores([...]),                // app's ignores
//   ];
//
// Every threshold and every file scope is overridable per option. IV rule
// options pass through `ruleOptions`, keyed by rule name without the `iv/`
// prefix; `false` turns a rule off:
//
//   ivConfig({
//     ruleOptions: {
//       "no-raw-token-nanoid": { allowedFiles: ["src/lib/tokens.ts"] },
//       "no-uncast-bigint-sql": false,
//     },
//   });

import security from "eslint-plugin-security";
import sonarjs from "eslint-plugin-sonarjs";
import noOnlyTests from "eslint-plugin-no-only-tests";
import prettierConfig from "eslint-config-prettier";
import ivPlugin from "@iv/eslint-plugin";

// jsx-a11y is an optional peer: a JSX project installs it, a backend-only
// project need not. Loaded once here so ivConfig() stays synchronous.
let installedJsxA11y = null;
try {
  installedJsxA11y = (await import("eslint-plugin-jsx-a11y")).default;
} catch (err) {
  if (err?.code !== "ERR_MODULE_NOT_FOUND") throw err;
  // Not installed: ivConfig() decides below whether that matters.
}

/** Rules applied to unit-test files (`unitTests`). */
const UNIT_TEST_RULES = [
  "no-mock-only-assertions",
  "require-assertion-count",
  "no-tautological-assertions",
  "no-snapshot-without-inline",
];
/** Rules applied to every test and e2e file (`tests` + `e2eDir`). */
const ALL_TEST_RULES = ["no-unconditional-skip"];
/** Rules applied to non-test source (`src`, `frontend`), minus `tests`. */
const SOURCE_RULES = [
  "require-exported-jsdoc",
  "no-raw-token-nanoid",
  "no-iso-text-compare",
  "no-uncast-bigint-sql",
  "no-unpinned-date-format",
  "no-literal-smooth-scroll",
  "rethrow-navigation-in-client-catch",
];
/** Rules that read JSX, applied to `frontend` files minus `tests`. */
const JSX_RULES = [
  "require-svg-a11y",
  "require-th-scope",
  "require-input-autocomplete",
  "no-conditional-live-region",
];

const DEFAULTS = {
  // Glob(s) for production source the complexity/quality caps and the IV
  // source rules (JSDoc, security, rendering) apply to.
  src: "src/**/*.{ts,tsx,mts}",
  // Glob(s) for JSX/TSX source the IV accessibility rules apply to.
  frontend: "src/**/*.{jsx,tsx}",
  // Globs never treated as documented source (declaration files).
  jsdocIgnores: ["**/*.d.ts"],
  // Globs treated as tests (relaxed limits, test-quality rules).
  tests: ["src/__tests__/**", "**/*.test.{ts,tsx}"],
  // Glob for the unit-test files the no-mock-only-assertions rule covers.
  unitTests: "src/__tests__/**/*.test.{ts,tsx}",
  // Glob for action tests the no-session-mock rule covers.
  actionTests: "src/__tests__/actions/**/*.test.{ts,tsx}",
  // Glob for Playwright e2e specs.
  e2e: "e2e/**/*.spec.ts",
  // Broad e2e glob for relaxed limits.
  e2eDir: "e2e/**",
  complexity: {
    cognitive: 15,
    cyclomatic: 15,
    maxLines: 500,
    maxLinesPerFunction: 75,
    maxParams: 4,
    maxDepth: 3,
    maxNestedCallbacks: 3,
  },
  // Per-rule options for IV rules, keyed by rule name (no `iv/` prefix). An
  // object becomes the rule's options; `false` turns the rule off.
  ruleOptions: {},
};

/** Normalize a glob option that may be a string or an array to an array. */
function globs(value) {
  return Array.isArray(value) ? value : [value];
}

/**
 * Build the `rules` object for a list of IV rule names: "error" by default,
 * `["error", options]` when `ruleOptions` names an object, "off" for `false`.
 */
function ivRules(names, ruleOptions) {
  const rules = {};
  for (const name of names) {
    const value = ruleOptions[name];
    if (value === false) rules[`iv/${name}`] = "off";
    else if (value && typeof value === "object") rules[`iv/${name}`] = ["error", value];
    else rules[`iv/${name}`] = "error";
  }
  return rules;
}

/**
 * Build the Immaculate Vibes flat-config array. See the header comment and
 * README for every option; all are optional.
 */
export function ivConfig(options = {}) {
  const o = {
    ...DEFAULTS,
    ...options,
    complexity: { ...DEFAULTS.complexity, ...(options.complexity ?? {}) },
  };
  const c = o.complexity;
  const unknownRules = Object.keys(o.ruleOptions).filter((name) => !(name in ivPlugin.rules));
  if (unknownRules.length > 0) {
    throw new Error(`ivConfig: unknown rule(s) in ruleOptions: ${unknownRules.join(", ")}`);
  }

  // `jsxA11y`: the plugin object to register; `"preset"` when another preset
  // (e.g. eslint-config-next) already registers it; `false` for no JSX.
  const jsxA11y = o.jsxA11y === undefined ? installedJsxA11y : o.jsxA11y;
  if (jsxA11y === null) {
    console.warn(
      "ivConfig: eslint-plugin-jsx-a11y is not installed, so the WCAG rules for JSX are off. " +
        'Install it, pass jsxA11y: "preset" if another preset registers it, or jsxA11y: false for a project without JSX.',
    );
  }

  return [
    // Tighten the WCAG 2.1 AA subset of jsx-a11y to error.
    ...(jsxA11y ? [{
      files: ["**/*.{jsx,tsx}"],
      ...(typeof jsxA11y === "object" ? { plugins: { "jsx-a11y": jsxA11y } } : {}),
      rules: {
        "jsx-a11y/alt-text": "error",
        "jsx-a11y/aria-props": "error",
        "jsx-a11y/aria-role": "error",
        "jsx-a11y/role-has-required-aria-props": "error",
        "jsx-a11y/heading-has-content": "error",
        "jsx-a11y/anchor-is-valid": "error",
        "jsx-a11y/label-has-associated-control": "error",
        "jsx-a11y/no-autofocus": "error",
      },
    }] : []),

    // Security static analysis
    {
      plugins: { security },
      rules: {
        ...security.configs.recommended.rules,
      },
    },

    // Cognitive complexity (sonarjs) on source only.
    {
      files: globs(o.src),
      plugins: { sonarjs },
      rules: {
        "sonarjs/cognitive-complexity": ["error", c.cognitive],
      },
    },
    {
      files: globs(o.tests),
      // Register sonarjs here too: o.tests can include globs outside o.src
      // (e.g. "**/*.test.{ts,tsx}"), and flat config validates even "off"
      // rules, so the plugin must be present for the matching scope.
      plugins: { sonarjs },
      rules: {
        "sonarjs/cognitive-complexity": "off",
      },
    },

    // Complexity / maintainability caps on source.
    {
      files: globs(o.src),
      rules: {
        complexity: ["error", { max: c.cyclomatic }],
        "max-depth": ["error", { max: c.maxDepth }],
        "max-lines": ["error", { max: c.maxLines, skipBlankLines: true, skipComments: true }],
        "max-lines-per-function": [
          "error",
          { max: c.maxLinesPerFunction, skipBlankLines: true, skipComments: true },
        ],
        "max-params": ["error", { max: c.maxParams }],
        "max-nested-callbacks": ["error", { max: c.maxNestedCallbacks }],
        "no-duplicate-imports": "error",
        "no-else-return": "error",
        "no-unneeded-ternary": "error",
        eqeqeq: ["error", "always"],
        curly: ["error", "all"],
        "no-console": ["error", { allow: ["warn", "error"] }],
      },
    },

    // Relaxed limits in tests + e2e.
    {
      files: [...globs(o.tests), ...globs(o.e2eDir)],
      rules: {
        "max-lines": "off",
        "max-lines-per-function": "off",
        "max-nested-callbacks": "off",
      },
    },

    // Block .only / .skip in committed tests; .fixme stays allowed.
    {
      files: [...globs(o.tests), ...globs(o.e2eDir)],
      plugins: { "no-only-tests": noOnlyTests },
      rules: {
        "no-only-tests/no-only-tests": [
          "error",
          { block: ["test", "it", "describe"], focus: ["only"] },
        ],
      },
    },

    // IV test-quality rules.
    {
      files: globs(o.actionTests),
      plugins: { iv: ivPlugin },
      rules: ivRules(["no-session-mock-in-actions"], o.ruleOptions),
    },
    {
      files: globs(o.unitTests),
      plugins: { iv: ivPlugin },
      rules: ivRules(UNIT_TEST_RULES, o.ruleOptions),
    },
    {
      files: [...globs(o.tests), ...globs(o.e2eDir)],
      plugins: { iv: ivPlugin },
      rules: ivRules(ALL_TEST_RULES, o.ruleOptions),
    },
    {
      files: globs(o.e2e),
      plugins: { iv: ivPlugin },
      rules: ivRules(["no-nav-only-e2e"], o.ruleOptions),
    },

    // IV documentation, security and rendering rules on non-test source.
    {
      files: [...globs(o.src), ...globs(o.frontend)],
      ignores: [...globs(o.tests), ...globs(o.e2eDir)],
      plugins: { iv: ivPlugin },
      rules: ivRules(SOURCE_RULES, o.ruleOptions),
    },
    // A declaration file has no body to document.
    {
      files: globs(o.jsdocIgnores),
      plugins: { iv: ivPlugin },
      rules: { "iv/require-exported-jsdoc": "off" },
    },

    // IV accessibility rules on JSX/TSX source.
    {
      files: globs(o.frontend),
      ignores: [...globs(o.tests), ...globs(o.e2eDir)],
      plugins: { iv: ivPlugin },
      rules: ivRules(JSX_RULES, o.ruleOptions),
    },

    // Prettier last to disable conflicting stylistic rules.
    prettierConfig,
  ];
}

export default ivConfig;
