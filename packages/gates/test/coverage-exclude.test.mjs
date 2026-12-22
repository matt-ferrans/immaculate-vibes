import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { runCoverageExclude } from "../lib/coverage-exclude.mjs";
import { cleanup, commitAll, git, makeRepo, write } from "./helpers.mjs";

before(() => {
  delete process.env.BASE_REF;
});
after(cleanup);

const cfg = (entries) =>
  `export default {\n  test: {\n    coverage: {\n      exclude: [\n${entries.map((e) => `        ${e},`).join("\n")}\n      ],\n    },\n  },\n};\n`;

function repoWithBase(baseEntries, prefix = "") {
  const root = makeRepo();
  write(root, `${prefix}vitest.config.ts`, cfg(baseEntries));
  commitAll(root, "base");
  git(root, ["branch", "base"]);
  return root;
}

describe("coverage-exclude", () => {
  it("passes when the exclude list did not grow", () => {
    const root = repoWithBase(['"dist/**"']);
    const r = runCoverageExclude({ root, config: { baseRef: "base" } });
    assert.deepEqual(r, { ok: true, added: [], addedWithoutTodo: [] });
  });

  it("passes an added entry that carries an inline TODO comment", () => {
    const root = repoWithBase(['"dist/**"']);
    write(root, "vitest.config.ts", cfg(['"dist/**"', '"src/legacy.ts" // TODO(REF-1): untestable shim']));
    const r = runCoverageExclude({ root, config: { baseRef: "base" } });
    assert.deepEqual(r, { ok: true, added: ["src/legacy.ts"], addedWithoutTodo: [] });
  });

  it("fails an added entry without a TODO comment", () => {
    const root = repoWithBase(['"dist/**"']);
    write(root, "vitest.config.ts", cfg(['"dist/**"', "'src/hard.ts'", '"src/also.ts" // reason only']));
    const r = runCoverageExclude({ root, config: { baseRef: "base" } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.addedWithoutTodo, ["src/hard.ts", "src/also.ts"]);
  });

  it("skips when the config file does not exist", () => {
    const root = repoWithBase(['"dist/**"']);
    const r = runCoverageExclude({ root, config: { baseRef: "base", configPath: "nope.config.ts" } });
    assert.equal(r.ok, true);
    assert.equal(r.skipped, true);
    assert.match(r.reason, /nope\.config\.ts not found/);
  });

  it("skips when the base ref is not reachable", () => {
    const root = repoWithBase(['"dist/**"']);
    const r = runCoverageExclude({ root, config: { baseRef: "origin/does-not-exist" } });
    assert.equal(r.ok, true);
    assert.equal(r.skipped, true);
    assert.match(r.reason, /origin\/does-not-exist/);
  });

  it(
    "checks a project that lives in a subdirectory of the repository",
    () => {
      const repo = repoWithBase(['"dist/**"'], "pkg/");
      const root = `${repo}/pkg`;
      write(repo, "pkg/vitest.config.ts", cfg(['"dist/**"', '"src/hard.ts"']));
      const r = runCoverageExclude({ root, config: { baseRef: "base" } });
      assert.equal(r.skipped, undefined);
      assert.equal(r.ok, false);
      assert.deepEqual(r.addedWithoutTodo, ["src/hard.ts"]);
    },
  );
});
