// RuleTester suites for the test-quality rules of @iv/eslint-plugin.

import { jsTester } from "./_helpers.mjs";
import noSessionMockInActions from "../rules/no-session-mock-in-actions.mjs";
import noMockOnlyAssertions from "../rules/no-mock-only-assertions.mjs";
import noNavOnlyE2e from "../rules/no-nav-only-e2e.mjs";
import requireAssertionCount from "../rules/require-assertion-count.mjs";
import noTautologicalAssertions from "../rules/no-tautological-assertions.mjs";
import noSnapshotWithoutInline from "../rules/no-snapshot-without-inline.mjs";
import noUnconditionalSkip from "../rules/no-unconditional-skip.mjs";

jsTester.run("no-session-mock-in-actions", noSessionMockInActions, {
  valid: [
    'vi.mock("next/headers");',
    'vi.mock("@/lib/db");',
    'vi.mock("@/lib/session-utils");',
    'jest.mock("@/lib/session");',
    "vi.mock(sessionPath);",
    'vi.spyOn(session, "get");',
    'vi.unmock("@/lib/session");',
    // `modules` replaces the defaults.
    { code: 'vi.mock("@/lib/session");', options: [{ modules: ["@/server/session"] }] },
  ],
  invalid: [
    {
      code: 'vi.mock("@/lib/session");',
      errors: [{ messageId: "noSessionMock", data: { module: '"@/lib/session"' } }],
    },
    {
      code: 'vi.mock("@/lib/auth/session", () => ({ getSession: () => ({ id: 1 }) }));',
      errors: [{ messageId: "noSessionMock", data: { module: '"@/lib/auth/session"' } }],
    },
    {
      code: 'vi.doMock("@/lib/auth");',
      errors: [{ messageId: "noSessionMock", data: { module: '"@/lib/auth"' } }],
    },
    {
      code: 'vi.mock("@/server/session");',
      options: [{ modules: ["@/server/session", "@/server/auth"] }],
      errors: [{ messageId: "noSessionMock", data: { module: '"@/server/session"' } }],
    },
  ],
});

jsTester.run("no-mock-only-assertions", noMockOnlyAssertions, {
  valid: [
    'it("x", () => { expect(sendMock).toHaveBeenCalled(); expect(result).toBe(1); });',
    'test("adds", () => { expect(add(1, 2)).toBe(3); });',
    // Zero expects: require-assertion-count's job, not this rule's.
    'it("x", () => { run(); });',
    'it.each([[1]])("x %s", (n) => { expect(n).toBe(1); });',
    // An expect outside any block belongs to no block.
    "expect(fooMock).toHaveBeenCalled();",
    'describe("d", () => { it("a", () => { expect(x).toEqual({ a: 1 }); }); });',
  ],
  invalid: [
    {
      code: 'it("x", () => { expect(sendMock).toHaveBeenCalledWith(1); });',
      errors: [{ messageId: "mockOnly", data: { kind: "it" } }],
    },
    {
      code: 'test("x", () => { expect(vi.fn()).not.toHaveBeenCalled(); });',
      errors: [{ messageId: "mockOnly", data: { kind: "test" } }],
    },
    {
      code: 'it("x", () => { expect(vi.mocked(send)).toHaveBeenCalled(); });',
      errors: [{ messageId: "mockOnly", data: { kind: "it" } }],
    },
    {
      code: 'it("x", () => { expect(vi.spyOn(a, "b")).toHaveBeenCalledTimes(1); });',
      errors: [{ messageId: "mockOnly", data: { kind: "it" } }],
    },
    {
      code: 'it("x", () => { expect(sendMock.calls).toHaveLength(1); });',
      errors: [{ messageId: "mockOnly", data: { kind: "it" } }],
    },
    {
      code: 'it.skip("x", () => { expect(fooMock).toHaveBeenCalled(); });',
      errors: [{ messageId: "mockOnly", data: { kind: "it" } }],
    },
    {
      code: 'test.each([[1]])("x", () => { expect(fooMock).toHaveBeenCalled(); });',
      errors: [{ messageId: "mockOnly", data: { kind: "test" } }],
    },
    {
      code: [
        'describe("d", () => {',
        '  it("good", () => { expect(x).toBe(1); });',
        '  it("bad", () => { expect(fooMock).toHaveBeenCalled(); });',
        "});",
      ].join("\n"),
      errors: [{ messageId: "mockOnly", line: 3 }],
    },
  ],
});

jsTester.run("no-nav-only-e2e", noNavOnlyE2e, {
  valid: [
    [
      'test("signs in", async ({ page }) => {',
      '  await page.goto("/");',
      '  await expect(page.getByRole("heading")).toBeVisible();',
      '  await expect(page).toHaveURL("/done");',
      "});",
    ].join("\n"),
    'test("x", async ({ page }) => { await page.goto("/"); });',
    'test.describe("g", () => { test("a", async ({ page }) => { await expect(page.getByText("Saved")).toBeVisible(); }); });',
    // A hook is not a test case.
    'test.beforeEach(async ({ page }) => { await expect(page.locator("h1")).toBeVisible(); });',
    'test("x", async ({ page }) => { await expect(page.locator("h1 + p")).toHaveText("Hi"); });',
    'test("x", async ({ page }) => { await expect(page.getByRole("button")).toBeEnabled(); });',
  ],
  invalid: [
    {
      code: [
        'test("home", async ({ page }) => {',
        '  await page.goto("/");',
        '  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();',
        "});",
      ].join("\n"),
      errors: [{ messageId: "navOnly" }],
    },
    {
      code: 'it("x", async ({ page }) => { await expect(page.locator("h2")).toBeVisible(); });',
      errors: [{ messageId: "navOnly" }],
    },
    {
      code: 'test("x", async ({ page }) => { await expect(page.locator(" H3 ")).toBeVisible(); });',
      errors: [{ messageId: "navOnly" }],
    },
    {
      code: 'test.skip("x", async ({ page }) => { await expect(page.locator("h1")).toBeVisible(); });',
      errors: [{ messageId: "navOnly" }],
    },
    {
      code: 'test.describe("g", () => { test("a", async ({ page }) => { await expect(page.locator("h1")).toBeVisible(); }); });',
      errors: [{ messageId: "navOnly", column: 28 }],
    },
  ],
});

jsTester.run("require-assertion-count", requireAssertionCount, {
  valid: [
    'it("x", () => { expect(1).toBe(1); });',
    'it("x", () => { expect.soft(a).toBe(1); });',
    'it.todo("later");',
    'it("no body");',
    'it.each([1])("x %s", (n) => { expect(n).toBe(1); });',
    'test.each`\na\n${1}\n`("x", ({ a }) => { expect(a).toBe(1); });',
    'describe("d", () => { setup(); });',
  ],
  invalid: [
    {
      code: 'it("x", () => { run(); });',
      errors: [{ messageId: "noAssertions", data: { kind: "it" } }],
    },
    {
      code: 'test("x", async () => { expect.assertions(1); await run(); });',
      errors: [{ messageId: "noAssertions", data: { kind: "test" } }],
    },
    {
      code: 'it("x", () => { expect.hasAssertions(); });',
      errors: [{ messageId: "noAssertions", data: { kind: "it" } }],
    },
    {
      code: 'it.each([1])("x", () => { run(); });',
      errors: [{ messageId: "noAssertions", data: { kind: "it" } }],
    },
    {
      code: 'it("x", function () {});',
      errors: [{ messageId: "noAssertions", data: { kind: "it" } }],
    },
    {
      code: 'it.skip("x", () => {});',
      errors: [{ messageId: "noAssertions", data: { kind: "it" } }],
    },
  ],
});

jsTester.run("no-tautological-assertions", noTautologicalAssertions, {
  valid: [
    'it("x", () => { expect(x).toBe(1); });',
    'it("x", () => { expect(x).toBeDefined(); expect(x.id).toBe("a"); });',
    'it("x", () => { expect(x).toBeUndefined(); });',
    'it("x", () => { expect(x).toBeNull(); });',
    'it("x", () => { expect(fn).toThrow("boom"); });',
    'it("x", () => { expect(a.b).toBe(a.c); });',
    // Negated self-comparison is not flagged as filler.
    'it("x", () => { expect(x).not.toBe(x); });',
    'it("x", () => { run(); });',
    // `weakMatchers` replaces the default list.
    {
      code: 'it("x", () => { expect(x).toBeTruthy(); });',
      options: [{ weakMatchers: ["toBeDefined"] }],
    },
  ],
  invalid: [
    {
      code: 'it("x", () => { expect(result).toBeDefined(); });',
      errors: [{ messageId: "tautological", data: { kind: "it" } }],
    },
    {
      code: 'test("x", () => { expect(a).toBeTruthy(); expect(b).toBeFalsy(); });',
      errors: [{ messageId: "tautological", data: { kind: "test" } }],
    },
    {
      code: 'it("x", () => { expect(fn).not.toThrow(); });',
      errors: [{ messageId: "tautological" }],
    },
    {
      code: 'it("x", () => { expect(fn).not.toThrowError(); });',
      errors: [{ messageId: "tautological" }],
    },
    {
      code: 'it("x", () => { expect(a.b).toBe(a.b); });',
      errors: [{ messageId: "tautological" }],
    },
    {
      code: 'it("x", () => { expect(x).toStrictEqual(x); expect(y).toMatchObject(y); expect(z).toEqual(z); });',
      errors: [{ messageId: "tautological" }],
    },
    {
      code: 'it("x", () => { expect.soft(x).toBeDefined(); });',
      errors: [{ messageId: "tautological" }],
    },
    {
      code: 'it("x", async () => { await expect(p).resolves.toBeDefined(); });',
      errors: [{ messageId: "tautological" }],
    },
    {
      code: 'it.each([1])("x", (n) => { expect(n).toBeTruthy(); });',
      errors: [{ messageId: "tautological", data: { kind: "it" } }],
    },
    {
      code: 'it("x", () => { expect(list).toHaveLength(2); });',
      options: [{ weakMatchers: ["toHaveLength"] }],
      errors: [{ messageId: "tautological" }],
    },
    // not.toThrow applies whatever `weakMatchers` says.
    {
      code: 'it("x", () => { expect(fn).not.toThrow(); });',
      options: [{ weakMatchers: [] }],
      errors: [{ messageId: "tautological" }],
    },
  ],
});

jsTester.run("no-snapshot-without-inline", noSnapshotWithoutInline, {
  valid: [
    "expect(x).toMatchInlineSnapshot();",
    "expect(x).toEqual({ a: 1 });",
    { code: "expect(x).toMatchSnapshot();", options: [{ matchers: ["toMatchFileSnapshot"] }] },
  ],
  invalid: [
    {
      code: "expect(x).toMatchSnapshot();",
      errors: [{ messageId: "noExternalSnapshot", data: { matcher: "toMatchSnapshot" } }],
    },
    {
      code: 'await expect(x).toMatchFileSnapshot("./out.txt");',
      errors: [{ messageId: "noExternalSnapshot", data: { matcher: "toMatchFileSnapshot" } }],
    },
    {
      code: "expect(x).not.toMatchSnapshot();",
      errors: [{ messageId: "noExternalSnapshot", data: { matcher: "toMatchSnapshot" } }],
    },
    {
      code: "expect(img).toMatchImageSnapshot();",
      options: [{ matchers: ["toMatchImageSnapshot"] }],
      errors: [{ messageId: "noExternalSnapshot", data: { matcher: "toMatchImageSnapshot" } }],
    },
  ],
});

jsTester.run("no-unconditional-skip", noUnconditionalSkip, {
  valid: [
    'it("x", fn);',
    'it.skipIf(isWindows)("x", fn);',
    'describe.skipIf(isCi)("x", fn);',
    'it.runIf(cond)("x", fn);',
    'test.skip(browserName === "webkit", "no webkit support");',
    'test.fixme("x", fn);',
    'it.only("x", fn);',
    'foo.skip("x");',
    { code: 'it.todo("x");', options: [{ allowTodo: true }] },
    // `blocks` replaces the default identifiers.
    { code: 'it.skip("x", fn);', options: [{ blocks: ["scenario"] }] },
  ],
  invalid: [
    { code: 'it.skip("x", fn);', errors: [{ messageId: "skip", data: { name: "it.skip" } }] },
    { code: "test.skip(`x`, fn);", errors: [{ messageId: "skip", data: { name: "test.skip" } }] },
    {
      code: 'describe.skip("x", fn);',
      errors: [{ messageId: "skip", data: { name: "describe.skip" } }],
    },
    { code: 'suite.skip("x", fn);', errors: [{ messageId: "skip", data: { name: "suite.skip" } }] },
    { code: "test.skip();", errors: [{ messageId: "skip", data: { name: "test.skip" } }] },
    {
      code: 'it.skip.each([1])("x", fn);',
      errors: [{ messageId: "skip", data: { name: "it.skip.each" } }],
    },
    {
      code: 'describe.concurrent.skip("x", fn);',
      errors: [{ messageId: "skip", data: { name: "describe.concurrent.skip" } }],
    },
    { code: 'xit("x", fn);', errors: [{ messageId: "skip", data: { name: "xit" } }] },
    { code: 'xtest("x", fn);', errors: [{ messageId: "skip", data: { name: "xtest" } }] },
    { code: 'xdescribe("x", fn);', errors: [{ messageId: "skip", data: { name: "xdescribe" } }] },
    { code: 'xdescribe.each([1])("x", fn);', errors: [{ messageId: "skip" }] },
    { code: 'it.todo("x");', errors: [{ messageId: "todo", data: { name: "it.todo" } }] },
    {
      code: 'test.todo("x");',
      options: [{ allowTodo: false }],
      errors: [{ messageId: "todo", data: { name: "test.todo" } }],
    },
    { code: 'describe.todo("x");', errors: [{ messageId: "todo" }] },
    {
      code: 'scenario.skip("x", fn);',
      options: [{ blocks: ["scenario"] }],
      errors: [{ messageId: "skip", data: { name: "scenario.skip" } }],
    },
  ],
});
