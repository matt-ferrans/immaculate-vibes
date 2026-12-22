// ready-requires-heavy-gate: a PR may be marked ready only once
// <git-common-dir>/iv/gate-heavy/<sha> exists for its head commit.
//
// The fixture's origin is a local bare repo at .../acme/widget.git, so the
// origin slug reads `acme/widget`, and `refs/pull/7/head` is pushed there so
// `git ls-remote` resolves PR #7's head without GitHub. `gh` is absent from
// PATH (helpers.mjs), so no lookup ever reaches GitHub.

import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, git, makeRepo, runHook, tempDir } from "./helpers.mjs";

let base;
let repo;
let head;
let pr7;

before(() => {
  base = tempDir();
  repo = makeRepo(base);
  head = git(repo.primary, "rev-parse", "HEAD");
  // PR #7's head is a worktree commit that differs from the primary HEAD.
  writeFileSync(join(repo.wt, "feature.txt"), "feature\n");
  git(repo.wt, "add", "feature.txt");
  git(repo.wt, "commit", "-q", "-m", "feature");
  pr7 = git(repo.wt, "rev-parse", "HEAD");
  git(repo.wt, "push", "-q", "origin", "HEAD:refs/pull/7/head");
});
after(() => cleanup(base));
afterEach(() => rmSync(join(repo.commonDir, "iv"), { recursive: true, force: true }));

function heavyPass(sha) {
  const dir = join(repo.commonDir, "iv", "gate-heavy");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sha), "");
}

function bash(command, cwd = repo.primary) {
  return runHook("ready-requires-heavy-gate", { hook_event_name: "PreToolUse", tool_name: "Bash", cwd, tool_input: { command } });
}

function mcp(tool_input, cwd = repo.primary) {
  return runHook("ready-requires-heavy-gate", {
    hook_event_name: "PreToolUse",
    tool_name: "mcp__github__update_pull_request",
    cwd,
    tool_input,
  });
}

describe("ready-requires-heavy-gate: gh pr ready", () => {
  it("blocks `gh pr ready` without a heavy pass for local HEAD", () => {
    const r = bash("gh pr ready");
    assert.equal(r.code, 2);
    assert.match(r.stderr, /\[ready-gate\]/);
    assert.match(r.stderr, new RegExp(head.slice(0, 12)));
    assert.match(r.stderr, /npx iv-gate run heavy/);
  });

  it("allows `gh pr ready` once the heavy pass exists for local HEAD", () => {
    heavyPass(head);
    const r = bash("gh pr ready");
    assert.equal(r.code, 0, r.stderr);
  });

  it("checks the PR's own head (from origin refs/pull/<n>/head), not local HEAD", () => {
    heavyPass(head);
    let r = bash("gh pr ready 7");
    assert.equal(r.code, 2, "a pass on local HEAD does not cover PR #7");
    assert.match(r.stderr, /PR #7/);
    assert.match(r.stderr, new RegExp(pr7.slice(0, 12)));
    heavyPass(pr7);
    r = bash("gh pr ready 7");
    assert.equal(r.code, 0, r.stderr);
  });

  it("reads the pass from the common dir when run from a linked worktree", () => {
    heavyPass(pr7);
    const r = bash("gh pr ready", repo.wt);
    assert.equal(r.code, 0, r.stderr);
  });

  it("does not gate `gh pr ready --undo` or another repository's PR", () => {
    assert.equal(bash("gh pr ready 7 --undo").code, 0);
    assert.equal(bash("gh pr ready 7 -R someone/else").code, 0);
  });
});

describe("ready-requires-heavy-gate: gh api and MCP", () => {
  it("gates the REST ready_for_review endpoint", () => {
    const cmd = "gh api -X POST repos/acme/widget/pulls/7/ready_for_review";
    assert.equal(bash(cmd).code, 2);
    heavyPass(pr7);
    assert.equal(bash(cmd).code, 0);
  });

  it("gates the MCP update_pull_request flip (draft: false) and ignores draft: true", () => {
    const flip = { owner: "acme", repo: "widget", pullNumber: 7, draft: false };
    assert.equal(mcp(flip).code, 2);
    assert.equal(mcp({ ...flip, draft: true }).code, 0);
    assert.equal(mcp({ owner: "acme", repo: "widget", pullNumber: 7, title: "x" }).code, 0);
    heavyPass(pr7);
    assert.equal(mcp(flip).code, 0);
  });

  it("refuses an MCP flip whose PR number it cannot read", () => {
    const r = mcp({ owner: "acme", repo: "widget", draft: false });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /PR number/);
  });
});

describe("ready-requires-heavy-gate: fail closed", () => {
  it("refuses a compound command that mentions the flip, even with a pass", () => {
    heavyPass(head);
    heavyPass(pr7);
    for (const cmd of ["gh pr ready 7 && echo done", "git push origin feature && gh pr ready 7", "gh pr ready $(cat n.txt)"]) {
      const r = bash(cmd);
      assert.equal(r.code, 2, cmd);
      assert.match(r.stderr, /not one plain call/, cmd);
    }
  });

  it("refuses a GraphQL ready mutation", () => {
    heavyPass(head);
    heavyPass(pr7);
    const r = bash(`gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {pullRequestId: "X"}) { clientMutationId } }'`);
    assert.equal(r.code, 2);
  });

  it("refuses a flip spelled with quote splicing", () => {
    heavyPass(head);
    const r = bash("gh pr re''ady 7 ; true");
    assert.equal(r.code, 2);
  });

  it("refuses a branch-name target it cannot map to a head", () => {
    const r = bash("gh pr ready feature");
    assert.equal(r.code, 2);
    assert.match(r.stderr, /by number/);
  });

  it("refuses a payload it cannot parse", () => {
    const r = runHook("ready-requires-heavy-gate", "{ ready not json");
    assert.equal(r.code, 2);
    assert.match(r.stderr, /Could not parse/);
  });

  it("refuses when the origin remote cannot be read", () => {
    const lonely = join(base, "no-origin");
    mkdirSync(lonely);
    git(lonely, "init", "-q");
    const r = bash("gh pr ready 3", lonely);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /origin/);
  });

  it("lets unrelated Bash and other tools through", () => {
    assert.equal(bash("git status").code, 0);
    assert.equal(bash("gh api repos/acme/widget/pulls/7").code, 0);
  });
});
