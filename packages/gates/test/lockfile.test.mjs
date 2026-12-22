import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { runLockfile } from "../lib/lockfile.mjs";
import { cleanup, tempDir, write } from "./helpers.mjs";

after(cleanup);

const REG = "https://registry.npmjs.org/";
const pkgEntry = (name, extra = {}) => ({
  version: "1.0.0",
  resolved: `${REG}${name}/-/${name}-1.0.0.tgz`,
  integrity: "sha512-abc",
  ...extra,
});

function fixture({ packages, pkg = { name: "app" }, overrides } = {}) {
  const root = tempDir();
  write(
    root,
    "package-lock.json",
    JSON.stringify({
      lockfileVersion: 3,
      packages: packages ?? {
        "": { name: "app" },
        "node_modules/left": pkgEntry("left"),
        "node_modules/ws-pkg": { resolved: "packages/ws-pkg", link: true },
      },
    }),
  );
  write(root, "package.json", JSON.stringify(pkg));
  if (overrides) write(root, "security/package-overrides.json", JSON.stringify(overrides));
  return root;
}

describe("lockfile", () => {
  it("passes a clean lockfile and counts packages without the root entry", () => {
    const r = runLockfile({ root: fixture() });
    assert.deepEqual(r, { ok: true, packages: 2, violations: [], lockfile: "package-lock.json" });
  });

  it("fails a non-registry source and a missing integrity hash", () => {
    const root = fixture({
      packages: {
        "": {},
        "node_modules/a": pkgEntry("a", { resolved: "git+ssh://git@example.com/a.git" }),
        "node_modules/b": pkgEntry("b", { integrity: undefined }),
        "node_modules/c": pkgEntry("c", { resolved: "https://registry.npmjs.org.evil.example/c.tgz" }),
      },
    });
    const r = runLockfile({ root });
    assert.equal(r.ok, false);
    assert.deepEqual(r.violations, [
      { name: "node_modules/a", reason: "resolves to a non-registry source: git+ssh://git@example.com/a.git" },
      { name: "node_modules/b", reason: "missing integrity hash" },
      { name: "node_modules/c", reason: "resolves to a non-registry source: https://registry.npmjs.org.evil.example/c.tgz" },
    ]);
  });

  it("fails a duplicated single-copy package, anchored on the full name", () => {
    const root = fixture({
      packages: {
        "": {},
        "node_modules/@s/core": pkgEntry("core"),
        "node_modules/x/node_modules/@s/core": pkgEntry("core"),
        "node_modules/@s/core-extra": pkgEntry("core-extra"),
      },
    });
    const r = runLockfile({ root, config: { singleCopy: { "@s/core": "module-scope registry" } } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.violations, [
      {
        name: "@s/core",
        reason:
          "installed 2 times (node_modules/@s/core, node_modules/x/node_modules/@s/core) — module-scope registry",
      },
    ]);
  });

  it("passes documented overrides and fails undocumented, drifted, nested and stale ones", () => {
    const ok = fixture({
      pkg: { overrides: { left: "^1.2.0" } },
      overrides: { overrides: [{ key: "left", range: "^1.2.0", reason: "advisory", removeWhen: "dep upgrades" }] },
    });
    assert.equal(runLockfile({ root: ok }).ok, true);

    const bad = fixture({
      pkg: { overrides: { a: "1", b: "2", nested: { deep: "1" } } },
      overrides: {
        overrides: [
          { key: "b", range: "3", reason: "r", removeWhen: "w" },
          { key: "gone", range: "1", reason: "r", removeWhen: "w" },
        ],
      },
    });
    const r = runLockfile({ root: bad });
    assert.equal(r.ok, false);
    const reasons = r.violations.map((v) => v.reason);
    assert.equal(r.violations.every((v) => v.name === "package.json"), true);
    assert.equal(reasons.length, 4);
    assert.match(reasons[0], /override `a` has no entry/);
    assert.match(reasons[1], /override `b` is "2" in package.json but "3"/);
    assert.match(reasons[2], /override `nested` is nested/);
    assert.match(reasons[3], /documents `gone`, but package.json has no such override/);
  });

  it("errors on a malformed overrides reasons file", () => {
    const root = fixture({ overrides: { overrides: [{ key: "a", range: "1", reason: "" , removeWhen: "w" }] } });
    const r = runLockfile({ root });
    assert.equal(r.ok, false);
    assert.match(r.error, /needs a non-empty `reason`/);
  });

  it("errors on a missing, unparsable, pre-v2 or empty lockfile", () => {
    const missing = tempDir();
    assert.match(runLockfile({ root: missing }).error, /package-lock\.json not found/);

    const bad = tempDir();
    write(bad, "package-lock.json", "{");
    assert.match(runLockfile({ root: bad }).error, /cannot parse/);

    const v1 = tempDir();
    write(v1, "package-lock.json", JSON.stringify({ lockfileVersion: 1, dependencies: {} }));
    assert.match(runLockfile({ root: v1 }).error, /no `packages` map/);

    const empty = tempDir();
    write(empty, "package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: {} }));
    const r = runLockfile({ root: empty });
    assert.equal(r.ok, false);
    assert.match(r.error, /lists no packages/);
  });
});
