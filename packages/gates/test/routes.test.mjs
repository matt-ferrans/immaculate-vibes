import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deriveRoutes, runRoutes } from "../lib/routes.mjs";
import { cleanup, tempDir, write } from "./helpers.mjs";

after(cleanup);

function app() {
  const root = tempDir();
  write(root, "src/app/page.tsx", "");
  write(root, "src/app/about/page.tsx", "");
  write(root, "src/app/items/[id]/page.tsx", "");
  write(root, "src/app/items/[id]/layout.tsx", "");
  write(root, "src/app/internal/page.tsx", "");
  write(root, "e2e/.keep", "");
  return root;
}

describe("routes", () => {
  it("derives sorted routes from page files, minus excludes", () => {
    const root = app();
    assert.deepEqual(deriveRoutes({ root }), ["/", "/about", "/internal", "/items/[id]"]);
    assert.deepEqual(deriveRoutes({ root, config: { exclude: ["/internal"] } }), ["/", "/about", "/items/[id]"]);
  });

  it("sync writes the manifest and check then passes", () => {
    const root = app();
    const s = runRoutes({ root, sync: true });
    assert.deepEqual(s, { ok: true, mode: "sync", routes: 4, manifest: "e2e/routes.manifest.ts" });
    assert.match(readFileSync(join(root, "e2e/routes.manifest.ts"), "utf8"), /"\/items\/\[id\]",/);
    assert.deepEqual(runRoutes({ root }), {
      ok: true,
      mode: "check",
      routes: 4,
      manifest: "e2e/routes.manifest.ts",
      stale: false,
    });
  });

  it("check fails when a page is added after the last sync", () => {
    const root = app();
    runRoutes({ root, sync: true });
    write(root, "src/app/new/page.tsx", "");
    const r = runRoutes({ root });
    assert.equal(r.ok, false);
    assert.equal(r.stale, true);
    assert.equal(r.routes, 5);
  });

  it("uses a custom render function from config", () => {
    const root = app();
    const render = (routes) => `${routes.join(",")}\n`;
    runRoutes({ root, config: { render, manifest: "routes.txt" }, sync: true });
    assert.equal(readFileSync(join(root, "routes.txt"), "utf8"), "/,/about,/internal,/items/[id]\n");
    assert.equal(runRoutes({ root, config: { render, manifest: "routes.txt" } }).ok, true);
  });
});
