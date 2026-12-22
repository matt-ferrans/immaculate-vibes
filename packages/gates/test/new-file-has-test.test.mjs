import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { runNewFileHasTest, runtimeSpecifiers } from "../lib/new-file-has-test.mjs";
import { cleanup, commitAll, git, makeRepo, write } from "./helpers.mjs";

after(cleanup);

const env = { BASE_REF: "base" };

function repo() {
  const root = makeRepo();
  write(root, "src/lib/existing.ts", "export const e = 1;\n");
  commitAll(root, "base");
  git(root, ["branch", "base"]);
  return root;
}

describe("new-file-has-test: runtimeSpecifiers", () => {
  it("collects runtime edges and drops type-only imports and commented ones", () => {
    const src = [
      'import a from "./a";',
      'import type { T } from "./types";',
      'export type { U } from "./types2";',
      'import { type V, w } from "./mixed";',
      'export * from "./reexport";',
      'import "./side-effect";',
      'const d = await import("./dynamic");',
      'const r = require("./required");',
      '// import x from "./commented";',
      '/* import y from "./blocked"; */',
      'const url = "https://example.com/x";',
    ].join("\n");
    assert.deepEqual(runtimeSpecifiers(src).sort(), [
      "./a",
      "./dynamic",
      "./mixed",
      "./reexport",
      "./required",
      "./side-effect",
    ]);
  });
});

describe("new-file-has-test gate", () => {
  it("passes when a test reaches the new file directly, by alias, or transitively via .js → .ts", () => {
    const root = repo();
    write(root, "src/lib/direct.ts", "export const d = 1;\n");
    write(root, "src/lib/aliased/index.ts", "export const a = 1;\n");
    write(root, "src/lib/hub.ts", 'export * from "./leaf.js";\n');
    write(root, "src/lib/leaf.ts", "export const l = 1;\n");
    write(
      root,
      "test/all.test.ts",
      'import { d } from "../src/lib/direct";\nimport { a } from "@/lib/aliased";\nimport "../src/lib/hub";\n',
    );
    const r = runNewFileHasTest({ root, env });
    assert.equal(r.ok, true);
    assert.deepEqual(r.added, ["src/lib/aliased/index.ts", "src/lib/direct.ts", "src/lib/hub.ts", "src/lib/leaf.ts"]);
    assert.deepEqual(r.untested, []);
    assert.equal(r.tests, 1);
    assert.equal(r.base, "base");
  });

  it("fails a new file that only a type-only import or an e2e spec reaches", () => {
    const root = repo();
    write(root, "src/lib/typed.ts", "export type T = 1;\n");
    write(root, "src/lib/e2e-only.ts", "export const x = 1;\n");
    write(root, "src/lib/orphan.ts", "export const o = 1;\n");
    write(root, "test/t.test.ts", 'import type { T } from "../src/lib/typed";\n');
    write(root, "e2e/flow.spec.ts", 'import { x } from "../src/lib/e2e-only";\n');
    const r = runNewFileHasTest({ root, env });
    assert.equal(r.ok, false);
    assert.deepEqual(r.untested, ["src/lib/e2e-only.ts", "src/lib/orphan.ts", "src/lib/typed.ts"]);
  });

  it("ignores files outside the source globs, existing files and declaration files", () => {
    const root = repo();
    write(root, "scripts/tool.ts", "export {};\n");
    write(root, "src/lib/types.d.ts", "declare const x: 1;\n");
    write(root, "src/lib/existing.ts", "export const e = 2;\n");
    const r = runNewFileHasTest({ root, env });
    assert.equal(r.ok, true);
    assert.deepEqual(r.added, []);
  });

  it("passes an allowlisted file and lists it; rejects an allowlist entry with no reason", () => {
    const root = repo();
    write(root, "src/lib/generated.ts", "export {};\n");
    const r = runNewFileHasTest({
      root,
      env,
      config: { allowlist: [{ file: "src/lib/generated.ts", reason: "generated code" }] },
    });
    assert.equal(r.ok, true);
    assert.deepEqual(r.allowlisted, ["src/lib/generated.ts"]);
    const bad = runNewFileHasTest({ root, env, config: { allowlist: [{ file: "src/lib/generated.ts" }] } });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /need \{ file, reason \}/);
  });

  it("counts a committed add on the branch, not just untracked files", () => {
    const root = repo();
    write(root, "src/app/actions/save.ts", "export async function save() {}\n");
    commitAll(root, "add action");
    const r = runNewFileHasTest({ root, env });
    assert.equal(r.ok, false);
    assert.deepEqual(r.untested, ["src/app/actions/save.ts"]);
  });

  it("skips when the base ref is not a commit", () => {
    const root = repo();
    write(root, "src/lib/x.ts", "export {};\n");
    const r = runNewFileHasTest({ root, env: { BASE_REF: "origin/none" } });
    assert.equal(r.ok, true);
    assert.equal(r.skipped, true);
    assert.match(r.reason, /origin\/none/);
  });
});
