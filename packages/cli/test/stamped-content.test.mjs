// What init stamps must be generic and self-consistent: the settings file
// and its reviewed mirror agree, the wired hooks exist, and no stamped file
// names a product IV was extracted from.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TEMPLATES } from "../lib/init.mjs";
import { cleanup, cli, PKG, tempDir } from "./helpers.mjs";

/** Product-specific names that must never reach a consumer repo. */
const DENYLIST = [/anser/i, /leaderboard/i, /mattbot/i, /\bLB-\d/];

let root;
before(() => {
  root = tempDir();
  assert.equal(cli(root, ["init", "--tier", "core,recommended,optional"]).code, 0);
});
after(() => cleanup(root));

const read = (rel) => readFileSync(join(root, rel), "utf8");

describe("stamped settings", () => {
  it(".claude/settings.json and docs/agent-permissions.settings.json have equal permissions and hooks", () => {
    const settings = JSON.parse(read(".claude/settings.json"));
    const mirror = JSON.parse(read("docs/agent-permissions.settings.json"));
    assert.ok(settings.permissions && settings.hooks);
    assert.deepEqual(mirror.permissions, settings.permissions);
    assert.deepEqual(mirror.hooks, settings.hooks);
  });

  it("wires only hooks that iv-hook actually provides", () => {
    const list = spawnSync(process.execPath, [join(PKG, "..", "agent-hooks", "bin", "iv-hook.mjs"), "--list"], { encoding: "utf8" });
    const known = new Set(list.stdout.split("\n").filter(Boolean).map((l) => l.split("\t")[0]));
    const wired = [...read(".claude/settings.json").matchAll(/iv-hook\.mjs ([a-z-]+)/g)].map((m) => m[1]);
    assert.ok(wired.length > 0);
    for (const name of wired) assert.ok(known.has(name), `settings wire unknown hook ${name}`);
  });
});

describe("stamped files are product-neutral", () => {
  for (const t of TEMPLATES) {
    it(`${t.dest} names no product`, () => {
      const text = read(t.dest);
      for (const re of DENYLIST) assert.doesNotMatch(text, re, `${t.dest} matches ${re}`);
    });
  }
});
