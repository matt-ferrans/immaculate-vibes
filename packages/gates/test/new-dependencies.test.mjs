import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { registryName, runNewDependencies } from "../lib/new-dependencies.mjs";
import { cleanup, commitAll, git, makeRepo, write } from "./helpers.mjs";

after(cleanup);

const NOW = Date.parse("2026-06-01T00:00:00Z");
const DAY = 86_400_000;

function repo(baseDeps, headDeps) {
  const root = makeRepo();
  write(root, "package.json", JSON.stringify({ name: "app", dependencies: baseDeps }));
  commitAll(root, "base");
  git(root, ["branch", "base"]);
  write(root, "package.json", JSON.stringify({ name: "app", dependencies: headDeps }));
  return root;
}

/** A fake registry: name → { status, created } ; records every URL asked. */
function fakeFetch(table) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const name = decodeURIComponent(url.replace("https://registry.example/", ""));
    const row = table[name];
    if (row === "throw") throw new Error("ECONNREFUSED");
    if (!row) return { status: 404, ok: false, json: async () => ({}) };
    return {
      status: row.status ?? 200,
      ok: (row.status ?? 200) < 400,
      json: async () => ({ time: { created: new Date(row.created).toISOString() } }),
    };
  };
  return { fetch, calls };
}

const run = (root, fetch) =>
  runNewDependencies({
    root,
    config: { registry: "https://registry.example/" },
    env: { BASE_REF: "base" },
    fetch,
    now: NOW,
  });

describe("new-dependencies", () => {
  it("passes with no added dependencies and never calls the registry", async () => {
    const root = repo({ a: "^1.0.0" }, { a: "^2.0.0" });
    const { fetch, calls } = fakeFetch({});
    const r = await run(root, fetch);
    assert.equal(r.ok, true);
    assert.deepEqual(r.added, []);
    assert.equal(r.base, "base");
    assert.deepEqual(calls, []);
  });

  it("verifies an added, old-enough package and passes", async () => {
    const root = repo({}, { "@scope/old": "^1.0.0" });
    const { fetch, calls } = fakeFetch({ "@scope/old": { created: NOW - 400 * DAY } });
    const r = await run(root, fetch);
    assert.equal(r.ok, true);
    assert.deepEqual(r.verified, ["@scope/old"]);
    assert.deepEqual(r.young, []);
    assert.deepEqual(calls, ["https://registry.example/@scope%2fold"]);
  });

  it("fails an added package that 404s", async () => {
    const root = repo({}, { "made-up-pkg": "^1.0.0" });
    const r = await run(root, fakeFetch({}).fetch);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, ["made-up-pkg"]);
    assert.deepEqual(r.verified, []);
  });

  it("fails when the registry cannot be reached or returns a server error", async () => {
    const root = repo({}, { down: "1", broken: "1" });
    const r = await run(root, fakeFetch({ down: "throw", broken: { status: 503 } }).fetch);
    assert.equal(r.ok, false);
    assert.deepEqual(r.errors, [
      { name: "broken", detail: "registry returned HTTP 503" },
      { name: "down", detail: "ECONNREFUSED" },
    ]);
  });

  it("warns (but passes) on a young package", async () => {
    const root = repo({}, { fresh: "1" });
    const r = await run(root, fakeFetch({ fresh: { created: NOW - 5 * DAY } }).fetch);
    assert.equal(r.ok, true);
    assert.deepEqual(r.young, [{ name: "fresh", ageDays: 5 }]);
    assert.deepEqual(r.verified, ["fresh"]);
  });

  it("does not look up non-registry specs and looks up an npm: alias by its target", async () => {
    const root = repo({}, { local: "file:../x", gh: "owner/repo", ws: "workspace:*", alias: "npm:real-name@^2" });
    const { fetch, calls } = fakeFetch({ "real-name": { created: NOW - 400 * DAY } });
    const r = await run(root, fetch);
    assert.equal(r.ok, true);
    assert.deepEqual(r.notLookedUp, ["gh", "local", "ws"]);
    assert.deepEqual(r.verified, ["real-name"]);
    assert.deepEqual(calls, ["https://registry.example/real-name"]);
  });

  it("skips with a reason when the base ref is not a commit", async () => {
    const root = repo({}, { x: "1" });
    const r = await runNewDependencies({ root, env: { BASE_REF: "origin/nope" }, fetch: fakeFetch({}).fetch, now: NOW });
    assert.equal(r.ok, true);
    assert.equal(r.skipped, true);
    assert.match(r.reason, /origin\/nope is not a commit/);
  });

  it("registryName handles scoped aliases and tarball URLs", () => {
    assert.equal(registryName("a", "npm:@s/real@1.0.0"), "@s/real");
    assert.equal(registryName("a", "npm:@s/real"), "@s/real");
    assert.equal(registryName("a", "https://example.com/a.tgz"), null);
    assert.equal(registryName("a", "^1.0.0"), "a");
  });
});
