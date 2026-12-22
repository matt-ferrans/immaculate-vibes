import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hasHeavyPass } from "../lib/heavy-pass.mjs";
import { CLI, cleanup, commitAll, makeRepo, write } from "./helpers.mjs";

after(cleanup);

function cli(root, args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (!("IV_GATE_SKIP" in extraEnv)) delete env.IV_GATE_SKIP;
  if (!("BASE_REF" in extraEnv)) delete env.BASE_REF;
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: root, env, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function project(config) {
  const root = makeRepo();
  write(root, "package.json", JSON.stringify({ name: "fixture", private: true }));
  if (config) write(root, "iv.config.json", JSON.stringify(config));
  return root;
}

const cs = (category, text, pr) => `---\ncategory: ${category}\npr: ${pr}\n---\n\n${text}\n`;

describe("iv-gate CLI: usage", () => {
  it("exits 2 with usage when given no arguments, 0 for --help", () => {
    const root = project();
    const none = cli(root, []);
    assert.equal(none.code, 2);
    assert.match(none.stdout, /Usage:/);
    const help = cli(root, ["--help"]);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /iv-gate run <tier>/);
  });

  it("--list prints every gate name and exits 0", () => {
    const r = cli(project(), ["--list"]);
    assert.equal(r.code, 0);
    const names = r.stdout.trim().split("\n");
    assert.equal(names.length, 16);
    assert.equal(names.includes("coderabbit-evaluate"), false);
    for (const n of ["doc-paths", "spelling", "changesets", "new-dependencies", "assertion-density"]) {
      assert.ok(names.includes(n), n);
    }
  });

  it("exits 2 on an unknown gate, a malformed config, or a gate that crashes", () => {
    const root = project();
    const unknown = cli(root, ["no-such-gate"]);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /unknown gate "no-such-gate"/);

    const crash = cli(root, ["changelog"]);
    assert.equal(crash.code, 2);
    assert.match(crash.stderr, /ENOENT/);

    write(root, "iv.config.json", "{ broken");
    const badConfig = cli(root, ["changesets"]);
    assert.equal(badConfig.code, 2);
    assert.match(badConfig.stderr, /iv-gate: .*JSON/);
  });
});

describe("iv-gate CLI: single gates", () => {
  it("exits 0 when clean and 1 on findings, with --json output", () => {
    const root = project({ docPaths: { targets: ["AGENTS.md"] } });
    write(root, "AGENTS.md", "See `src/real.ts`.\n");
    write(root, "src/real.ts", "export {};\n");
    const clean = cli(root, ["doc-paths"]);
    assert.equal(clean.code, 0);
    assert.match(clean.stdout, /All path references in AGENTS\.md resolve/);

    write(root, "AGENTS.md", "See `src/gone.ts`.\n");
    const dirty = cli(root, ["doc-paths", "--json"]);
    assert.equal(dirty.code, 1);
    const json = JSON.parse(dirty.stdout);
    assert.equal(json.gate, "doc-paths");
    assert.equal(json.ok, false);
    assert.deepEqual(json.findings, [{ doc: "AGENTS.md", token: "src/gone.ts", resolved: "src/gone.ts" }]);
  });

  it("changesets: validate 0/1, --add writes a file, bad usage exits 2, --release folds", () => {
    const root = project();
    assert.equal(cli(root, ["changesets"]).code, 0);

    const add = cli(root, ["changesets", "--add", "Fix", "Stop the crash", "--pr", "7"]);
    assert.equal(add.code, 0);
    const files = readdirSync(join(root, ".changelog"));
    assert.equal(files.length, 1);
    assert.equal(readFileSync(join(root, ".changelog", files[0]), "utf8"), cs("Fix", "Stop the crash", 7));

    const usage = cli(root, ["changesets", "--add", "Fix"]);
    assert.equal(usage.code, 2);
    assert.match(usage.stderr, /usage: iv-gate changesets --add/);

    write(root, ".changelog/bad.md", "no frontmatter");
    const invalid = cli(root, ["changesets"]);
    assert.equal(invalid.code, 1);
    assert.match(invalid.stderr, /1 malformed changeset/);
    const refused = cli(root, ["changesets", "--release", "v1.0.0"]);
    assert.equal(refused.code, 1);
    assert.equal(existsSync(join(root, "CHANGELOG.md")), false);

    write(root, ".changelog/bad.md", cs("Docs", "Docs entry", 8));
    const release = cli(root, ["changesets", "--release", "v1.0.0", "--date", "2026-05-01"]);
    assert.equal(release.code, 0);
    assert.match(release.stdout, /folded 2 changeset\(s\)/);
    assert.match(readFileSync(join(root, "CHANGELOG.md"), "utf8"), /## \[v1\.0\.0\] - 2026-05-01\n\n- \*\*Fix\*\* — Stop the crash \(#7\)\n- \*\*Docs\*\* — Docs entry \(#8\)/);
    assert.deepEqual(readdirSync(join(root, ".changelog")), []);
  });
});

describe("iv-gate CLI: run <tier>", () => {
  it("exits 2 with no tier name or an unknown tier", () => {
    const root = project();
    const none = cli(root, ["run"]);
    assert.equal(none.code, 2);
    assert.match(none.stderr, /`run` needs a tier name/);
    const unknown = cli(root, ["run", "nope"]);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /unknown tier "nope"/);
  });

  it("exits 0 on a passing tier, 1 on a failing one, and IV_GATE_SKIP=1 exits 0 without running", () => {
    const root = project({ tiers: { fast: ["changesets"] } });
    const pass = cli(root, ["run", "fast", "--json"]);
    assert.equal(pass.code, 0);
    const json = JSON.parse(pass.stdout);
    assert.equal(json.ok, true);
    assert.deepEqual(json.steps.map((s) => [s.name, s.exitCode]), [["changesets", 0]]);

    write(root, ".changelog/bad.md", "no frontmatter");
    const fail = cli(root, ["run", "fast"]);
    assert.equal(fail.code, 1);
    assert.match(fail.stderr, /fast tier FAILED/);

    const skipped = cli(root, ["run", "fast", "--json"], { IV_GATE_SKIP: "1" });
    assert.equal(skipped.code, 0);
    assert.equal(JSON.parse(skipped.stdout).skippedByEnv, true);
    assert.match(skipped.stderr, /IV_GATE_SKIP=1/);
  });

  it("heavy on a clean commit writes the pass record; --no-cache reruns", () => {
    const root = project({ tiers: { heavy: [{ name: "ok", cmd: "exit 0" }] } });
    const sha = commitAll(root, "init");
    const first = cli(root, ["run", "heavy", "--json"]);
    assert.equal(first.code, 0);
    assert.equal(JSON.parse(first.stdout).heavyRecord.recorded, true);
    assert.equal(hasHeavyPass(root, sha), true);

    const cached = JSON.parse(cli(root, ["run", "heavy", "--json"]).stdout);
    assert.equal(cached.cached, true);
    const forced = JSON.parse(cli(root, ["run", "heavy", "--no-cache", "--json"]).stdout);
    assert.equal(forced.cached, false);
    assert.deepEqual(forced.steps.map((s) => [s.name, s.exitCode]), [["ok", 0]]);
  });
});
