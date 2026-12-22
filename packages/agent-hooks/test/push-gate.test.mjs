// push-gate: the configured gate command runs before a real `git push`.
// The gate is configured through iv.config.mjs in the fixture:
// `node gate.mjs`, which prints 50 numbered lines, records the directory it
// ran in to $GATE_MARK, and exits with $GATE_EXIT (default 0).

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, makeRepo, runHook, tempDir } from "./helpers.mjs";

const GATE = `import { writeFileSync } from "node:fs";
for (let i = 1; i <= 50; i++) console.log("GATE-LINE-" + i);
if (process.env.GATE_MARK) writeFileSync(process.env.GATE_MARK, process.cwd());
process.exit(Number(process.env.GATE_EXIT ?? 0));
`;
const CONFIG = `export default { agentHooks: { pushGate: { command: "node gate.mjs", timeoutMs: 30000 } } };\n`;

let base;
let repo;
let mark;

before(() => {
  base = tempDir();
  repo = makeRepo(base, { files: { "gate.mjs": GATE, "iv.config.mjs": CONFIG } });
  mark = join(base, "gate-ran");
});
after(() => cleanup(base));
beforeEach(() => rmSync(mark, { force: true }));

function push(command, { cwd = repo.primary, env = {} } = {}) {
  return runHook(
    "push-gate",
    { hook_event_name: "PreToolUse", tool_name: "Bash", cwd, tool_input: { command } },
    { env: { GATE_MARK: mark, ...env } },
  );
}

describe("push-gate", () => {
  it("blocks a push when the gate fails, with the output tail", () => {
    const r = push("git push origin main", { env: { GATE_EXIT: "1" } });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /GATE-LINE-50/);
    assert.match(r.stderr, /GATE-LINE-11\b/, "the last 40 lines are kept");
    assert.doesNotMatch(r.stderr, /GATE-LINE-10\b/, "only the tail is shown");
    assert.match(r.stderr, /BLOCKED: the gate `node gate\.mjs` exited 1/);
    assert.match(r.stderr, /push refused/);
    assert.ok(existsSync(mark), "the gate actually ran");
  });

  it("allows a push when the gate passes", () => {
    const r = push("git push origin main");
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /passed/);
    assert.equal(readFileSync(mark, "utf8"), repo.primary);
  });

  it("IV_GATE_SKIP=1 in the environment passes with a warning and runs no gate", () => {
    const r = push("git push origin main", { env: { GATE_EXIT: "1", IV_GATE_SKIP: "1" } });
    assert.equal(r.code, 0);
    assert.match(r.stderr, /WARNING: IV_GATE_SKIP=1/);
    assert.equal(existsSync(mark), false);
  });

  it("an inline IV_GATE_SKIP=1 also passes", () => {
    const r = push("IV_GATE_SKIP=1 git push origin main", { env: { GATE_EXIT: "1" } });
    assert.equal(r.code, 0);
    assert.match(r.stderr, /NOT gated/);
    assert.equal(existsSync(mark), false);
  });

  it("does not gate --dry-run, -n, or a command that only mentions a push", () => {
    for (const cmd of ["git push --dry-run origin main", "git push -n origin main", 'echo "git push"', "git status"]) {
      const r = push(cmd, { env: { GATE_EXIT: "1" } });
      assert.equal(r.code, 0, `${cmd}: ${r.stderr}`);
      assert.equal(existsSync(mark), false, `${cmd} ran the gate`);
    }
  });

  it("gates the checkout being pushed: git -C <worktree> and cd <worktree>", () => {
    let r = push(`git -C ${repo.wt} push origin feature`);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(readFileSync(mark, "utf8"), repo.wt);
    rmSync(mark);
    r = push(`cd ${repo.wt} && git push origin feature`);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(readFileSync(mark, "utf8"), repo.wt);
  });

  it("fails open, with a note, for a package-manager gate with no node_modules", () => {
    const dir = join(base, "npxproj");
    mkdirSync(dir);
    writeFileSync(join(dir, "package.json"), "{}\n");
    writeFileSync(join(dir, "iv.config.mjs"), `export default { agentHooks: { pushGate: { command: "npx iv-gate run fast" } } };\n`);
    const r = push("git push origin main", { cwd: dir });
    assert.equal(r.code, 0);
    assert.match(r.stderr, /no node_modules/);
    assert.match(r.stderr, /NOT gated/);
  });
});
