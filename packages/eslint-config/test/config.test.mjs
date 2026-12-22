// Tests for @iv/eslint-config's ivConfig() factory: shape, options, and that
// each IV rule fires in (and only in) its documented file scope, linted
// through the ESLint class over small fixture files in a temp dir.

import { describe, it, before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import prettierConfig from "eslint-config-prettier";
import ivPlugin from "@iv/eslint-plugin";
import defaultExport, { ivConfig } from "../index.mjs";

const ALL_IV_RULES = Object.keys(ivPlugin.rules).map((n) => `iv/${n}`);

/** Every config object in `config` that sets `rule`, with its setting. */
function settingsOf(config, rule) {
  return config.filter((c) => c.rules && rule in c.rules).map((c) => c.rules[rule]);
}

/** The single config object that sets `rule` to something other than "off". */
function scopeOf(config, rule) {
  const objs = config.filter((c) => c.rules?.[rule] !== undefined && c.rules[rule] !== "off");
  assert.equal(objs.length, 1, `${rule} is enabled in ${objs.length} config objects`);
  return objs[0];
}

describe("ivConfig() shape", () => {
  it("returns a flat config array with prettier last; default export is ivConfig", () => {
    const config = ivConfig();
    assert.ok(Array.isArray(config));
    assert.ok(config.length > 0);
    for (const c of config) assert.equal(typeof c, "object");
    assert.equal(config.at(-1), prettierConfig);
    assert.equal(defaultExport, ivConfig);
  });

  it('turns every @iv/eslint-plugin rule on as "error" by default', () => {
    const config = ivConfig();
    for (const rule of ALL_IV_RULES) {
      assert.deepEqual(
        settingsOf(config, rule).filter((s) => s !== "off"),
        ["error"],
        `${rule} default setting`,
      );
    }
  });

  it("scopes each IV rule to the documented default globs", () => {
    const config = ivConfig();
    const files = (rule) => scopeOf(config, rule).files;
    const ignores = (rule) => scopeOf(config, rule).ignores;
    assert.deepEqual(files("iv/no-session-mock-in-actions"), [
      "src/__tests__/actions/**/*.test.{ts,tsx}",
    ]);
    for (const r of [
      "no-mock-only-assertions",
      "require-assertion-count",
      "no-tautological-assertions",
      "no-snapshot-without-inline",
    ]) {
      assert.deepEqual(files(`iv/${r}`), ["src/__tests__/**/*.test.{ts,tsx}"]);
    }
    assert.deepEqual(files("iv/no-unconditional-skip"), [
      "src/__tests__/**",
      "**/*.test.{ts,tsx}",
      "e2e/**",
    ]);
    assert.deepEqual(files("iv/no-nav-only-e2e"), ["e2e/**/*.spec.ts"]);
    const testGlobs = ["src/__tests__/**", "**/*.test.{ts,tsx}", "e2e/**"];
    for (const r of [
      "require-exported-jsdoc",
      "no-raw-token-nanoid",
      "no-iso-text-compare",
      "no-uncast-bigint-sql",
      "no-unpinned-date-format",
      "no-literal-smooth-scroll",
      "rethrow-navigation-in-client-catch",
    ]) {
      assert.deepEqual(files(`iv/${r}`), ["src/**/*.{ts,tsx,mts}", "src/**/*.{jsx,tsx}"]);
      assert.deepEqual(ignores(`iv/${r}`), testGlobs);
    }
    for (const r of [
      "require-svg-a11y",
      "require-th-scope",
      "require-input-autocomplete",
      "no-conditional-live-region",
    ]) {
      assert.deepEqual(files(`iv/${r}`), ["src/**/*.{jsx,tsx}"]);
      assert.deepEqual(ignores(`iv/${r}`), testGlobs);
    }
    const jsdocOff = config.find(
      (c) => c.rules?.["iv/require-exported-jsdoc"] === "off" && c.files,
    );
    assert.deepEqual(jsdocOff.files, ["**/*.d.ts"]);
  });

  it("scopes the jsx-a11y promotions to JSX/TSX", () => {
    const a11y = ivConfig({ jsxA11y: "preset" }).filter((c) =>
      Object.keys(c.rules ?? {}).some((r) => r.startsWith("jsx-a11y/")),
    );
    assert.equal(a11y.length, 1);
    assert.deepEqual(a11y[0].files, ["**/*.{jsx,tsx}"]);
    assert.equal(a11y[0].plugins, undefined, '"preset" leaves registration to the other preset');
    assert.ok(Object.values(a11y[0].rules).every((s) => s === "error"));
  });

  it("registers a passed jsx-a11y plugin, and omits the rules for jsxA11y: false", () => {
    const plugin = { rules: {} };
    const withPlugin = ivConfig({ jsxA11y: plugin }).find((c) => c.plugins?.["jsx-a11y"]);
    assert.equal(withPlugin.plugins["jsx-a11y"], plugin);
    const none = ivConfig({ jsxA11y: false }).filter((c) =>
      Object.keys(c.rules ?? {}).some((r) => r.startsWith("jsx-a11y/")),
    );
    assert.equal(none.length, 0);
  });

  it("applies the documented complexity defaults, and merges an override", () => {
    const rulesFor = (config) => Object.assign({}, ...config.map((c) => c.rules ?? {}));
    const d = rulesFor(ivConfig());
    assert.deepEqual(d["sonarjs/cognitive-complexity"], "off"); // last write is the tests scope
    assert.deepEqual(d.complexity, ["error", { max: 15 }]);
    assert.deepEqual(d["max-depth"], ["error", { max: 3 }]);
    assert.deepEqual(d["max-params"], ["error", { max: 4 }]);
    assert.deepEqual(d["max-nested-callbacks"], "off");
    const srcCaps = ivConfig().find((c) => c.rules?.["max-lines"]?.[0] === "error").rules;
    assert.deepEqual(srcCaps["max-lines"][1].max, 500);
    assert.deepEqual(srcCaps["max-lines-per-function"][1].max, 75);
    assert.deepEqual(srcCaps["max-nested-callbacks"], ["error", { max: 3 }]);

    const custom = ivConfig({ complexity: { maxParams: 2, cognitive: 9 } });
    const caps = custom.find((c) => c.rules?.["max-lines"]?.[0] === "error").rules;
    assert.deepEqual(caps["max-params"], ["error", { max: 2 }]);
    assert.deepEqual(caps["max-depth"], ["error", { max: 3 }], "unset keys keep defaults");
    const cognitive = custom.find((c) => c.rules?.["sonarjs/cognitive-complexity"]?.[0] === "error");
    assert.deepEqual(cognitive.rules["sonarjs/cognitive-complexity"], ["error", 9]);
  });

  it("accepts a glob option as a string or an array", () => {
    const one = ivConfig({ e2e: "tests/**/*.spec.ts" });
    assert.deepEqual(scopeOf(one, "iv/no-nav-only-e2e").files, ["tests/**/*.spec.ts"]);
    const many = ivConfig({ e2e: ["a/*.spec.ts", "b/*.spec.ts"] });
    assert.deepEqual(scopeOf(many, "iv/no-nav-only-e2e").files, ["a/*.spec.ts", "b/*.spec.ts"]);
  });
});

describe("ivConfig({ ruleOptions })", () => {
  it("an object becomes the rule's options", () => {
    const opts = { modules: ["@/server/session"] };
    const config = ivConfig({ ruleOptions: { "no-session-mock-in-actions": opts } });
    assert.deepEqual(settingsOf(config, "iv/no-session-mock-in-actions"), [["error", opts]]);
  });

  it("false turns the rule off everywhere it is set", () => {
    const config = ivConfig({ ruleOptions: { "no-uncast-bigint-sql": false } });
    const settings = settingsOf(config, "iv/no-uncast-bigint-sql");
    assert.ok(settings.length > 0);
    assert.ok(settings.every((s) => s === "off"));
  });

  it("leaves the other rules at the default", () => {
    const config = ivConfig({ ruleOptions: { "no-uncast-bigint-sql": false } });
    assert.deepEqual(settingsOf(config, "iv/no-raw-token-nanoid"), ["error"]);
  });

  it("an unknown rule name throws and names it", () => {
    assert.throws(
      () => ivConfig({ ruleOptions: { "no-such-rule": false, "iv/require-th-scope": {} } }),
      /ivConfig: unknown rule\(s\) in ruleOptions: no-such-rule, iv\/require-th-scope/,
    );
  });
});

// --- linting fixtures through the ESLint class ---------------------------

const FIXTURES = {
  "src/lib/util.ts": [
    "export function undocumented() { return 1; }",
    "export const token = Math.random().toString(36);",
    "/** Doc. */",
    "export const late = (expiresAt) => expiresAt > nowIso;",
  ].join("\n"),
  "src/types.d.ts": "export function declared() {}\n",
  "src/__tests__/unit.test.ts": [
    "export function helper() { return 1; }",
    'it("weak", () => { expect(a).toBeDefined(); });',
    'it("empty", () => { run(); });',
    'it("mock", () => { expect(fooMock).toHaveBeenCalled(); });',
    'it("snap", () => { expect(a).toMatchSnapshot(); });',
    'it.skip("skipped", () => { expect(1).toBe(1); });',
    'it.only("focused", () => { expect(1).toBe(1); });',
    'vi.mock("@/lib/session");',
  ].join("\n"),
  "src/__tests__/actions/save.test.ts": [
    'vi.mock("@/lib/session");',
    'it("saves", () => { expect(save()).toBe(1); });',
  ].join("\n"),
  "src/components/widget.test.ts": [
    "export function helper() {}",
    'it("weak", () => { expect(a).toBeDefined(); });',
    'it.skip("s", () => { expect(1).toBe(1); });',
  ].join("\n"),
  "e2e/home.spec.ts": [
    'test("home", async ({ page }) => { await expect(page.locator("h1")).toBeVisible(); });',
    'test.skip("later", async () => {});',
  ].join("\n"),
  "e2e/helpers.ts": "export function h() { return 1; }\n",
  "src/components/Icon.tsx": [
    "export const Icon = () => <svg />;",
    "/** Table. */",
    'export const T = () => <table><tbody><tr><th>A</th></tr></tbody></table>;',
  ].join("\n"),
  "src/components/Plain.jsx": [
    "/** Doc. */",
    "export const Plain = () => <input />;",
    "export function bare() { return 1; }",
  ].join("\n"),
  "src/__tests__/render.test.tsx": 'it("renders", () => { expect(render(<svg />)).toBe(1); });\n',
  "lib/outside.js": "export function out() {}\n",
  "app/feature.ts": "export function appFn() { return 1; }\n",
};

let dir;

before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "iv-eslint-config-"));
  for (const [rel, text] of Object.entries(FIXTURES)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
});

after(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/**
 * A stand-in for eslint-plugin-jsx-a11y (not installed here): ivConfig()
 * promotes its rules but expects the consumer's preset to register it.
 */
const A11Y_RULE_NAMES = Object.keys(ivConfig()[0].rules).map((r) => r.replace("jsx-a11y/", ""));
const jsxA11yStub = {
  rules: Object.fromEntries(
    A11Y_RULE_NAMES.map((r) => [r, { meta: { schema: [] }, create: () => ({}) }]),
  ),
};

/** Lint `files` with ivConfig(options) plus the jsx-a11y stub and JSX parsing. */
async function lint(files, options) {
  const eslint = new ESLint({
    cwd: dir,
    overrideConfigFile: true,
    overrideConfig: [
      { plugins: { "jsx-a11y": jsxA11yStub } },
      ...ivConfig(options),
      {
        files: ["**/*.{jsx,tsx}"],
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      },
    ],
  });
  const results = await eslint.lintFiles(files);
  const byFile = {};
  for (const r of results) {
    const rel = path.relative(dir, r.filePath).split(path.sep).join("/");
    const fatal = r.messages.filter((m) => m.fatal);
    assert.deepEqual(fatal, [], `${rel} failed to parse`);
    byFile[rel] = {
      iv: [...new Set(r.messages.map((m) => m.ruleId).filter((id) => id?.startsWith("iv/")))].sort(),
      all: r.messages.map((m) => m.ruleId),
    };
  }
  return byFile;
}

describe("ivConfig() linting fixture files", () => {
  let res;
  before(async () => {
    res = await lint(Object.keys(FIXTURES).filter((f) => !f.startsWith("app/")));
  });

  it("source rules fire on non-test source", () => {
    assert.deepEqual(res["src/lib/util.ts"].iv, [
      "iv/no-iso-text-compare",
      "iv/no-raw-token-nanoid",
      "iv/require-exported-jsdoc",
    ]);
  });

  it("require-exported-jsdoc is off in declaration files", () => {
    assert.deepEqual(res["src/types.d.ts"].iv, []);
  });

  it("unit-test rules fire in unit tests; source rules do not", () => {
    assert.deepEqual(res["src/__tests__/unit.test.ts"].iv, [
      "iv/no-mock-only-assertions",
      "iv/no-snapshot-without-inline",
      "iv/no-tautological-assertions",
      "iv/no-unconditional-skip",
      "iv/require-assertion-count",
    ]);
  });

  it("no-only-tests fires in test files", () => {
    assert.ok(res["src/__tests__/unit.test.ts"].all.includes("no-only-tests/no-only-tests"));
  });

  it("no-session-mock-in-actions fires only in action tests", () => {
    assert.deepEqual(res["src/__tests__/actions/save.test.ts"].iv, [
      "iv/no-session-mock-in-actions",
    ]);
  });

  it("a *.test.ts outside unitTests gets only no-unconditional-skip", () => {
    assert.deepEqual(res["src/components/widget.test.ts"].iv, ["iv/no-unconditional-skip"]);
  });

  it("e2e specs get no-nav-only-e2e and no-unconditional-skip", () => {
    assert.deepEqual(res["e2e/home.spec.ts"].iv, [
      "iv/no-nav-only-e2e",
      "iv/no-unconditional-skip",
    ]);
  });

  it("non-spec e2e files and files outside src get no IV rule", () => {
    assert.deepEqual(res["e2e/helpers.ts"].iv, []);
    assert.deepEqual(res["lib/outside.js"].iv, []);
  });

  it("JSX rules and source rules fire on .tsx and .jsx source", () => {
    assert.deepEqual(res["src/components/Icon.tsx"].iv, [
      "iv/require-exported-jsdoc",
      "iv/require-svg-a11y",
      "iv/require-th-scope",
    ]);
    assert.deepEqual(res["src/components/Plain.jsx"].iv, [
      "iv/require-exported-jsdoc",
      "iv/require-input-autocomplete",
    ]);
  });

  it("JSX rules do not fire in test files", () => {
    assert.deepEqual(res["src/__tests__/render.test.tsx"].iv, []);
  });
});

describe("ivConfig() options, applied through ESLint", () => {
  it("ruleOptions false silences a rule", async () => {
    const res = await lint(["src/lib/util.ts"], {
      ruleOptions: { "require-exported-jsdoc": false },
    });
    assert.deepEqual(res["src/lib/util.ts"].iv, ["iv/no-iso-text-compare", "iv/no-raw-token-nanoid"]);
  });

  it("ruleOptions objects reach the rule", async () => {
    const res = await lint(["src/__tests__/actions/save.test.ts", "src/lib/util.ts"], {
      ruleOptions: {
        "no-session-mock-in-actions": { modules: ["@/server/session"] },
        "no-raw-token-nanoid": { allowedFiles: ["src/lib/util.ts"] },
      },
    });
    assert.deepEqual(res["src/__tests__/actions/save.test.ts"].iv, []);
    assert.deepEqual(res["src/lib/util.ts"].iv, [
      "iv/no-iso-text-compare",
      "iv/require-exported-jsdoc",
    ]);
  });

  it("a custom src glob moves the source rules", async () => {
    const res = await lint(["app/feature.ts"], { src: "app/**/*.ts" });
    assert.deepEqual(res["app/feature.ts"].iv, ["iv/require-exported-jsdoc"]);
  });

  it("jsdocIgnores replaces the default declaration-file exemption", async () => {
    const res = await lint(["src/lib/util.ts", "src/types.d.ts"], { jsdocIgnores: "src/lib/**" });
    assert.ok(!res["src/lib/util.ts"].iv.includes("iv/require-exported-jsdoc"));
    assert.deepEqual(res["src/types.d.ts"].iv, ["iv/require-exported-jsdoc"]);
  });

  it("a custom tests glob takes files out of the source rules", async () => {
    const res = await lint(["src/lib/util.ts"], { tests: ["src/lib/**"] });
    assert.deepEqual(res["src/lib/util.ts"].iv, []);
  });
});

test(
  "ivConfig() alone can lint a .jsx file (no other preset registering jsx-a11y)",
  async () => {
    const eslint = new ESLint({
      cwd: dir,
      overrideConfigFile: true,
      overrideConfig: [
        ...ivConfig(),
        { files: ["**/*.jsx"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
      ],
    });
    const [result] = await eslint.lintFiles(["src/components/Plain.jsx"]);
    assert.ok(result.messages.some((m) => m.ruleId === "iv/require-input-autocomplete"));
  },
);
