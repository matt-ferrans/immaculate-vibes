// block-branch-switch: branch switches are refused in the primary checkout,
// allowed in a linked worktree, and file checkouts are never blocked.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanup, git, makeRepo, runHook, tempDir } from "./helpers.mjs";

let base;
let repo;

before(() => {
  base = tempDir();
  repo = makeRepo(base);
  // A local branch the primary could switch to (the worktree holds `feature`).
  git(repo.primary, "branch", "topic");
});
after(() => cleanup(base));

function check(command, cwd, env) {
  return runHook("block-branch-switch", { hook_event_name: "PreToolUse", tool_name: "Bash", cwd, tool_input: { command } }, { env });
}

function assertBlocked(r, label) {
  assert.equal(r.code, 2, `${label}: expected a block (stderr: ${r.stderr})`);
  assert.match(r.stderr, /BLOCKED/);
  assert.match(r.stderr, /PRIMARY checkout/);
  assert.match(r.stderr, /worktree/);
}

describe("block-branch-switch", () => {
  it("blocks branch switches in the primary checkout", () => {
    for (const cmd of ["git switch topic", "git checkout topic", "git checkout -b new-thing", "git checkout --detach HEAD", "git switch -c other"]) {
      assertBlocked(check(cmd, repo.primary), cmd);
    }
  });

  it("names the command and the reason", () => {
    const r = check("git checkout topic", repo.primary);
    assert.match(r.stderr, /`git checkout topic`/);
    assert.match(r.stderr, /"topic" is a branch or commit/);
  });

  it("blocks a switch inside a compound command", () => {
    assertBlocked(check("git fetch && git switch topic", repo.primary), "compound");
  });

  it("follows git -C into the primary checkout from a worktree", () => {
    assertBlocked(check(`git -C ${repo.primary} switch topic`, repo.wt), "-C primary");
  });

  it("follows cd into a worktree from the primary checkout", () => {
    const r = check(`cd ${repo.wt} && git checkout -b wt-topic`, repo.primary);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stderr, "");
  });

  it("allows switches in a linked worktree", () => {
    for (const cmd of ["git switch main", "git checkout -b another", "git checkout topic"]) {
      const r = check(cmd, repo.wt);
      assert.equal(r.code, 0, `${cmd}: ${r.stderr}`);
    }
  });

  it("allows file checkouts in the primary checkout", () => {
    for (const cmd of ["git checkout -- README.md", "git checkout README.md", "git checkout HEAD -- README.md", "git checkout main README.md"]) {
      const r = check(cmd, repo.primary);
      assert.equal(r.code, 0, `${cmd}: ${r.stderr}`);
      assert.equal(r.stdout, "");
    }
  });

  it("ignores commands that only mention a switch", () => {
    assert.equal(check('echo "git switch topic"', repo.primary).code, 0);
    assert.equal(check("git switch --help", repo.primary).code, 0);
  });

  it("honors IV_ALLOW_BRANCH_SWITCH=1", () => {
    assert.equal(check("git switch topic", repo.primary, { IV_ALLOW_BRANCH_SWITCH: "1" }).code, 0);
  });

  it("fails open outside a repository and on a garbage payload", () => {
    const outside = check("git switch topic", base);
    assert.equal(outside.code, 0);
    assert.equal(outside.stdout, "");
    assert.equal(runHook("block-branch-switch", "{ checkout").code, 0);
  });
});
