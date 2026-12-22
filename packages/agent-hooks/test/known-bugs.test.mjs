// Contract violations found while writing the suite, now fixed. Each test
// pins its fix so the bug cannot return.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanup, decisionOf, git, makeRepo, runHook, tempDir } from "./helpers.mjs";

let base;
let repo;

before(() => {
  base = tempDir();
  repo = makeRepo(base);
  git(repo.primary, "branch", "topic");
});
after(() => cleanup(base));

function approve(command) {
  return decisionOf(runHook("auto-approve", { hook_event_name: "PreToolUse", cwd: repo.primary, tool_name: "Bash", tool_input: { command } }));
}

function branchSwitch(command) {
  return runHook("block-branch-switch", { hook_event_name: "PreToolUse", tool_name: "Bash", cwd: repo.primary, tool_input: { command } });
}

describe("auto-approve: bundled short flags slip past the push/branch checks", () => {
  it(
    "does not auto-allow a force push spelled `git push -fu`",
    () => {
      assert.notEqual(approve("git push -fu origin feature"), "allow");
      assert.notEqual(approve("git push -uf origin feature"), "allow");
      assert.equal(approve("git push -u origin feature"), "allow", "the unforced push stays routine");
    },
  );

  it(
    "does not auto-allow deleting a remote branch with an empty-source refspec",
    () => {
      assert.notEqual(approve("git push origin :feature"), "allow");
      assert.equal(approve("git push origin feature:feature"), "allow", "a full refspec stays routine");
    },
  );

  it(
    "does not auto-allow a branch delete spelled `git branch -Df`",
    () => {
      assert.notEqual(approve("git branch -Df topic"), "allow");
      assert.equal(approve("git branch --list"), "allow", "listing branches stays routine");
    },
  );
});

describe("block-branch-switch: switches it misses in the primary checkout", () => {
  it(
    "blocks `git checkout -` (the previous branch, @{-1})",
    () => {
      const r = branchSwitch("git checkout -");
      assert.equal(r.code, 2);
      assert.match(r.stderr, /previous branch/);
    },
  );

  it(
    "blocks `git checkout <branch> --` with no paths",
    () => {
      const r = branchSwitch("git checkout topic --");
      assert.equal(r.code, 2);
      assert.match(r.stderr, /"topic" is a branch or commit/);
    },
  );
});
