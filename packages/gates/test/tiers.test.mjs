import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { hasHeavyPass, heavyPassPath } from "../lib/heavy-pass.mjs";
import { FAST_GATES, HEAVY_GATES, TierError, cacheDir, resolveTier, runTier } from "../lib/tiers.mjs";
import { cleanup, commitAll, git, makeRepo, write } from "./helpers.mjs";

after(cleanup);

/** Fake in-process gates; `calls` counts each gate's runs. */
function fakeGates(spec) {
  const calls = {};
  const gates = {};
  for (const [name, behavior] of Object.entries(spec)) {
    calls[name] = 0;
    gates[name] = {
      run: async () => {
        calls[name] += 1;
        if (behavior === "throw") throw new Error(`${name} exploded`);
        return { ok: behavior === "pass" };
      },
      render: () => {},
    };
  }
  return { gates, calls };
}

function repo() {
  const root = makeRepo();
  write(root, "a.txt", "one\n");
  commitAll(root, "init");
  return root;
}

const baseEnv = () => {
  const env = { ...process.env };
  delete env.IV_GATE_SKIP;
  delete env.BASE_REF;
  return env;
};

async function tier(root, name, config, gates, extra = {}) {
  const logs = [];
  const result = await runTier({
    root,
    config,
    tier: name,
    gates,
    quiet: true,
    env: baseEnv(),
    log: (m) => logs.push(m),
    ...extra,
  });
  return { result, logs };
}

const cacheEntries = (root) => (existsSync(cacheDir(root)) ? readdirSync(cacheDir(root)) : []);

describe("tiers: resolveTier", () => {
  const all = new Set([...FAST_GATES, ...HEAVY_GATES, "new-dependencies"]);

  it("expands the default tiers, cheapest first, with heavy including fast once", () => {
    assert.deepEqual(resolveTier({}, "fast", all), FAST_GATES.map((name) => ({ kind: "gate", name })));
    const heavy = resolveTier({}, "heavy", all);
    assert.deepEqual(heavy.map((s) => s.name), [...FAST_GATES, ...HEAVY_GATES, "test"]);
    assert.deepEqual(heavy.at(-1), { kind: "cmd", name: "test", cmd: "npm test" });
    const full = resolveTier({ commands: { full: [{ name: "e2e", cmd: "run-e2e" }] } }, "full", all);
    assert.deepEqual(full.slice(-2).map((s) => s.name), ["new-dependencies", "e2e"]);
  });

  it("dedupes a step reached twice and rejects unknown tiers, gates, cycles and bad entries", () => {
    const config = { tiers: { a: ["lockfile", "tier:b"], b: ["lockfile", { cmd: "echo hi" }], c: ["tier:c"] } };
    assert.deepEqual(resolveTier(config, "a", all), [
      { kind: "gate", name: "lockfile" },
      { kind: "cmd", name: "echo hi", cmd: "echo hi" },
    ]);
    assert.throws(() => resolveTier(config, "nope", all), (e) => e instanceof TierError && /unknown tier "nope"/.test(e.message));
    assert.throws(() => resolveTier({ tiers: { x: ["not-a-gate"] } }, "x", all), /unknown gate "not-a-gate"/);
    assert.throws(() => resolveTier(config, "c", all), /tier include cycle: c → c/);
    assert.throws(() => resolveTier({ tiers: { x: [{ cmd: " " }] } }, "x", all), /bad entry/);
  });
});

describe("tiers: runTier", () => {
  it("fast is fail-fast: stops at the first failing step", async () => {
    const root = repo();
    const { gates, calls } = fakeGates({ bad: "fail", good: "pass" });
    const { result, logs } = await tier(root, "fast", { tiers: { fast: ["bad", "good"] } }, gates);
    assert.equal(result.ok, false);
    assert.deepEqual(result.steps.map((s) => [s.name, s.exitCode]), [["bad", 1]]);
    assert.deepEqual(calls, { bad: 1, good: 0 });
    assert.ok(logs.some((l) => /stopped; 1 step\(s\) not run/.test(l)));
    assert.deepEqual(cacheEntries(root), []);
  });

  it("heavy runs every step and reports each exit code, including a crash as 2", async () => {
    const root = repo();
    const { gates, calls } = fakeGates({ bad: "fail", boom: "throw", good: "pass" });
    const config = { tiers: { heavy: ["bad", { name: "cmd3", cmd: "exit 3" }, "boom", "good"] } };
    const { result } = await tier(root, "heavy", config, gates);
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.steps.map((s) => [s.name, s.kind, s.exitCode]),
      [
        ["bad", "gate", 1],
        ["cmd3", "cmd", 3],
        ["boom", "gate", 2],
        ["good", "gate", 0],
      ],
    );
    assert.equal(result.steps[2].detail.error, "boom exploded");
    assert.deepEqual(calls, { bad: 1, boom: 1, good: 1 });
    assert.equal(result.heavyRecord, null);
  });

  it("caches a complete pass: a hit skips the run; a tree change misses; staged and unstaged forms agree", async () => {
    const root = repo();
    const { gates, calls } = fakeGates({ good: "pass" });
    const config = { tiers: { fast: ["good"] } };

    const first = (await tier(root, "fast", config, gates)).result;
    assert.equal(first.ok, true);
    assert.equal(first.cached, false);
    assert.deepEqual(cacheEntries(root), [first.key]);

    const hit = (await tier(root, "fast", config, gates)).result;
    assert.equal(hit.cached, true);
    assert.equal(hit.key, first.key);
    assert.equal(calls.good, 1);

    write(root, "a.txt", "two\n");
    const miss = (await tier(root, "fast", config, gates)).result;
    assert.equal(miss.cached, false);
    assert.notEqual(miss.key, first.key);
    assert.equal(calls.good, 2);

    git(root, ["add", "a.txt"]);
    const staged = (await tier(root, "fast", config, gates)).result;
    assert.equal(staged.cached, true);
    assert.equal(staged.key, miss.key);

    write(root, "new-untracked.txt", "x\n");
    const untracked = (await tier(root, "fast", config, gates)).result;
    assert.equal(untracked.cached, false);
    assert.equal(calls.good, 3);
  });

  it("--no-cache forces a run, and a failure is never cached", async () => {
    const root = repo();
    const pass = fakeGates({ good: "pass" });
    await tier(root, "fast", { tiers: { fast: ["good"] } }, pass.gates);
    const forced = (await tier(root, "fast", { tiers: { fast: ["good"] } }, pass.gates, { useCache: false })).result;
    assert.equal(forced.cached, false);
    assert.equal(pass.calls.good, 2);

    const root2 = repo();
    const fail = fakeGates({ bad: "fail" });
    await tier(root2, "fast", { tiers: { fast: ["bad"] } }, fail.gates);
    const again = (await tier(root2, "fast", { tiers: { fast: ["bad"] } }, fail.gates)).result;
    assert.equal(again.cached, false);
    assert.equal(fail.calls.bad, 2);
    assert.deepEqual(cacheEntries(root2), []);
  });

  it("keys the cache on the resolved steps", async () => {
    const root = repo();
    const { gates, calls } = fakeGates({ one: "pass", two: "pass" });
    await tier(root, "fast", { tiers: { fast: ["one"] } }, gates);
    const other = (await tier(root, "fast", { tiers: { fast: ["one", "two"] } }, gates)).result;
    assert.equal(other.cached, false);
    assert.equal(calls.one, 2);
  });

  it("IV_GATE_SKIP=1 passes without running, loudly, and is never cached or recorded", async () => {
    const root = repo();
    const { gates, calls } = fakeGates({ good: "pass" });
    const env = { ...baseEnv(), IV_GATE_SKIP: "1" };
    const { result, logs } = await tier(root, "heavy", { tiers: { heavy: ["good"] } }, gates, { env });
    assert.deepEqual(result, {
      ok: true,
      tier: "heavy",
      steps: [],
      cached: false,
      skippedByEnv: true,
      key: null,
      heavyRecord: null,
    });
    assert.equal(calls.good, 0);
    assert.ok(logs.some((l) => /IV_GATE_SKIP=1 — the heavy tier was NOT run/.test(l)));
    assert.deepEqual(cacheEntries(root), []);
    const sha = git(root, ["rev-parse", "HEAD"]).trim();
    assert.equal(hasHeavyPass(root, sha), false);
    const real = (await tier(root, "heavy", { tiers: { heavy: ["good"] } }, gates)).result;
    assert.equal(real.cached, false);
    assert.equal(calls.good, 1);
  });
});

describe("tiers: heavy pass record", () => {
  const config = { tiers: { heavy: ["good"], fast: ["good"] } };

  it("records a pass for a clean, unchanged HEAD, through the heavy-pass helpers", async () => {
    const root = repo();
    const sha = git(root, ["rev-parse", "HEAD"]).trim();
    const { result } = await tier(root, "heavy", config, fakeGates({ good: "pass" }).gates);
    assert.equal(result.ok, true);
    assert.deepEqual(result.heavyRecord, { recorded: true, sha, path: heavyPassPath(root, sha) });
    assert.equal(hasHeavyPass(root, sha), true);
    assert.equal(JSON.parse(readFileSync(heavyPassPath(root, sha), "utf8")).sha, sha);
    assert.match(heavyPassPath(root, sha), /[\\/]\.git[\\/]iv[\\/]gate-heavy[\\/][0-9a-f]{40}$/);
  });

  it("records again on a cache hit over a clean tree", async () => {
    const root = repo();
    const sha = git(root, ["rev-parse", "HEAD"]).trim();
    const { gates, calls } = fakeGates({ good: "pass" });
    await tier(root, "heavy", config, gates);
    rmSync(heavyPassPath(root, sha));
    const { result } = await tier(root, "heavy", config, gates);
    assert.equal(result.cached, true);
    assert.equal(calls.good, 1);
    assert.equal(result.heavyRecord.recorded, true);
    assert.equal(hasHeavyPass(root, sha), true);
  });

  it("does not record on a dirty tree (an untracked file counts)", async () => {
    const root = repo();
    const sha = git(root, ["rev-parse", "HEAD"]).trim();
    write(root, "scratch.txt", "x\n");
    const { result } = await tier(root, "heavy", config, fakeGates({ good: "pass" }).gates);
    assert.equal(result.ok, true);
    assert.deepEqual(result.heavyRecord, { recorded: false, sha });
    assert.equal(hasHeavyPass(root, sha), false);
  });

  it("does not record when HEAD moves during the run", async () => {
    const root = repo();
    const startSha = git(root, ["rev-parse", "HEAD"]).trim();
    const moving = { tiers: { heavy: [{ name: "commit", cmd: "git commit -q --allow-empty -m moved" }] } };
    const { result } = await tier(root, "heavy", moving, {});
    assert.equal(result.ok, true);
    const endSha = git(root, ["rev-parse", "HEAD"]).trim();
    assert.notEqual(endSha, startSha);
    assert.deepEqual(result.heavyRecord, { recorded: false, sha: endSha });
    assert.equal(hasHeavyPass(root, startSha), false);
    assert.equal(hasHeavyPass(root, endSha), false);
  });

  it("does not record for a tier other than heavy, or a failing heavy tier", async () => {
    const root = repo();
    const sha = git(root, ["rev-parse", "HEAD"]).trim();
    const fast = (await tier(root, "fast", config, fakeGates({ good: "pass" }).gates)).result;
    assert.equal(fast.heavyRecord, null);
    assert.equal(hasHeavyPass(root, sha), false);
    const root2 = repo();
    const sha2 = git(root2, ["rev-parse", "HEAD"]).trim();
    const failing = (await tier(root2, "heavy", config, fakeGates({ good: "fail" }).gates)).result;
    assert.equal(failing.ok, false);
    assert.equal(failing.heavyRecord, null);
    assert.equal(hasHeavyPass(root2, sha2), false);
  });

  it("heavyPassPath refuses anything but a full commit id", () => {
    const root = repo();
    assert.throws(() => heavyPassPath(root, "abc123"), /not a full commit id/);
    assert.throws(() => heavyPassPath(root, "../../etc/passwd"), /not a full commit id/);
  });
});
