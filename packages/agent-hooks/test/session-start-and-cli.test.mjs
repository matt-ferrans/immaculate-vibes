// session-start never fails, and the iv-hook dispatcher's own contract.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, runHook, tempDir } from "./helpers.mjs";

let dir;

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, "package.json"), "{}\n");
});
after(() => cleanup(dir));

function start(env, cwd = dir) {
  return runHook("session-start", { hook_event_name: "SessionStart", session_id: "s", cwd }, { env });
}

describe("session-start", () => {
  it("does nothing in a local session", () => {
    const r = start({});
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  });

  it("exits 0 when the setup script is missing", () => {
    const r = start({ CLAUDE_CODE_REMOTE: "true" });
    assert.equal(r.code, 0);
    assert.match(r.stderr, /scripts\/web-setup\.sh not found/);
  });

  it("runs the script, sends its output to stderr only, and ignores a failure", () => {
    const proj = join(dir, "remote");
    mkdirSync(join(proj, "scripts"), { recursive: true });
    writeFileSync(join(proj, "package.json"), "{}\n");
    writeFileSync(join(proj, "scripts", "web-setup.sh"), "echo SETUP-OUT\necho SETUP-ERR >&2\nexit 3\n");
    const r = start({ CLAUDE_CODE_REMOTE: "true" }, proj);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "", "SessionStart stdout would enter the model's context");
    assert.match(r.stderr, /SETUP-OUT/);
    assert.match(r.stderr, /SETUP-ERR/);
    assert.match(r.stderr, /exited 3 \(ignored\)/);
  });

  it("uses agentHooks.sessionStart.script from iv.config", () => {
    const proj = join(dir, "custom");
    mkdirSync(join(proj, "tools"), { recursive: true });
    writeFileSync(join(proj, "package.json"), "{}\n");
    writeFileSync(join(proj, "iv.config.mjs"), 'export default { agentHooks: { sessionStart: { script: "tools/boot.sh" } } };\n');
    writeFileSync(join(proj, "tools", "boot.sh"), "echo CUSTOM-BOOT\n");
    const r = start({ CLAUDE_CODE_REMOTE: "true" }, proj);
    assert.equal(r.code, 0);
    assert.match(r.stderr, /CUSTOM-BOOT/);
    assert.match(r.stderr, /tools\/boot\.sh: done/);
  });

  it("honors IV_SESSION_SETUP_SKIP=1", () => {
    const r = start({ CLAUDE_CODE_REMOTE: "true", IV_SESSION_SETUP_SKIP: "1" });
    assert.equal(r.code, 0);
    assert.equal(r.stderr, "");
  });

  it("exits 0 on a garbage payload and a broken iv.config", () => {
    assert.equal(runHook("session-start", "garbage", { env: { CLAUDE_CODE_REMOTE: "true" } }).code, 0);
    const proj = join(dir, "broken");
    mkdirSync(proj);
    writeFileSync(join(proj, "package.json"), "{}\n");
    writeFileSync(join(proj, "iv.config.mjs"), "export default {{{ syntax error\n");
    const r = start({ CLAUDE_CODE_REMOTE: "true" }, proj);
    assert.equal(r.code, 0);
  });
});

describe("iv-hook dispatcher", () => {
  it("--list names every documented hook", () => {
    const r = runHook("--list", "");
    assert.equal(r.code, 0);
    for (const name of [
      "auto-approve",
      "block-branch-switch",
      "ensure-staged-formatted",
      "push-gate",
      "ready-requires-heavy-gate",
      "draft-pr-track",
      "draft-pr-mark-ready",
      "draft-pr-ready-gate",
      "screenshot-track",
      "screenshot-mark-reviewed",
      "screenshot-review-gate",
      "session-start",
    ]) {
      assert.match(r.stdout, new RegExp(`^${name}\\t`, "m"), name);
    }
  });

  it("exits 1 on an unknown hook", () => {
    const r = runHook("no-such-hook", "{}");
    assert.equal(r.code, 1);
    assert.match(r.stderr, /unknown hook "no-such-hook"/);
  });

  it("fails open on a garbage payload for a recording hook", () => {
    for (const name of ["draft-pr-track", "screenshot-track", "push-gate"]) {
      assert.equal(runHook(name, "push pull_request .png {{").code, 0, name);
    }
  });
});
