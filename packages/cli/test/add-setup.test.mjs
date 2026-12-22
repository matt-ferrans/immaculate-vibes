// `add <recipe>` and `setup` (plan + handoff, no secret values).

import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, cli, manifest, tempDir } from "./helpers.mjs";

const dirs = [];
function fresh() {
  const d = tempDir();
  dirs.push(d);
  return d;
}
after(() => dirs.forEach(cleanup));

describe("add", () => {
  it("--list exits 0 and names every recipe; no recipe at all exits 2", () => {
    const root = fresh();
    const list = cli(root, ["add", "--list"]);
    assert.equal(list.code, 0);
    for (const name of ["pdf-gate", "railway-preview", "route-manifest"]) assert.match(list.stdout, new RegExp(name));
    assert.equal(cli(root, ["add"]).code, 2);
  });

  it("exits 2 on an unknown recipe and writes nothing", () => {
    const root = fresh();
    const r = cli(root, ["add", "no-such-recipe"]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /unknown recipe "no-such-recipe"/);
    assert.deepEqual(readdirSync(root), []);
  });

  it("stamps a recipe's files with the marker, records them, and prints follow-ups", () => {
    const root = fresh();
    const r = cli(root, ["add", "route-manifest"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /created\s+iv\.routes\.config\.mjs/);
    assert.match(r.stdout, /Next steps:/);
    assert.match(readFileSync(join(root, "iv.routes.config.mjs"), "utf8"), /^\/\/ iv:managed v/);
    assert.equal(manifest(root).files["iv.routes.config.mjs"].tier, "recipe:route-manifest");
  });

  it("adds to an existing init manifest without dropping init's entries", () => {
    const root = fresh();
    cli(root, ["init", "--tier", "core"]);
    cli(root, ["add", "railway-preview"]);
    const files = manifest(root).files;
    assert.ok(files["iv.config.mjs"]);
    assert.ok(files["railway.iv-example.json"]);
    assert.ok(files["docs/iv/preview-deployments.md"]);
    JSON.parse(readFileSync(join(root, "railway.iv-example.json"), "utf8"));
  });

  it("skips existing files on a re-run; --dry-run writes nothing", () => {
    const root = fresh();
    const dry = cli(root, ["add", "pdf-gate", "--dry-run"]);
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /Would add/);
    assert.deepEqual(readdirSync(root), []);
    cli(root, ["add", "pdf-gate"]);
    writeFileSync(join(root, "scripts/iv/pdf-e2e.sh"), "#!/bin/sh\n# mine\n");
    const again = cli(root, ["add", "pdf-gate"]);
    assert.match(again.stdout, /skipped \(exists\)\s+scripts\/iv\/pdf-e2e\.sh/);
    assert.equal(readFileSync(join(root, "scripts/iv/pdf-e2e.sh"), "utf8"), "#!/bin/sh\n# mine\n");
  });

  it(
    "keeps the shebang on line 1 of a recipe script",
    () => {
      const root = fresh();
      cli(root, ["add", "pdf-gate"]);
      assert.match(readFileSync(join(root, "scripts/iv/pdf-e2e.sh"), "utf8").split("\n")[0], /^#!/);
    },
  );

  it(
    "makes a recipe script executable",
    () => {
      const root = fresh();
      cli(root, ["add", "pdf-gate"]);
      assert.ok((statSync(join(root, "scripts/iv/pdf-e2e.sh")).mode & 0o111) !== 0);
    },
  );

  it(
    "lets doctor see drift in a recipe file",
    () => {
      const root = fresh();
      cli(root, ["add", "route-manifest"]);
      writeFileSync(join(root, "iv.routes.config.mjs"), "export default {};\n");
      const out = JSON.parse(cli(root, ["doctor", "--json"]).stdout);
      const entry = out.files.find((f) => f.dest === "iv.routes.config.mjs");
      assert.equal(entry?.status, "locally-modified");
    },
  );
});

describe("setup (plan only)", () => {
  const SECRET_VALUES = {
    JWT_SECRET: "jwt-VALUE-must-not-leak-4b1e",
    SEED_ADMIN_PASSWORD: "seedpw-VALUE-must-not-leak-77",
    DATABASE_URL: "postgres://user:dbpw-VALUE-must-not-leak@db/x",
    SENTRY_AUTH_TOKEN: "sntry-VALUE-must-not-leak-9",
    SMTP_PASSWORD: "smtp-VALUE-must-not-leak-1",
    GMAIL_OAUTH_REFRESH_TOKEN: "gmail-VALUE-must-not-leak-2",
  };

  it("--list exits 0 and names the providers", () => {
    const r = cli(fresh(), ["setup", "--list"]);
    assert.equal(r.code, 0);
    for (const id of ["secrets", "github", "railway", "sentry", "email", "coderabbit"]) assert.match(r.stdout, new RegExp(`\\b${id}\\b`));
  });

  it("writes .iv/handoff.{json,md} with metadata and never a secret value", () => {
    const root = fresh();
    const r = cli(root, ["setup"], SECRET_VALUES);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /PLAN ONLY/);
    const json = readFileSync(join(root, ".iv/handoff.json"), "utf8");
    const md = readFileSync(join(root, ".iv/handoff.md"), "utf8");
    for (const v of Object.values(SECRET_VALUES)) {
      assert.ok(!json.includes(v), `handoff.json leaks ${v}`);
      assert.ok(!md.includes(v), `handoff.md leaks ${v}`);
      assert.ok(!r.stdout.includes(v), `stdout leaks ${v}`);
    }
    const handoff = JSON.parse(json);
    assert.equal(handoff.mode, "plan-only");
    const allowed = new Set(["name", "provider", "required", "secret", "source", "destinations", "howTo"]);
    for (const v of handoff.variables) {
      for (const key of Object.keys(v)) assert.ok(allowed.has(key), `variable ${v.name} carries unexpected key ${key}`);
    }
    assert.ok(handoff.variables.some((v) => v.name === "JWT_SECRET" && v.secret === true));
    for (const vars of Object.values(handoff.routing)) {
      for (const v of vars) assert.deepEqual(Object.keys(v).sort(), ["name", "provider", "secret", "source"]);
    }
    assert.match(md, /## Manual steps/);
    assert.match(md, /- \[ \] /);
  });

  it("--services limits the plan, and an unknown service is reported, not fatal", () => {
    const root = fresh();
    const r = cli(root, ["setup", "--services", "secrets,nope", "--json"]);
    assert.equal(r.code, 0);
    const handoff = JSON.parse(r.stdout);
    assert.deepEqual(handoff.services.map((s) => s.id), ["secrets", "nope"]);
    assert.equal(handoff.services[1].error, "unknown provider");
    assert.ok(handoff.variables.every((v) => v.provider === "secrets"));
    assert.ok(existsSync(join(root, ".iv/handoff.json")));
  });
});
