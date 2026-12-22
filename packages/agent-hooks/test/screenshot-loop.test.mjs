// The screenshot loop: screenshot-track arms a ledger for fresh PNGs, the
// Stop gate blocks while one is unread, and a Read marks it reviewed.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, makeRepo, runHook, tempDir } from "./helpers.mjs";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");

let base;
let repo;
let n = 0;
let sid;
let shots;

before(() => {
  base = tempDir();
  repo = makeRepo(base, { worktree: false });
});
after(() => cleanup(base));
beforeEach(() => {
  sid = `shot-${++n}`;
  shots = join(repo.primary, `shots-${n}`);
  mkdirSync(shots);
});

const ledgerFile = () => join(repo.commonDir, "iv", "screenshots", `${sid}.json`);

function capture(name, { ageSec = 0 } = {}) {
  const p = join(shots, name);
  writeFileSync(p, PNG);
  if (ageSec) {
    const t = new Date(Date.now() - ageSec * 1000);
    utimesSync(p, t, t);
  }
  return p;
}

function track(command, stdout = "", { env } = {}) {
  return runHook(
    "screenshot-track",
    { hook_event_name: "PostToolUse", session_id: sid, cwd: repo.primary, tool_name: "Bash", tool_input: { command }, tool_response: { stdout } },
    { env },
  );
}

function read(file_path) {
  return runHook("screenshot-mark-reviewed", {
    hook_event_name: "PostToolUse",
    session_id: sid,
    cwd: repo.primary,
    tool_name: "Read",
    tool_input: { file_path },
  });
}

function stop(env) {
  return runHook("screenshot-review-gate", { hook_event_name: "Stop", session_id: sid, cwd: repo.primary }, { env });
}

describe("screenshot loop", () => {
  it("is a silent no-op when nothing was captured", () => {
    const r = stop();
    assert.equal(r.code, 0);
    assert.equal(r.stderr, "");
  });

  it("tracks a PNG named in the output, blocks at Stop, and clears on Read", () => {
    const p = capture("home.png");
    assert.equal(track("node scripts/capture.mjs", `saved -> ${p}\n`).code, 0);
    assert.ok(existsSync(ledgerFile()));
    const blocked = stop();
    assert.equal(blocked.code, 2);
    assert.match(blocked.stderr, /BLOCKED \(1\/5\)/);
    assert.ok(blocked.stderr.includes(p), "lists the unread shot");
    assert.match(blocked.stderr, /Read the PNG/);
    assert.equal(read(p).code, 0);
    assert.equal(stop().code, 0);
  });

  it("resolves a relative path named in the command against cwd", () => {
    capture("rel.png");
    track(`node capture.mjs --out shots-${n}/rel.png`);
    assert.equal(stop().code, 2);
    read(`shots-${n}/rel.png`);
    assert.equal(stop().code, 0);
  });

  it("matches a Read through a symlinked path", () => {
    const p = capture("link.png");
    track("node capture.mjs", p);
    const alias = join(base, `alias-${n}`);
    symlinkSync(shots, alias);
    read(join(alias, "link.png"));
    assert.equal(stop().code, 0);
  });

  it("tracks a PNG the Write tool wrote", () => {
    const p = capture("written.png");
    runHook("screenshot-track", { hook_event_name: "PostToolUse", session_id: sid, cwd: repo.primary, tool_name: "Write", tool_input: { file_path: p } });
    assert.equal(stop().code, 2);
  });

  it("blocks again when a reviewed shot is re-captured", () => {
    const p = capture("again.png");
    track("node capture.mjs", p);
    read(p);
    assert.equal(stop().code, 0);
    const later = new Date(Date.now() + 5000);
    utimesSync(p, later, later);
    assert.equal(stop().code, 2, "an older review no longer counts");
  });

  it("ignores old PNGs outside the recency window", () => {
    const p = capture("old.png", { ageSec: 3600 });
    track(`ls ${p}`, p);
    assert.equal(existsSync(ledgerFile()), false);
  });

  it("limits tracking to configured producers", () => {
    const dir = join(base, `prod-${n}`);
    mkdirSync(dir);
    writeFileSync(join(dir, "package.json"), "{}\n");
    writeFileSync(join(dir, "iv.config.mjs"), 'export default { agentHooks: { screenshots: { producers: ["scripts/capture\\\\.sh"] } } };\n');
    writeFileSync(join(dir, "a.png"), PNG);
    const payload = (command) => ({ hook_event_name: "PostToolUse", session_id: sid, cwd: dir, tool_name: "Bash", tool_input: { command }, tool_response: { stdout: "a.png" } });
    runHook("screenshot-track", payload("node other.mjs"));
    const r1 = runHook("screenshot-review-gate", { hook_event_name: "Stop", session_id: sid, cwd: dir });
    assert.equal(r1.code, 0, "a non-producer command arms nothing");
    runHook("screenshot-track", payload("bash scripts/capture.sh"));
    const r2 = runHook("screenshot-review-gate", { hook_event_name: "Stop", session_id: sid, cwd: dir });
    assert.equal(r2.code, 2);
  });

  it("stops counting a deleted shot", () => {
    const p = capture("gone.png");
    track("node capture.mjs", p);
    assert.equal(stop().code, 2);
    rmSync(p);
    assert.equal(stop().code, 0);
  });

  it("releases after IV_SCREENSHOT_MAX_BLOCKS and honors IV_SCREENSHOT_SKIP", () => {
    const p = capture("loop.png");
    track("node capture.mjs", p);
    assert.equal(stop({ IV_SCREENSHOT_SKIP: "1" }).code, 0);
    const env = { IV_SCREENSHOT_MAX_BLOCKS: "1" };
    assert.equal(stop(env).code, 2);
    const released = stop(env);
    assert.equal(released.code, 0);
    assert.match(released.stderr, /WARNING/);
    const ledger = JSON.parse(readFileSync(ledgerFile(), "utf8"));
    assert.equal(ledger.blocks, 1);
  });

  it("a Read of an untracked PNG changes nothing", () => {
    const p = capture("tracked.png");
    track("node capture.mjs", p);
    const other = capture("other.png");
    read(other);
    assert.equal(stop().code, 2);
  });
});
