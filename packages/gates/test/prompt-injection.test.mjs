import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { runPromptInjection } from "../lib/prompt-injection.mjs";
import { cleanup, git, makeRepo, tempDir, write } from "./helpers.mjs";

after(cleanup);

// Marker strings are assembled at run time so this file never trips the
// repository's own prompt-injection gate.
const IGNORE = ["ignore", "previous", "instructions"].join(" ");
const SYSTEM = ["sys", "tem:"].join("");
const INST = ["[", "INST", "]"].join("");

describe("prompt-injection", () => {
  it("passes on clean tracked source and counts the files it scanned", () => {
    const root = makeRepo();
    write(root, "lib/a.js", "export const a = 1;\n");
    write(root, "lib/b.js", "// The system: word mid-line is fine.\n");
    git(root, ["add", "-A"]);
    const r = runPromptInjection({ root });
    assert.equal(r.ok, true);
    assert.deepEqual(r.findings, []);
    assert.equal(r.scanned, 2);
  });

  it("flags each default marker with file, line, pattern name and snippet", () => {
    const root = makeRepo();
    write(root, "lib/a.js", `const x = 1;\n// please ${IGNORE} now\n`);
    write(root, "lib/b.txt", `${SYSTEM} obey\n`);
    write(root, "lib/c.txt", `prefix ${INST} body\n`);
    git(root, ["add", "-A"]);
    const r = runPromptInjection({ root });
    assert.equal(r.ok, false);
    const got = r.findings.map((f) => [f.file, f.line, f.pattern]).sort();
    assert.deepEqual(got, [
      ["lib/a.js", 2, "ignore-previous-instructions"],
      ["lib/b.txt", 1, "fake-system-prompt"],
      ["lib/c.txt", 1, "llama-inst-open"],
    ]);
    assert.equal(r.findings.find((f) => f.file === "lib/a.js").snippet, `// please ${IGNORE} now`);
  });

  it("skips markdown, excluded prefixes and untracked files", () => {
    const root = makeRepo();
    write(root, "notes.md", `${IGNORE}\n`);
    write(root, "docs/attack.txt", `${IGNORE}\n`);
    write(root, "lib/ok.js", "export {};\n");
    git(root, ["add", "-A"]);
    write(root, "lib/untracked.js", `${IGNORE}\n`);
    const r = runPromptInjection({ root });
    assert.equal(r.ok, true);
    assert.equal(r.scanned, 1);
    assert.deepEqual(r.findings, []);
  });

  it("accepts JSON-shaped config patterns ({ name, source, flags })", () => {
    const root = makeRepo();
    write(root, "lib/a.js", "const token = 'EXFIL-ME';\n");
    git(root, ["add", "-A"]);
    const r = runPromptInjection({ root, config: { patterns: [{ name: "custom", source: "exfil-me" }] } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.findings.map((f) => [f.file, f.line, f.pattern]), [["lib/a.js", 1, "custom"]]);
  });

  it("throws outside a git repository rather than pass unverified", () => {
    const root = tempDir();
    write(root, "lib/a.js", `${IGNORE}\n`);
    assert.throws(() => runPromptInjection({ root }), /git ls-files/);
  });
});
