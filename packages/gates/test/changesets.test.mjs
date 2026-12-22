import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseChangelog } from "../lib/changelog.mjs";
import { parseChangeset, parseChangesetFlags, runChangesets } from "../lib/changesets.mjs";
import { cleanup, tempDir, write } from "./helpers.mjs";

after(cleanup);

const CATS = ["Feature", "Fix", "Security", "Infra", "Docs", "Internal"];
const cs = (category, text, pr) => `---\ncategory: ${category}\n${pr === undefined ? "" : `pr: ${pr}\n`}---\n\n${text}\n`;
const ids = (...names) => {
  const queue = [...names];
  return () => queue.shift();
};
const pending = (root) => (existsSync(join(root, ".changelog")) ? readdirSync(join(root, ".changelog")).sort() : []);

describe("changesets: parse", () => {
  it("parses a valid changeset, folding whitespace and accepting #-prefixed or null pr", () => {
    assert.deepEqual(parseChangeset(cs("Fix", "Stop the crash\n  on empty input.", 207), "x", CATS), {
      category: "Fix",
      pr: 207,
      text: "Stop the crash on empty input.",
    });
    assert.equal(parseChangeset(cs("Docs", "t", "#12"), "x", CATS).pr, 12);
    assert.equal(parseChangeset(cs("Docs", "t", "null"), "x", CATS).pr, null);
    assert.equal(parseChangeset(`\uFEFF${cs("Docs", "t")}`.replace(/\n/g, "\r\n"), "x", CATS).text, "t");
  });

  it("rejects each malformed shape with a labeled error", () => {
    const bad = [
      ["no frontmatter here", /missing or malformed frontmatter/],
      ["---\ncategory Fix\n---\n\nx\n", /cannot parse frontmatter line/],
      ["---\ncategory: Fix\nauthor: me\n---\n\nx\n", /unknown frontmatter field\(s\): author/],
      ["---\npr: 3\n---\n\nx\n", /missing required "category"/],
      [cs("Bogus", "x"), /unknown category "Bogus"/],
      [cs("Fix", "x", "0"), /"pr" must be a positive integer/],
      [cs("Fix", "x", "1.5"), /"pr" must be a positive integer/],
      [cs("Fix", "   ", 1), /entry body is empty/],
      [cs("Fix", "Did a thing (#5).", 5), /ends with "\(#5\)"/],
    ];
    for (const [src, re] of bad) {
      assert.throws(() => parseChangeset(src, "label.md", CATS), (err) => re.test(err.message) && err.message.startsWith("label.md"));
    }
  });

  it("parses flags into modes and reports usage errors", () => {
    assert.deepEqual(parseChangesetFlags([]), { mode: "check" });
    assert.deepEqual(parseChangesetFlags(["--add", "Fix", "two", "words", "--pr", "#9"]), {
      mode: "add",
      category: "Fix",
      text: "two words",
      pr: 9,
    });
    assert.deepEqual(parseChangesetFlags(["--release", "v1.0.0", "--date", "2026-02-28"]), {
      mode: "release",
      version: "v1.0.0",
      date: "2026-02-28",
    });
    assert.equal(parseChangesetFlags(["--add", "Fix"]).mode, "error");
    assert.match(parseChangesetFlags(["--add", "Fix", "t", "--pr"]).error, /--pr requires a value/);
    assert.match(parseChangesetFlags(["--add", "Fix", "t", "--pr", "0"]).error, /positive number/);
    assert.match(parseChangesetFlags(["--release"]).error, /usage/);
    assert.match(parseChangesetFlags(["--release", "v1]"]).error, /usage/);
    assert.match(parseChangesetFlags(["--release", "v1", "--date", "2026-02-30"]).error, /YYYY-MM-DD/);
  });
});

describe("changesets: validate", () => {
  it("passes with no directory, and with valid changesets (README.md is not one)", () => {
    const empty = tempDir();
    assert.deepEqual(runChangesets({ root: empty }), {
      ok: true,
      mode: "check",
      dir: ".changelog",
      dirExists: false,
      count: 0,
      errors: [],
      missingPr: [],
    });
    const root = tempDir();
    write(root, ".changelog/README.md", "not a changeset");
    write(root, ".changelog/a.md", cs("Fix", "x", 1));
    write(root, ".changelog/b.md", cs("Docs", "y"));
    const r = runChangesets({ root });
    assert.equal(r.ok, true);
    assert.equal(r.count, 2);
    assert.deepEqual(r.missingPr, [".changelog/b.md"]);
  });

  it("fails on a malformed changeset and names the file", () => {
    const root = tempDir();
    write(root, ".changelog/good.md", cs("Fix", "x", 1));
    write(root, ".changelog/bad.md", cs("Nope", "x", 1));
    const r = runChangesets({ root });
    assert.equal(r.ok, false);
    assert.equal(r.count, 1);
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0], /^\.changelog\/bad\.md: unknown category "Nope"/);
  });

  it("uses configured categories", () => {
    const root = tempDir();
    write(root, ".changelog/a.md", cs("Perf", "x", 1));
    assert.equal(runChangesets({ root }).ok, false);
    assert.equal(runChangesets({ root, config: { categories: ["Perf"] } }).ok, true);
  });
});

describe("changesets: --add", () => {
  it("writes a parseable changeset under a random name", () => {
    const root = tempDir();
    const r = runChangesets({ root, flags: ["--add", "Fix", "Stop the crash", "--pr", "207"], randomId: ids("abc") });
    assert.deepEqual(r, { ok: true, mode: "add", file: ".changelog/abc.md", warning: null });
    assert.equal(readFileSync(join(root, ".changelog/abc.md"), "utf8"), cs("Fix", "Stop the crash", 207));
    assert.equal(runChangesets({ root }).ok, true);
  });

  it("never overwrites: a colliding id is retried", () => {
    const root = tempDir();
    write(root, ".changelog/taken.md", "keep me");
    const r = runChangesets({ root, flags: ["--add", "Docs", "text"], randomId: ids("taken", "free") });
    assert.equal(r.file, ".changelog/free.md");
    assert.equal(readFileSync(join(root, ".changelog/taken.md"), "utf8"), "keep me");
  });

  it("warns when the text ends with a PR ref and no --pr was given", () => {
    const root = tempDir();
    const r = runChangesets({ root, flags: ["--add", "Fix", "Thing (#44)"], randomId: ids("w") });
    assert.equal(r.ok, true);
    assert.match(r.warning, /ends with "\(#44\)" and has no --pr/);
  });

  it("refuses an unknown category, a self-referencing PR and bad usage without writing", () => {
    const root = tempDir();
    const unknown = runChangesets({ root, flags: ["--add", "Nope", "x"], randomId: ids("n") });
    assert.equal(unknown.ok, false);
    assert.match(unknown.errors[0], /unknown category "Nope"/);
    const self = runChangesets({ root, flags: ["--add", "Fix", "x (#3)", "--pr", "3"], randomId: ids("s") });
    assert.equal(self.ok, false);
    const usage = runChangesets({ root, flags: ["--add"] });
    assert.deepEqual(usage, { ok: false, mode: "error", errors: ['usage: iv-gate changesets --add <Category> "<text>" [--pr <n>]'] });
    assert.deepEqual(pending(root), []);
  });
});

describe("changesets: --release", () => {
  const BASE_MD = "# Changelog\n\n## [Unreleased]\n\n## [v0.9.0] - 2026-01-01\n\n- **Fix** — Older fix (#1)\n";

  function staged() {
    const root = tempDir();
    write(root, "CHANGELOG.md", BASE_MD);
    write(root, ".changelog/a.md", cs("Fix", "Fix low", 10));
    write(root, ".changelog/b.md", cs("Feature", "Feature thing", 5));
    write(root, ".changelog/c.md", cs("Fix", "Fix high", 20));
    write(root, ".changelog/d.md", cs("Fix", "Fix no pr"));
    write(root, ".changelog/README.md", "about this dir");
    return root;
  }

  it("folds pending changesets after Unreleased, in category order, newest PR first, then deletes them", () => {
    const root = staged();
    const r = runChangesets({ root, flags: ["--release", "v1.0.0", "--date", "2026-02-01"] });
    assert.equal(r.ok, true);
    assert.deepEqual(r.folded, [".changelog/a.md", ".changelog/b.md", ".changelog/c.md", ".changelog/d.md"]);
    assert.deepEqual(r.missingPr, [".changelog/d.md"]);
    assert.equal(
      readFileSync(join(root, "CHANGELOG.md"), "utf8"),
      [
        "# Changelog",
        "",
        "## [Unreleased]",
        "",
        "## [v1.0.0] - 2026-02-01",
        "",
        "- **Feature** — Feature thing (#5)",
        "- **Fix** — Fix high (#20)",
        "- **Fix** — Fix low (#10)",
        "- **Fix** — Fix no pr",
        "",
        "## [v0.9.0] - 2026-01-01",
        "",
        "- **Fix** — Older fix (#1)",
        "",
      ].join("\n"),
    );
    assert.deepEqual(pending(root), ["README.md"]);
    const parsed = parseChangelog(readFileSync(join(root, "CHANGELOG.md"), "utf8"), CATS);
    assert.deepEqual(parsed[0], { date: "2026-02-01", category: "Feature", pr: 5, text: "Feature thing" });
  });

  it("is idempotent: the same version again is a no-op", () => {
    const root = staged();
    runChangesets({ root, flags: ["--release", "v1.0.0", "--date", "2026-02-01"] });
    const before = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    write(root, ".changelog/late.md", cs("Fix", "Late", 30));
    const again = runChangesets({ root, flags: ["--release", "v1.0.0", "--date", "2026-02-02"] });
    assert.equal(again.ok, true);
    assert.equal(again.already, true);
    assert.deepEqual(again.folded, []);
    assert.equal(readFileSync(join(root, "CHANGELOG.md"), "utf8"), before);
    assert.deepEqual(pending(root), ["README.md", "late.md"]);
  });

  it("refuses to fold anything while a changeset is malformed", () => {
    const root = staged();
    write(root, ".changelog/broken.md", "no frontmatter");
    const r = runChangesets({ root, flags: ["--release", "v1.0.0"] });
    assert.equal(r.ok, false);
    assert.equal(r.mode, "release");
    assert.deepEqual(r.folded, []);
    assert.match(r.errors[0], /broken\.md: missing or malformed frontmatter/);
    assert.equal(readFileSync(join(root, "CHANGELOG.md"), "utf8"), BASE_MD);
    assert.deepEqual(pending(root), ["README.md", "a.md", "b.md", "broken.md", "c.md", "d.md"]);
  });

  it("defaults the date to the injected clock and creates a changelog when absent", () => {
    const root = tempDir();
    write(root, ".changelog/a.md", cs("Docs", "Docs entry", 2));
    const r = runChangesets({ root, flags: ["--release", "v0.1.0"], now: new Date("2026-03-04T23:00:00Z") });
    assert.equal(r.date, "2026-03-04");
    assert.equal(
      readFileSync(join(root, "CHANGELOG.md"), "utf8"),
      "# Changelog\n\n## [Unreleased]\n\n## [v0.1.0] - 2026-03-04\n\n- **Docs** — Docs entry (#2)\n",
    );
  });

  it("inserts before the newest release when there is no Unreleased section", () => {
    const root = tempDir();
    write(root, "CHANGELOG.md", "# Changelog\n\n## [v1.0.0] - 2026-01-01\n\n- **Fix** — Old (#1)\n");
    write(root, ".changelog/a.md", cs("Fix", "New", 2));
    runChangesets({ root, flags: ["--release", "v1.1.0", "--date", "2026-02-01"] });
    const md = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    assert.ok(md.indexOf("## [v1.1.0]") < md.indexOf("## [v1.0.0]"));
    assert.equal(md, "# Changelog\n\n## [v1.1.0] - 2026-02-01\n\n- **Fix** — New (#2)\n\n## [v1.0.0] - 2026-01-01\n\n- **Fix** — Old (#1)\n");
  });

  it("with nothing pending, folds nothing and leaves the changelog untouched", () => {
    const root = tempDir();
    write(root, "CHANGELOG.md", BASE_MD);
    const r = runChangesets({ root, flags: ["--release", "v2.0.0"] });
    assert.equal(r.ok, true);
    assert.deepEqual(r.folded, []);
    assert.equal(r.already, undefined);
    assert.equal(readFileSync(join(root, "CHANGELOG.md"), "utf8"), BASE_MD);
  });
});
