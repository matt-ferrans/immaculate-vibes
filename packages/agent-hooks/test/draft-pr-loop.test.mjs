// The draft-PR loop: draft-pr-track arms a ledger, the Stop gate
// (draft-pr-ready-gate) blocks while the draft is outstanding, and
// draft-pr-mark-ready or `iv-hook record-draft-hold` clears it.
//
// `gh` is absent from PATH by default, so the ledger alone decides. One test
// puts a stub `gh` on PATH that answers `gh api repos/.../pulls/<n>` with
// canned JSON, to check the GitHub reconciliation path.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cleanup, ghStub, makeRepo, runHook, tempDir } from "./helpers.mjs";

let base;
let repo;
let session = 0;
let sid;

before(() => {
  base = tempDir();
  repo = makeRepo(base);
});
after(() => cleanup(base));
beforeEach(() => {
  sid = `sess-${++session}`;
});

const ledgerFile = (agent = "main") => join(repo.commonDir, "iv", "draft-prs", sid, `${agent}.json`);

function post(command, stdout, { agent_id, cwd = repo.primary, stderr = "" } = {}) {
  return runHook("draft-pr-track", {
    hook_event_name: "PostToolUse",
    session_id: sid,
    agent_id,
    cwd,
    tool_name: "Bash",
    tool_input: { command },
    tool_response: { stdout, stderr },
  });
}

function markReady(command, stdout, { agent_id } = {}) {
  return runHook("draft-pr-mark-ready", {
    hook_event_name: "PostToolUse",
    session_id: sid,
    agent_id,
    cwd: repo.primary,
    tool_name: "Bash",
    tool_input: { command },
    tool_response: { stdout, stderr: "" },
  });
}

function stop({ agent_id, env, stubDir, cwd = repo.primary } = {}) {
  return runHook(
    "draft-pr-ready-gate",
    { hook_event_name: agent_id ? "SubagentStop" : "Stop", session_id: sid, agent_id, cwd },
    { env, stubDir },
  );
}

function hold(args) {
  return runHook("record-draft-hold", "", { args, cwd: repo.primary });
}

const OPENED = "https://github.com/acme/widget/pull/12\n";
const READY = '✓ Pull request acme/widget#12 is marked as "ready for review"\n';

function openDraft(opts) {
  const r = post("gh pr create --draft --title t --body b", OPENED, opts);
  assert.equal(r.code, 0);
}

describe("draft-pr-track", () => {
  it("records a draft the output confirms", () => {
    openDraft();
    const ledger = JSON.parse(readFileSync(ledgerFile(), "utf8"));
    assert.equal(ledger.opened.length, 1);
    assert.equal(ledger.opened[0].number, "12");
    assert.equal(ledger.opened[0].slug, "acme/widget");
  });

  it("records nothing when the output does not confirm a PR, or the PR is not a draft", () => {
    post("gh pr create --draft --title t", "", { stderr: "GraphQL: something failed" });
    post("gh pr create --title t --body b", OPENED);
    post('echo "gh pr create --draft"', OPENED);
    assert.equal(existsSync(ledgerFile()), false);
  });

  it("records an MCP create_pull_request draft", () => {
    const r = runHook("draft-pr-track", {
      hook_event_name: "PostToolUse",
      session_id: sid,
      cwd: repo.primary,
      tool_name: "mcp__github__create_pull_request",
      tool_input: { owner: "acme", repo: "widget", draft: true, title: "t", head: "feature", base: "main" },
      tool_response: { content: [{ type: "text", text: JSON.stringify({ number: 33, html_url: "https://github.com/acme/widget/pull/33" }) }] },
    });
    assert.equal(r.code, 0);
    const ledger = JSON.parse(readFileSync(ledgerFile(), "utf8"));
    assert.equal(ledger.opened[0].number, "33");
  });

  it("writes the ledger under the common dir when run from a worktree", () => {
    openDraft({ cwd: repo.wt });
    assert.ok(existsSync(ledgerFile()));
  });
});

describe("draft-pr-ready-gate", () => {
  it("is a silent no-op with no ledger", () => {
    const r = stop();
    assert.equal(r.code, 0);
    assert.equal(r.stderr, "");
  });

  it("blocks the turn while a tracked draft is outstanding", () => {
    openDraft();
    const r = stop();
    assert.equal(r.code, 2);
    assert.match(r.stderr, /BLOCKED \(1\/5\)/);
    assert.match(r.stderr, /#12/);
    assert.match(r.stderr, /record-draft-hold/);
    assert.match(r.stderr, /npx iv-gate run heavy/);
  });

  it("clears once mark-ready sees the confirmed flip", () => {
    openDraft();
    assert.equal(stop().code, 2);
    markReady("gh pr ready 12", READY);
    const r = stop();
    assert.equal(r.code, 0, r.stderr);
  });

  it("does not clear on a flip the output does not confirm", () => {
    openDraft();
    markReady("gh pr ready 12", "");
    markReady("gh pr ready 12", "HTTP 422: Validation Failed");
    assert.equal(stop().code, 2);
  });

  it("clears on a confirmed gh api ready_for_review", () => {
    openDraft();
    markReady("gh api -X POST repos/acme/widget/pulls/12/ready_for_review", '{"number":12,"draft":false}');
    assert.equal(stop().code, 0);
  });

  it("holds a subagent only to drafts it opened itself", () => {
    openDraft({ agent_id: "sub-1" });
    assert.equal(stop().code, 0, "the main agent opened nothing");
    assert.equal(stop({ agent_id: "sub-2" }).code, 0, "another subagent opened nothing");
    assert.equal(stop({ agent_id: "sub-1" }).code, 2);
  });

  it("releases with a loud warning after IV_DRAFT_PR_MAX_BLOCKS reminders", () => {
    openDraft();
    const env = { IV_DRAFT_PR_MAX_BLOCKS: "2" };
    assert.equal(stop({ env }).code, 2);
    const second = stop({ env });
    assert.equal(second.code, 2);
    assert.match(second.stderr, /BLOCKED \(2\/2\)/);
    const third = stop({ env });
    assert.equal(third.code, 0);
    assert.match(third.stderr, /WARNING/);
    assert.match(third.stderr, /releasing the gate/);
  });

  it("re-arms the loop-safety counter when the draft is re-tracked", () => {
    openDraft();
    const env = { IV_DRAFT_PR_MAX_BLOCKS: "1" };
    assert.equal(stop({ env }).code, 2);
    assert.equal(stop({ env }).code, 0);
    openDraft();
    assert.equal(stop({ env }).code, 2);
  });

  it("honors IV_DRAFT_PR_SKIP=1", () => {
    openDraft();
    const r = stop({ env: { IV_DRAFT_PR_SKIP: "1" } });
    assert.equal(r.code, 0);
    assert.match(r.stderr, /IV_DRAFT_PR_SKIP/);
  });

  it("resolves a draft GitHub reports as ready (stub gh on PATH)", () => {
    openDraft();
    const stubDir = join(base, `stub-${sid}`);
    ghStub(
      stubDir,
      `case "$1" in
  --version) echo "gh version 2.0.0 (stub)";;
  api) echo '{"number":12,"draft":false,"state":"open","merged":false}';;
  *) exit 1;;
esac`,
    );
    const r = stop({ stubDir });
    assert.equal(r.code, 0, r.stderr);
    const ledger = JSON.parse(readFileSync(ledgerFile(), "utf8"));
    assert.ok(ledger.resolved.some((e) => e.number === "12" && /ready on GitHub/.test(e.note)));
    rmSync(stubDir, { recursive: true });
  });

  it("keeps blocking when the stub gh reports the PR is still a draft", () => {
    openDraft();
    const stubDir = join(base, `stub-${sid}`);
    ghStub(stubDir, `case "$1" in --version) echo stub;; api) echo '{"draft":true,"state":"open"}';; esac`);
    assert.equal(stop({ stubDir }).code, 2);
    rmSync(stubDir, { recursive: true });
  });
});

describe("record-draft-hold", () => {
  it("rejects a short reason and leaves the gate armed", () => {
    openDraft();
    const r = hold(["12", "wip"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Refusing to record a hold/);
    assert.equal(stop().code, 2);
  });

  it("rejects a non-numeric PR number", () => {
    const r = hold(["#12", "Blocked on the schema PR; flip once it merges."]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Usage/);
  });

  it("records a hold with a real reason and clears the gate", () => {
    openDraft();
    const r = hold(["12", "Blocked on the schema PR #41; rebase and flip once it merges."]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /Recorded the hold on PR #12/);
    assert.equal(stop().code, 0);
    const ledger = JSON.parse(readFileSync(ledgerFile(), "utf8"));
    assert.match(ledger.resolved[0].note, /^held: Blocked on the schema PR/);
  });

  it("clears the PR in a subagent's ledger too", () => {
    openDraft({ agent_id: "sub-9" });
    assert.equal(hold(["12", "Waiting for a product decision on naming."]).code, 0);
    assert.equal(stop({ agent_id: "sub-9" }).code, 0);
  });

  it("exits 1 when no ledger lists the PR", () => {
    openDraft();
    const r = hold(["999", "Waiting for a product decision on naming."]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /not in any draft-PR ledger/);
  });
});
