// `immaculate-vibes init`: stamping, markers, re-runs, --dry-run, --tier,
// and the CLAUDE.md -> AGENTS.md symlink.

import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TEMPLATES } from "../lib/init.mjs";
import { cleanup, cli, manifest, tempDir, VERSION } from "./helpers.mjs";

const dirs = [];
function fresh() {
  const d = tempDir();
  dirs.push(d);
  return d;
}
after(() => dirs.forEach(cleanup));

const DEFAULT = TEMPLATES.filter((t) => t.tier === "core" || t.tier === "recommended");

describe("init into an empty repo", () => {
  const root = fresh();
  const r = cli(root, ["init"]);

  it("exits 0 and reports every file written", () => {
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`${DEFAULT.length} file\\(s\\) written`));
  });

  it("creates every core + recommended template, and no optional one", () => {
    for (const t of DEFAULT) assert.ok(existsSync(join(root, t.dest)), t.dest);
    assert.equal(existsSync(join(root, ".github/CODEOWNERS")), false);
  });

  it("marks every stamped file iv:managed with the package version", () => {
    for (const t of DEFAULT) {
      const text = readFileSync(join(root, t.dest), "utf8");
      assert.match(text, /iv:managed/, t.dest);
      if (t.comment !== "none") assert.ok(text.includes(`iv:managed v${VERSION}`), `${t.dest} carries the version`);
    }
  });

  it("records each file in .iv/manifest.json with its sha256 and version", () => {
    const m = manifest(root);
    assert.equal(m.version, VERSION);
    assert.deepEqual(Object.keys(m.files).sort(), DEFAULT.map((t) => t.dest).sort());
    for (const [dest, rec] of Object.entries(m.files)) {
      assert.match(rec.sha256, /^[0-9a-f]{64}$/, dest);
      assert.equal(rec.version, VERSION);
    }
  });

  it("keeps YAML frontmatter on line 1 of .claude/commands and .claude/agents files", () => {
    const files = [
      ...readdirSync(join(root, ".claude/commands")).map((f) => `.claude/commands/${f}`),
      ...readdirSync(join(root, ".claude/agents")).map((f) => `.claude/agents/${f}`),
    ];
    assert.ok(files.length >= 13);
    for (const rel of files) {
      const lines = readFileSync(join(root, rel), "utf8").split("\n");
      assert.equal(lines[0], "---", `${rel}: frontmatter must open on line 1`);
      const close = lines.indexOf("---", 1);
      assert.ok(close > 0, `${rel}: frontmatter closes`);
      assert.ok(!lines.slice(0, close).some((l) => l.includes("iv:managed")), `${rel}: no marker inside frontmatter`);
      assert.match(lines[close + 1], /^<!-- iv:managed v/, `${rel}: marker right after the frontmatter`);
    }
  });

  it("keeps the shebang on line 1 of scripts and makes them executable", () => {
    for (const rel of ["scripts/worktree-bootstrap.sh", "scripts/web-setup.sh"]) {
      const lines = readFileSync(join(root, rel), "utf8").split("\n");
      assert.match(lines[0], /^#!/, `${rel}: shebang on line 1`);
      assert.match(lines[1], /^# iv:managed v/, `${rel}: marker on line 2`);
      assert.ok((statSync(join(root, rel)).mode & 0o111) !== 0, `${rel} is executable`);
    }
  });

  it("symlinks CLAUDE.md to AGENTS.md", () => {
    assert.ok(lstatSync(join(root, "CLAUDE.md")).isSymbolicLink());
    assert.equal(readlinkSync(join(root, "CLAUDE.md")), "AGENTS.md");
    assert.equal(readFileSync(join(root, "CLAUDE.md"), "utf8"), readFileSync(join(root, "AGENTS.md"), "utf8"));
  });

  it("skips every existing file on a re-run and changes nothing", () => {
    const before = Object.fromEntries(DEFAULT.map((t) => [t.dest, readFileSync(join(root, t.dest), "utf8")]));
    const manifestBefore = readFileSync(join(root, ".iv/manifest.json"), "utf8");
    const again = cli(root, ["init"]);
    assert.equal(again.code, 0);
    assert.match(again.stdout, /0 file\(s\) written/);
    for (const t of DEFAULT) {
      assert.match(again.stdout, new RegExp(`skipped \\(exists\\)\\s+${t.dest.replace(/[.*]/g, "\\$&")}`), t.dest);
      assert.equal(readFileSync(join(root, t.dest), "utf8"), before[t.dest]);
    }
    assert.equal(readFileSync(join(root, ".iv/manifest.json"), "utf8"), manifestBefore);
    assert.match(again.stdout, /Re-run with --force/);
  });
});

describe("init safety", () => {
  it("--dry-run writes nothing", () => {
    const root = fresh();
    const r = cli(root, ["init", "--dry-run"]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /Would scaffold/);
    assert.match(r.stdout, /to write/);
    assert.deepEqual(readdirSync(root), []);
  });

  it(
    "--dry-run's plan includes the CLAUDE.md symlink a real run makes",
    () => {
      const r = cli(fresh(), ["init", "--dry-run"]);
      assert.match(r.stdout, /CLAUDE\.md/);
    },
  );

  it("never replaces an existing CLAUDE.md, even with --force", () => {
    const root = fresh();
    writeFileSync(join(root, "CLAUDE.md"), "# my own agent notes\n");
    let r = cli(root, ["init"]);
    assert.equal(r.code, 0);
    assert.equal(readFileSync(join(root, "CLAUDE.md"), "utf8"), "# my own agent notes\n");
    r = cli(root, ["init", "--force"]);
    assert.equal(r.code, 0);
    assert.ok(!lstatSync(join(root, "CLAUDE.md")).isSymbolicLink());
    assert.equal(readFileSync(join(root, "CLAUDE.md"), "utf8"), "# my own agent notes\n");
    assert.match(r.stdout, /skipped \(exists\)\s+CLAUDE\.md/);
  });

  it("--force overwrites an existing managed file", () => {
    const root = fresh();
    cli(root, ["init"]);
    writeFileSync(join(root, "docs/gate.md"), "edited\n");
    const r = cli(root, ["init", "--force"]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /overwritten\s+docs\/gate\.md/);
    assert.match(readFileSync(join(root, "docs/gate.md"), "utf8"), /iv:managed/);
  });

  it("does not overwrite a pre-existing user file without --force", () => {
    const root = fresh();
    writeFileSync(join(root, "iv.config.mjs"), "export default { mine: true };\n");
    cli(root, ["init"]);
    assert.equal(readFileSync(join(root, "iv.config.mjs"), "utf8"), "export default { mine: true };\n");
    assert.equal(manifest(root).files["iv.config.mjs"], undefined, "an unwritten file is not recorded");
  });
});

describe("init --tier", () => {
  it("core stamps only the core tier and no CLAUDE.md", () => {
    const root = fresh();
    const r = cli(root, ["init", "--tier", "core"]);
    assert.equal(r.code, 0);
    assert.ok(existsSync(join(root, "iv.config.mjs")));
    assert.equal(existsSync(join(root, "AGENTS.md")), false);
    assert.equal(existsSync(join(root, ".claude")), false);
    assert.equal(existsSync(join(root, "CLAUDE.md")), false);
    assert.deepEqual(Object.keys(manifest(root).files), TEMPLATES.filter((t) => t.tier === "core").map((t) => t.dest));
    assert.match(r.stdout, /skipped \(tier\)\s+AGENTS\.md/);
  });

  it("optional adds CODEOWNERS", () => {
    const root = fresh();
    cli(root, ["init", "--tier", "core,recommended,optional"]);
    assert.ok(existsSync(join(root, ".github/CODEOWNERS")));
    assert.match(readFileSync(join(root, ".github/CODEOWNERS"), "utf8"), /^# iv:managed v/);
  });
});

describe("CLI usage", () => {
  it("exits 2 with no command and on an unknown command; 0 on --help", () => {
    const root = fresh();
    assert.equal(cli(root, []).code, 2);
    const unknown = cli(root, ["frobnicate"]);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /unknown command "frobnicate"/);
    const help = cli(root, ["--help"]);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /immaculate-vibes init/);
  });
});
