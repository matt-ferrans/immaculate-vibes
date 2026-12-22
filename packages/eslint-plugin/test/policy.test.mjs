// Plugin-level policy: every rule index.mjs exports is documented, well-formed,
// validates its options, and still reports on a known-bad sample. A rule that
// silently stops reporting (or a new rule with no sample here) fails this file.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Linter } from "eslint";
import plugin from "../index.mjs";
import { reportIds, tsTypeArgParser } from "./_helpers.mjs";

const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const README = readFileSync(path.join(PKG, "README.md"), "utf8");

/** One known-bad sample per rule. */
const BAD_SAMPLES = {
  "no-session-mock-in-actions": { code: 'vi.mock("@/lib/session");' },
  "no-mock-only-assertions": { code: 'it("x", () => { expect(fooMock).toHaveBeenCalled(); });' },
  "no-nav-only-e2e": {
    code: 'test("x", async ({ page }) => { await expect(page.locator("h1")).toBeVisible(); });',
  },
  "require-assertion-count": { code: 'it("x", () => { run(); });' },
  "no-tautological-assertions": { code: 'it("x", () => { expect(x).toBeDefined(); });' },
  "no-snapshot-without-inline": { code: "expect(x).toMatchSnapshot();" },
  "no-unconditional-skip": { code: 'it.skip("x", () => {});' },
  "require-exported-jsdoc": { code: "export function foo() {}" },
  "no-raw-token-nanoid": { code: 'import { nanoid } from "nanoid";\nconst token = nanoid();' },
  "no-iso-text-compare": { code: "if (expiresAt > nowIso) {}" },
  "no-uncast-bigint-sql": { code: "sql<number>`count(*)`;", parser: tsTypeArgParser },
  "require-svg-a11y": { code: "const el = <svg />;" },
  "require-th-scope": { code: "const el = <th>A</th>;" },
  "require-input-autocomplete": { code: "const el = <input />;" },
  "no-conditional-live-region": { code: 'const el = <div>{x && <p role="status" />}</div>;' },
  "no-literal-smooth-scroll": { code: 'el.scrollIntoView({ behavior: "smooth" });' },
  "no-unpinned-date-format": { code: "d.toLocaleDateString();" },
  "rethrow-navigation-in-client-catch": {
    code: '"use client";\nasync function f() { try { await a(); } catch (e) { log(e); } }',
  },
};

const ruleNames = Object.keys(plugin.rules);

describe("@iv/eslint-plugin index", () => {
  it('is named "iv" and exports the 18 documented rules', () => {
    assert.equal(plugin.meta.name, "iv");
    assert.equal(ruleNames.length, 18);
  });

  it("exports every rule file under rules/ (helpers start with _)", () => {
    const files = readdirSync(path.join(PKG, "rules"))
      .filter((f) => f.endsWith(".mjs") && !f.startsWith("_"))
      .map((f) => f.replace(/\.mjs$/, ""))
      .sort();
    assert.deepEqual([...ruleNames].sort(), files);
  });

  it("has a bad sample here for every exported rule, and no stale sample", () => {
    assert.deepEqual(Object.keys(BAD_SAMPLES).sort(), [...ruleNames].sort());
  });

  it("documents every rule in the README table", () => {
    const documented = [...README.matchAll(/`iv\/([a-z0-9-]+)`/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(documented)].sort(), [...ruleNames].sort());
  });
});

describe("every rule", () => {
  for (const name of ruleNames) {
    const rule = plugin.rules[name];

    describe(name, () => {
      it("has meta: type, description, messages, and a schema array", () => {
        assert.ok(["problem", "suggestion", "layout"].includes(rule.meta.type));
        assert.equal(typeof rule.meta.docs.description, "string");
        assert.ok(rule.meta.docs.description.length > 0);
        assert.ok(Object.keys(rule.meta.messages).length > 0);
        assert.ok(Array.isArray(rule.meta.schema));
        assert.equal(typeof rule.create, "function");
      });

      it("reports at least once on its known-bad sample", () => {
        const { code, parser } = BAD_SAMPLES[name];
        const ids = reportIds(name, code, { parser });
        assert.ok(ids.length >= 1, `${name} reported nothing on: ${code}`);
        for (const id of ids) {
          assert.ok(id in rule.meta.messages, `${name} reported non-messageId output: ${id}`);
        }
      });

      it("rejects an unknown option property", () => {
        const linter = new Linter();
        assert.throws(
          () =>
            linter.verify("x;", [
              { plugins: { iv: plugin }, rules: { [`iv/${name}`]: ["error", { notAnOption: 1 }] } },
            ]),
          new RegExp(`Key "iv/${name}"`),
        );
      });
    });
  }
});

describe("option schemas", () => {
  /** Whether configuring `name` with `options` throws a config error. */
  const rejects = (name, options) => {
    try {
      new Linter().verify("x;", [
        { plugins: { iv: plugin }, rules: { [`iv/${name}`]: ["error", options] } },
      ]);
      return false;
    } catch {
      return true;
    }
  };

  it("no-session-mock-in-actions requires a non-empty modules list of strings", () => {
    assert.equal(rejects("no-session-mock-in-actions", { modules: [] }), true);
    assert.equal(rejects("no-session-mock-in-actions", { modules: [1] }), true);
    assert.equal(rejects("no-session-mock-in-actions", { modules: ["@/s"] }), false);
  });

  it("no-unconditional-skip takes a boolean allowTodo", () => {
    assert.equal(rejects("no-unconditional-skip", { allowTodo: "yes" }), true);
    assert.equal(rejects("no-unconditional-skip", { allowTodo: true }), false);
  });

  it("rethrow-navigation-in-client-catch refuses an empty excuseComment", () => {
    assert.equal(rejects("rethrow-navigation-in-client-catch", { excuseComment: "" }), true);
    assert.equal(rejects("rethrow-navigation-in-client-catch", { excuseComment: "ok" }), false);
  });

  it("no-raw-token-nanoid takes string options and a glob list", () => {
    assert.equal(rejects("no-raw-token-nanoid", { allowedFiles: "src/x.ts" }), true);
    assert.equal(rejects("no-raw-token-nanoid", { tokenNamePattern: 1 }), true);
    assert.equal(
      rejects("no-raw-token-nanoid", {
        allowedFiles: ["src/x.ts"],
        tokenNamePattern: "secret",
        tokenFunction: "mint",
        tokenModule: "src/x.ts",
      }),
      false,
    );
  });
});
