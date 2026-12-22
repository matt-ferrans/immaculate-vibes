import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { measureDensity, runAssertionDensity } from "../lib/assertion-density.mjs";
import { cleanup, git, makeRepo, write } from "./helpers.mjs";

after(cleanup);

const block = (body) => `it("case", () => {\n${body}\n});\n`;
const shallow = Array.from({ length: 4 }, () => block("  expect(f()).toBe(1);")).join("");
const deep = Array.from({ length: 4 }, () => block("  expect(f()).toBe(1);\n  expect(g()).toBe(2);")).join("");

describe("assertion-density: measureDensity", () => {
  it("counts test blocks and assertions, doubling exact matches", () => {
    const text = [
      'it("a", () => { expect(x).toEqual({ a: 1 }); });',
      'test.only("b", () => { assert.deepStrictEqual(y, [1]); assert.ok(z); });',
      'it.each([1, 2])("c %d", (n) => { expect(n).not.toEqual(0); });',
      'test("d", (t) => { t.assert.equal(1, 1); });',
    ].join("\n");
    assert.deepEqual(measureDensity(text), { tests: 3, assertions: 5, exact: 2, density: 7 / 3 });
  });

  it("returns Infinity density for a file with no tests", () => {
    assert.deepEqual(measureDensity("const x = 1;"), { tests: 0, assertions: 0, exact: 0, density: Infinity });
  });
});

describe("assertion-density gate", () => {
  it("passes deep suites and small files, and fails a wide, shallow suite", () => {
    const root = makeRepo();
    write(root, "src/deep.test.ts", deep);
    write(root, "src/small.test.ts", block("  expect(1).toBe(1);"));
    write(root, "src/__tests__/shallow.ts", shallow);
    write(root, "src/not-a-test.ts", shallow);
    git(root, ["add", "-A"]);
    const r = runAssertionDensity({ root });
    assert.equal(r.ok, false);
    assert.equal(r.scanned, 3);
    assert.deepEqual(r.findings, [
      { file: "src/__tests__/shallow.ts", tests: 4, assertions: 4, exact: 0, density: 1 },
    ]);
  });

  it("honors excludeGlobs and minTests from config", () => {
    const root = makeRepo();
    write(root, "fixtures/shallow.test.js", shallow);
    write(root, "other/shallow.test.js", shallow);
    git(root, ["add", "-A"]);
    const excluded = runAssertionDensity({ root, config: { excludeGlobs: ["fixtures/**"], minTests: 5 } });
    assert.equal(excluded.ok, true);
    assert.equal(excluded.scanned, 1);
    assert.deepEqual(excluded.findings, []);
    const strict = runAssertionDensity({ root, config: { excludeGlobs: ["fixtures/**"] } });
    assert.deepEqual(strict.findings.map((f) => f.file), ["other/shallow.test.js"]);
  });
});
