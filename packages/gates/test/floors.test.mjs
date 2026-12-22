import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { runCoverageFloors } from "../lib/coverage-floors.mjs";
import { runMutationFloors } from "../lib/mutation-floors.mjs";
import { cleanup, commitAll, git, makeRepo, write } from "./helpers.mjs";

after(cleanup);

const env = { BASE_REF: "base" };
const BASE = {
  default: 70,
  global: { lines: 80, branches: 70 },
  files: { "src/a.ts": 90, "src/b.ts": { lines: 95 } },
  floorNotes: { global: "An old reason that already existed." },
  _comment: "ignored",
};

function repo(file, base, extraFiles = {}) {
  const root = makeRepo();
  write(root, file, JSON.stringify(base, null, 2));
  for (const [rel, text] of Object.entries(extraFiles)) write(root, rel, text);
  commitAll(root, "base");
  git(root, ["branch", "base"]);
  return root;
}

const head = (root, file, json) => write(root, file, JSON.stringify(json, null, 2));

for (const [name, run, file] of [
  ["coverage-floors", runCoverageFloors, "coverage-thresholds.json"],
  ["mutation-floors", runMutationFloors, "mutation-thresholds.json"],
]) {
  describe(name, () => {
    it("passes when floors stay or rise, and counts head floors", () => {
      const root = repo(file, BASE);
      head(root, file, { ...BASE, default: 75, files: { ...BASE.files, "src/c.ts": 50 } });
      const r = run({ root, env });
      assert.equal(r.ok, true);
      assert.deepEqual(r.findings, []);
      assert.equal(r.floors, 6);
      assert.equal(r.base, "base");
    });

    it("fails a lowered and a removed floor without a new note", () => {
      const root = repo(file, BASE);
      head(root, file, {
        default: 60,
        global: { lines: 80 },
        files: { "src/a.ts": 90, "src/b.ts": { lines: 94 } },
        floorNotes: BASE.floorNotes,
      });
      const r = run({ root, env });
      assert.equal(r.ok, false);
      assert.deepEqual(
        r.findings.map((f) => [f.key, f.kind, f.from, f.to]),
        [
          ["default", "lowered", 70, 60],
          ["global.branches", "removed", 70, undefined],
          ["src/b.ts#lines", "lowered", 95, 94],
        ],
      );
    });

    it("passes a drop justified by a new note on the key or its group; rejects a short or old note", () => {
      const root = repo(file, BASE);
      head(root, file, {
        default: 60,
        global: { lines: 70, branches: 60 },
        files: { "src/a.ts": 80, "src/b.ts": { lines: 90 } },
        floorNotes: {
          default: "Measured again after the rewrite.",
          global: "An old reason that already existed.",
          "src/a.ts": "too short",
          "src/b.ts": "Parser rewrite left equivalent mutants.",
        },
      });
      const r = run({ root, env });
      assert.equal(r.ok, false);
      assert.deepEqual(
        r.findings.map((f) => f.key),
        ["global.lines", "global.branches", "src/a.ts"],
      );
    });

    it("carries a floor over a file rename", () => {
      const root = repo(file, { files: { "src/old.ts": 90 } }, { "src/old.ts": "export const x = 1;\n" });
      git(root, ["mv", "src/old.ts", "src/new.ts"]);
      head(root, file, { files: { "src/new.ts": 90 } });
      assert.equal(run({ root, env }).ok, true);
      head(root, file, { files: { "src/new.ts": 80 } });
      const r = run({ root, env });
      assert.equal(r.ok, false);
      assert.deepEqual(r.findings.map((f) => [f.key, f.kind, f.from, f.to]), [["src/old.ts", "lowered", 90, 80]]);
    });

    it("fails every floor when the file is deleted", () => {
      const root = repo(file, { default: 70, global: { lines: 80 } });
      rmSync(join(root, file));
      const r = run({ root, env });
      assert.equal(r.ok, false);
      assert.match(r.error, /was deleted/);
      assert.deepEqual(r.findings.map((f) => f.key), ["default", "global.lines"]);
    });

    it("errors on a malformed floors file", () => {
      const root = repo(file, BASE);
      head(root, file, { default: "seventy" });
      const r = run({ root, env });
      assert.equal(r.ok, false);
      assert.match(r.error, /default must be a number/);
    });

    it("skips when the base ref is missing or the file is new on the branch", () => {
      const root = repo("unrelated.txt", {});
      const noBase = run({ root, env: { BASE_REF: "origin/none" } });
      assert.equal(noBase.ok, true);
      assert.equal(noBase.skipped, true);
      head(root, file, BASE);
      const fresh = run({ root, env });
      assert.equal(fresh.ok, true);
      assert.equal(fresh.skipped, true);
      assert.match(fresh.reason, /is new on this branch/);
    });
  });
}
