import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { runDocPaths } from "../lib/doc-paths.mjs";
import { cleanup, tempDir, write } from "./helpers.mjs";

after(cleanup);

describe("doc-paths", () => {
  it("passes when every backtick path in the docs exists", () => {
    const root = tempDir();
    write(root, "src/lib/a.ts", "export {};\n");
    write(root, "package.json", "{}\n");
    write(
      root,
      "AGENTS.md",
      "See `src/lib/a.ts`, `src/lib/**`, `package.json`, `db:migrate`, `https://example.com/x`, `npm run x`.\n",
    );
    const r = runDocPaths({ root, config: { targets: ["AGENTS.md"] } });
    assert.equal(r.ok, true);
    assert.deepEqual(r.findings, []);
    assert.deepEqual(r.missingDocs, []);
    assert.deepEqual(r.targets, ["AGENTS.md"]);
  });

  it("fails on a path that no longer exists and names the doc, token and resolved path", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "Old: `src/lib/gone.ts` and `docs/missing/**`.\n");
    const r = runDocPaths({ root, config: { targets: ["AGENTS.md"] } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.findings, [
      { doc: "AGENTS.md", token: "src/lib/gone.ts", resolved: "src/lib/gone.ts" },
      { doc: "AGENTS.md", token: "docs/missing/**", resolved: "docs/missing" },
    ]);
  });

  it("fails on a missing known root file referenced without a slash", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "Read `README.md` first.\n");
    const r = runDocPaths({ root, config: { targets: ["AGENTS.md"] } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.findings.map((f) => f.token), ["README.md"]);
  });

  it("skips an allowlisted token and reports a missing target doc as a note, not a failure", () => {
    const root = tempDir();
    write(root, "AGENTS.md", "Generated: `src/generated/out.ts`.\n");
    const r = runDocPaths({
      root,
      config: { targets: ["AGENTS.md", "docs/absent.md"], allowlist: ["src/generated/out.ts"] },
    });
    assert.equal(r.ok, true);
    assert.deepEqual(r.findings, []);
    assert.deepEqual(r.missingDocs, ["docs/absent.md"]);
  });
});
