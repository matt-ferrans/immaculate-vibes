// `doctor` classifications + exit codes, and `sync`'s re-emit rules.
//
// "outdated" is produced two ways: by stamping with an older version through
// the library (the realistic `npm update @iv/*` case), and by editing a file
// together with its manifest hash (IV wrote it, the current template moved).

import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { init, sha256, stampedContent, TEMPLATES } from "../lib/init.mjs";
import { cleanup, cli, manifest, tempDir, VERSION } from "./helpers.mjs";

const dirs = [];
function fresh() {
  const d = tempDir();
  dirs.push(d);
  return d;
}
after(() => dirs.forEach(cleanup));

function doctor(root) {
  const r = cli(root, ["doctor", "--json"]);
  const out = JSON.parse(r.stdout);
  const status = Object.fromEntries(out.files.map((f) => [f.dest, f.status]));
  return { code: r.code, status, out };
}

function initialized() {
  const root = fresh();
  assert.equal(cli(root, ["init"]).code, 0);
  return root;
}

const expected = (dest) => stampedContent(TEMPLATES.find((t) => t.dest === dest), VERSION);

describe("doctor", () => {
  it("reports every file ok and exits 0 right after init", () => {
    const root = initialized();
    const d = doctor(root);
    assert.equal(d.code, 0);
    assert.ok(Object.values(d.status).length > 0);
    assert.ok(Object.values(d.status).every((s) => s === "ok"), JSON.stringify(d.status));
    const human = cli(root, ["doctor"]);
    assert.equal(human.code, 0);
    assert.match(human.stdout, /All managed files are current/);
  });

  it("exits 1 without a manifest", () => {
    const root = fresh();
    const r = cli(root, ["doctor"]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /no \.iv\/manifest\.json/);
    const j = cli(root, ["doctor", "--json"]);
    assert.equal(j.code, 1);
    assert.equal(JSON.parse(j.stdout).manifestPresent, false);
  });

  it("classifies files stamped by an older version as outdated (exit 1)", () => {
    const root = fresh();
    init({ root, version: "0.0.0-older" });
    const d = doctor(root);
    assert.equal(d.code, 1);
    assert.equal(d.status["AGENTS.md"], "outdated");
    assert.equal(d.status["iv.config.mjs"], "outdated");
    // JSON files carry no version marker, so their content is unchanged: ok.
    assert.equal(d.status[".claude/settings.json"], "ok");
    const human = cli(root, ["doctor"]);
    assert.match(human.stdout, /outdated\/missing — run `immaculate-vibes sync`/);
  });

  it("classifies a file whose manifest hash matches an edited copy as outdated", () => {
    const root = initialized();
    const text = "<!-- iv:managed v0.0.0-older -->\n# old gate doc\n";
    writeFileSync(join(root, "docs/gate.md"), text);
    const m = manifest(root);
    m.files["docs/gate.md"] = { ...m.files["docs/gate.md"], sha256: sha256(text), version: "0.0.0-older" };
    writeFileSync(join(root, ".iv/manifest.json"), JSON.stringify(m, null, 2));
    const d = doctor(root);
    assert.equal(d.status["docs/gate.md"], "outdated");
    assert.equal(d.code, 1);
  });

  it("classifies a hand-edited file as locally-modified (exit 1)", () => {
    const root = initialized();
    writeFileSync(join(root, "AGENTS.md"), `${readFileSync(join(root, "AGENTS.md"), "utf8")}\nlocal note\n`);
    const d = doctor(root);
    assert.equal(d.status["AGENTS.md"], "locally-modified");
    assert.equal(d.code, 1);
    assert.match(cli(root, ["doctor"]).stdout, /locally modified/);
  });

  it("classifies a deleted file as missing (exit 1)", () => {
    const root = initialized();
    rmSync(join(root, "docs/review-rubric.md"));
    const d = doctor(root);
    assert.equal(d.status["docs/review-rubric.md"], "missing");
    assert.equal(d.code, 1);
  });

  it("classifies a template file IV never recorded as untracked, informational only (exit 0)", () => {
    const root = fresh();
    cli(root, ["init", "--tier", "core"]);
    writeFileSync(join(root, "AGENTS.md"), "# hand-written\n");
    const d = doctor(root);
    assert.equal(d.status["AGENTS.md"], "untracked");
    assert.equal(d.status["iv.config.mjs"], "ok");
    assert.equal(d.status["docs/gate.md"], undefined, "an unstamped, absent template is not listed");
    assert.equal(d.code, 0);
    assert.match(cli(root, ["doctor"]).stdout, /not IV-managed \(informational\)/);
  });
});

describe("sync", () => {
  it("exits 1 without a manifest", () => {
    const r = cli(fresh(), ["sync"]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /no \.iv\/manifest\.json/);
  });

  it("re-emits outdated and missing files, leaving the repo doctor-clean", () => {
    const root = fresh();
    init({ root, version: "0.0.0-older" });
    rmSync(join(root, "docs/gate.md"));
    const r = cli(root, ["sync"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /re-emitted\s+AGENTS\.md\s+\[outdated\]/);
    assert.match(r.stdout, /re-emitted\s+docs\/gate\.md\s+\[missing\]/);
    assert.equal(readFileSync(join(root, "AGENTS.md"), "utf8"), expected("AGENTS.md"));
    assert.equal(readFileSync(join(root, "docs/gate.md"), "utf8"), expected("docs/gate.md"));
    assert.equal(manifest(root).files["AGENTS.md"].version, VERSION);
    const d = doctor(root);
    assert.equal(d.code, 0, JSON.stringify(d.status));
  });

  it("re-creates a missing script as executable", () => {
    const root = initialized();
    rmSync(join(root, "scripts/web-setup.sh"));
    cli(root, ["sync"]);
    assert.ok((statSync(join(root, "scripts/web-setup.sh")).mode & 0o111) !== 0);
  });

  it("never clobbers a locally-modified file without --force", () => {
    const root = fresh();
    init({ root, version: "0.0.0-older" });
    const edited = "<!-- my AGENTS -->\nlocal content\n";
    writeFileSync(join(root, "AGENTS.md"), edited);
    const r = cli(root, ["sync"]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /left as-is\s+AGENTS\.md\s+\[locally-modified\]/);
    assert.match(r.stdout, /locally-modified file\(s\) left untouched/);
    assert.equal(readFileSync(join(root, "AGENTS.md"), "utf8"), edited);
    assert.equal(doctor(root).status["AGENTS.md"], "locally-modified");
  });

  it("--force overwrites a locally-modified file", () => {
    const root = initialized();
    writeFileSync(join(root, "AGENTS.md"), "mine\n");
    const r = cli(root, ["sync", "--force"]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /overwritten \(forced\)\s+AGENTS\.md/);
    assert.equal(readFileSync(join(root, "AGENTS.md"), "utf8"), expected("AGENTS.md"));
    assert.equal(doctor(root).code, 0);
  });

  it("--dry-run reports changes but writes nothing", () => {
    const root = fresh();
    init({ root, version: "0.0.0-older" });
    rmSync(join(root, "docs/gate.md"));
    const before = readFileSync(join(root, "AGENTS.md"), "utf8");
    const manifestBefore = readFileSync(join(root, ".iv/manifest.json"), "utf8");
    const r = cli(root, ["sync", "--dry-run"]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /Would sync/);
    assert.match(r.stdout, /would change/);
    assert.equal(readFileSync(join(root, "AGENTS.md"), "utf8"), before);
    assert.equal(existsSync(join(root, "docs/gate.md")), false);
    assert.equal(readFileSync(join(root, ".iv/manifest.json"), "utf8"), manifestBefore);
  });

  it("leaves untracked files alone", () => {
    const root = fresh();
    cli(root, ["init", "--tier", "core"]);
    writeFileSync(join(root, "AGENTS.md"), "# hand-written\n");
    cli(root, ["sync", "--force"]);
    assert.equal(readFileSync(join(root, "AGENTS.md"), "utf8"), "# hand-written\n");
  });
});

describe("init --force and file modes", () => {
  it(
    "restores the executable bit on a script it overwrites",
    () => {
      const root = initialized();
      chmodSync(join(root, "scripts/web-setup.sh"), 0o644);
      cli(root, ["init", "--force"]);
      assert.ok((statSync(join(root, "scripts/web-setup.sh")).mode & 0o111) !== 0);
    },
  );
});
