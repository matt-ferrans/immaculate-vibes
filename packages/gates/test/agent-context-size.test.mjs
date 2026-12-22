import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { runAgentContextSize } from "../lib/agent-context-size.mjs";
import { cleanup, tempDir, write } from "./helpers.mjs";

after(cleanup);

describe("agent-context-size", () => {
  it("passes under budget with CLAUDE.md symlinked to AGENTS.md, noting a missing budgeted file", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "x".repeat(400));
    symlinkSync("AGENTS.md", join(root, "CLAUDE.md"));
    const r = runAgentContextSize({ root });
    assert.equal(r.ok, true);
    assert.deepEqual(r.missing, [".claude/commands/review.md"]);
    assert.deepEqual(r.over, []);
    assert.equal(r.symlinkProblem, null);
    assert.deepEqual(
      r.files.map((f) => [f.file, f.bytes, f.maxBytes, f.approxTokens]),
      [["AGENTS.md", 400, 30000, 100]],
    );
  });

  it("fails a file over its byte budget and carries the reason", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "x".repeat(30001));
    write(root, "small.md", "y".repeat(11));
    const r = runAgentContextSize({
      root,
      config: { budgets: ["AGENTS.md", { file: "small.md", maxBytes: 10, reason: "tiny" }] },
    });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.over.map((f) => [f.file, f.bytes, f.maxBytes, f.reason]),
      [
        ["AGENTS.md", 30001, 30000, ""],
        ["small.md", 11, 10, "tiny"],
      ],
    );
  });

  it("fails when CLAUDE.md is a regular file", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "a");
    write(root, "CLAUDE.md", "a");
    const r = runAgentContextSize({ root });
    assert.equal(r.ok, false);
    assert.match(r.symlinkProblem, /CLAUDE\.md is a regular file/);
  });

  it("fails when CLAUDE.md links somewhere else, or is a directory", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "a");
    write(root, "OTHER.md", "a");
    symlinkSync("OTHER.md", join(root, "CLAUDE.md"));
    const r = runAgentContextSize({ root });
    assert.equal(r.ok, false);
    assert.equal(r.symlinkProblem, 'CLAUDE.md is a symlink to "OTHER.md", not to "AGENTS.md".');

    const root2 = tempDir();
    mkdirSync(join(root2, "CLAUDE.md"));
    const r2 = runAgentContextSize({ root: root2 });
    assert.equal(r2.ok, false);
    assert.match(r2.symlinkProblem, /neither a file nor a symlink/);
  });

  it("reports a broken symlink loop as unreadable, not missing", () => {
    const root = tempDir();
    symlinkSync("loop-b.md", join(root, "loop-a.md"));
    symlinkSync("loop-a.md", join(root, "loop-b.md"));
    const r = runAgentContextSize({ root, config: { budgets: ["loop-a.md"], symlink: null } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, []);
    assert.deepEqual(r.unreadable, [{ file: "loop-a.md", code: "ELOOP" }]);
  });

  it("turns the symlink rule off with symlink: null", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "a");
    write(root, "CLAUDE.md", "a");
    const r = runAgentContextSize({ root, config: { symlink: null } });
    assert.equal(r.ok, true);
    assert.equal(r.symlinkProblem, null);
  });
});
