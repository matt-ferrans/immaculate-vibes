import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { jsonDrift, runPermissionsSync } from "../lib/permissions-sync.mjs";
import { cleanup, tempDir, write } from "./helpers.mjs";

after(cleanup);

const LIVE = ".claude/settings.json";
const PROPOSAL = "docs/agent-permissions.settings.json";

describe("permissions-sync", () => {
  it("skips (passes) when the proposal is absent", () => {
    const root = tempDir();
    write(root, LIVE, "{}");
    const r = runPermissionsSync({ root });
    assert.deepEqual(r, {
      ok: true,
      skipped: true,
      reason: `${PROPOSAL} not found`,
      live: LIVE,
      proposal: PROPOSAL,
      drift: [],
    });
  });

  it("passes when the compared keys match, ignoring key order and uncompared keys", () => {
    const root = tempDir();
    write(root, LIVE, JSON.stringify({ model: "a", permissions: { deny: ["x"], allow: ["y"] }, hooks: {} }));
    write(root, PROPOSAL, JSON.stringify({ hooks: {}, permissions: { allow: ["y"], deny: ["x"] }, model: "b" }));
    const r = runPermissionsSync({ root });
    assert.equal(r.ok, true);
    assert.deepEqual(r.drift, []);
  });

  it("fails on drift and names each differing path", () => {
    const root = tempDir();
    write(root, LIVE, JSON.stringify({ permissions: { allow: ["a", "b", "extra"] } }));
    write(root, PROPOSAL, JSON.stringify({ permissions: { allow: ["a", "c"] }, hooks: { Stop: [] } }));
    const r = runPermissionsSync({ root });
    assert.equal(r.ok, false);
    assert.deepEqual(r.drift, [
      { path: "hooks", live: undefined, proposal: { Stop: [] } },
      { path: "permissions.allow[1]", live: "b", proposal: "c" },
      { path: "permissions.allow[2]", live: "extra", proposal: undefined },
    ]);
  });

  it("fails with an error when the live file is missing or JSON is malformed", () => {
    const root = tempDir();
    write(root, PROPOSAL, "{}");
    const missing = runPermissionsSync({ root });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /settings\.json not found/);
    write(root, LIVE, "{ not json");
    const bad = runPermissionsSync({ root });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /cannot parse JSON/);
  });

  it("jsonDrift treats array order as significant and a __proto__ key as data", () => {
    assert.deepEqual(jsonDrift([1, 2], [2, 1]), [
      { path: "[0]", live: 1, proposal: 2 },
      { path: "[1]", live: 2, proposal: 1 },
    ]);
    const d = jsonDrift(JSON.parse('{"__proto__": 1}'), {});
    assert.deepEqual(d, [{ path: "__proto__", live: 1, proposal: undefined }]);
  });
});
