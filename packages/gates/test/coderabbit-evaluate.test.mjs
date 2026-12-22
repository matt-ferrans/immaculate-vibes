import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluate, exitCode, isCoderabbit, render, sessionIdsIn } from "../lib/coderabbit-evaluate.mjs";

const CR = { login: "coderabbitai[bot]" };
const HUMAN = { login: "dev" };
const trailer = (id) => `fix\n\nhttps://claude.ai/code/${id}`;

function input(overrides = {}) {
  return {
    title: "Add a feature",
    inlineComments: [],
    reviews: [],
    issueComments: [],
    threads: [],
    commits: [],
    ...overrides,
  };
}

const finding = {
  id: 1,
  user: CR,
  path: "src/a.ts",
  line: 10,
  html_url: "https://example.com/c1",
  created_at: "2026-01-02T00:00:00Z",
};

describe("coderabbit-evaluate", () => {
  it("skips on the title marker (exit 0)", () => {
    const v = evaluate(input({ title: "Docs [skip coderabbit-gate]" }));
    assert.equal(v.status, "skip");
    assert.equal(exitCode(v), 0);
    assert.match(render(v), /^coderabbit-gate: PASS/);
  });

  it("is pending until CodeRabbit posts anything (exit 2)", () => {
    const v = evaluate(input({ reviews: [{ user: CR, submitted_at: null }], issueComments: [{ user: HUMAN }] }));
    assert.equal(v.status, "pending");
    assert.equal(exitCode(v), 2);
    assert.match(render(v), /^coderabbit-gate: PENDING/);
  });

  it("is clean when CodeRabbit reviewed with no inline comments", () => {
    const v = evaluate(input({ issueComments: [{ user: { login: "CodeRabbitAI" } }] }));
    assert.deepEqual(v, { status: "clean", reason: "No actionable CodeRabbit comments." });
    assert.equal(exitCode(v), 0);
  });

  it("is unresolved when a finding has no reply and no resolved thread (exit 1)", () => {
    const v = evaluate(input({ inlineComments: [finding, { id: 2, user: CR, in_reply_to_id: 1 }] }));
    assert.equal(v.status, "unresolved");
    assert.deepEqual(v.comments, [{ path: "src/a.ts", line: 10, url: "https://example.com/c1" }]);
    assert.equal(exitCode(v), 1);
    assert.match(render(v), /src\/a\.ts:10 → https:\/\/example\.com\/c1/);
  });

  it("is satisfied by a human reply, a resolved thread or an outdated thread", () => {
    const replied = evaluate(input({ inlineComments: [finding, { id: 2, user: HUMAN, in_reply_to_id: 1 }] }));
    assert.equal(replied.status, "clean");
    const thread = (flags) => [{ ...flags, comments: { nodes: [{ databaseId: 1 }] } }];
    assert.equal(evaluate(input({ inlineComments: [finding], threads: thread({ isResolved: true }) })).status, "clean");
    assert.equal(evaluate(input({ inlineComments: [finding], threads: thread({ isOutdated: true }) })).status, "clean");
  });

  it("flags the fresh-agent rule when the authoring session also addresses the finding (exit 1)", () => {
    const commits = [
      { oid: "a".repeat(40), committedDate: "2026-01-01T00:00:00Z", message: trailer("session_AAA") },
      { oid: "b".repeat(40), committedDate: "2026-01-03T00:00:00Z", message: trailer("session_AAA") },
      { oid: "c".repeat(40), committedDate: "2026-01-04T00:00:00Z", message: trailer("session_BBB") },
    ];
    const v = evaluate(
      input({ inlineComments: [finding, { id: 2, user: HUMAN, in_reply_to_id: 1 }], commits }),
    );
    assert.equal(v.status, "fresh-agent");
    assert.deepEqual(v.violations, [
      { sessionId: "session_AAA", commits: ["b".repeat(12)], commentUrl: "https://example.com/c1" },
    ]);
    assert.equal(exitCode(v), 1);
    assert.match(render(v), /session_AAA addressed https:\/\/example\.com\/c1 via bbbbbbbbbbbb/);
  });

  it("is clean when a different session (or a human) addressed the finding", () => {
    const commits = [
      { oid: "a".repeat(40), committedDate: "2026-01-01T00:00:00Z", message: trailer("session_AAA") },
      { oid: "c".repeat(40), committedDate: "2026-01-04T00:00:00Z", message: trailer("session_BBB") },
      { oid: "d".repeat(40), committedDate: "2026-01-05T00:00:00Z", message: "human fix" },
    ];
    const v = evaluate(input({ inlineComments: [finding, { id: 2, user: HUMAN, in_reply_to_id: 1 }], commits }));
    assert.deepEqual(v, { status: "clean", reason: "All 1 CodeRabbit comment(s) addressed." });
  });

  it("renders and maps the error verdict (exit 3)", () => {
    const v = { status: "error", reason: "gh failed" };
    assert.equal(render(v), "coderabbit-gate: ERROR — gh failed");
    assert.equal(exitCode(v), 3);
  });

  it("helpers: login matching and session ids", () => {
    assert.equal(isCoderabbit("coderabbitai"), true);
    assert.equal(isCoderabbit("CodeRabbitAI[bot]"), true);
    assert.equal(isCoderabbit("coderabbitai-fake"), false);
    assert.equal(isCoderabbit(undefined), false);
    assert.deepEqual(sessionIdsIn(`${trailer("session_X1")}\n${trailer("session_Y2")}`), ["session_X1", "session_Y2"]);
  });

  it(
    "does not count a reply from another bot as addressing a finding",
    () => {
      const v = evaluate(
        input({ inlineComments: [finding, { id: 2, user: { login: "some-ci[bot]" }, in_reply_to_id: 1 }] }),
      );
      assert.equal(v.status, "unresolved");
    },
  );
});
