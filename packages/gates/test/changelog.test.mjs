import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseChangelog, runChangelog } from "../lib/changelog.mjs";
import { cleanup, tempDir, write } from "./helpers.mjs";

after(cleanup);

const CATS = ["Feature", "Fix", "Security", "Infra", "Docs", "Internal"];
const MD = `# Changelog

- **Fix** — legend bullet outside any section is skipped

## [Unreleased]

- **Feature** — Pending thing (#9)

## [v1.0.0] - 2026-01-31

- **Fix** — Wrapped text that
  continues here (#7)
- **Docs** — No PR link

### 2025-12-01

- **Infra** — Old dated entry (#3)
`;

describe("changelog: parseChangelog", () => {
  it("parses Unreleased, release and dated sections, wrapped bullets and PR numbers", () => {
    assert.deepEqual(parseChangelog(MD, CATS), [
      { date: "Unreleased", category: "Feature", pr: 9, text: "Pending thing" },
      { date: "2026-01-31", category: "Fix", pr: 7, text: "Wrapped text that continues here" },
      { date: "2026-01-31", category: "Docs", pr: null, text: "No PR link" },
      { date: "2025-12-01", category: "Infra", pr: 3, text: "Old dated entry" },
    ]);
  });

  it("throws on an unknown category inside a section", () => {
    assert.throws(() => parseChangelog("## [Unreleased]\n\n- **Bogus** — x\n", CATS), /unknown category "Bogus"/);
  });
});

describe("changelog gate", () => {
  it("sync writes the mirror, then check passes", () => {
    const root = tempDir();
    write(root, "CHANGELOG.md", MD);
    write(root, "src/lib/.keep", "");
    const s = runChangelog({ root, sync: true });
    assert.deepEqual(s, { ok: true, mode: "sync", entries: 4, out: "src/lib/changelog-data.ts", wrote: true });
    const out = readFileSync(join(root, "src/lib/changelog-data.ts"), "utf8");
    assert.match(out, /"text":"Wrapped text that continues here"/);
    assert.match(out, /\| "Internal"/);
    const c = runChangelog({ root });
    assert.deepEqual(c, { ok: true, mode: "check", entries: 4, out: "src/lib/changelog-data.ts", stale: false });
  });

  it("check fails when the mirror is missing or stale", () => {
    const root = tempDir();
    write(root, "CHANGELOG.md", MD);
    const missing = runChangelog({ root, config: { out: "mirror.ts" } });
    assert.equal(missing.ok, false);
    assert.equal(missing.stale, true);
    assert.equal(existsSync(join(root, "mirror.ts")), false);
    runChangelog({ root, config: { out: "mirror.ts" }, sync: true });
    write(root, "CHANGELOG.md", `${MD}- **Fix** — added later (#11)\n`);
    const stale = runChangelog({ root, config: { out: "mirror.ts" } });
    assert.equal(stale.ok, false);
    assert.equal(stale.stale, true);
    assert.equal(stale.entries, 5);
  });

  it("throws when the source parses to zero entries", () => {
    const root = tempDir();
    write(root, "CHANGELOG.md", "# Changelog\n\nNothing yet.\n");
    assert.throws(() => runChangelog({ root }), /parsed zero entries/);
  });
});
