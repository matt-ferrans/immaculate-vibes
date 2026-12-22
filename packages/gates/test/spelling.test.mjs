import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { blankMarkdownCode, buildDictionary, findSpellings, matchCase, runSpelling, splitCamelCase } from "../lib/spelling.mjs";
import { cleanup, git, makeRepo, write } from "./helpers.mjs";

after(cleanup);

// Other-variant words are written with a "|" break so this file itself stays
// in one spelling for the repository's own spelling gate.
const b = (s) => s.replaceAll("|", "");

function repo(files) {
  const root = makeRepo();
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  git(root, ["add", "-A"]);
  return root;
}

describe("spelling: dictionary and matching", () => {
  it("expands each family to its inflections, other spelling → American", () => {
    const d = buildDictionary();
    assert.equal(d.get(b("organi|sation")), "organization");
    assert.equal(d.get(b("analy|sed")), "analyzed");
    assert.equal(d.get(b("colo|urful")), "colorful");
    assert.equal(d.get(b("cent|red")), "centered");
    assert.equal(d.get(b("defe|nces")), "defenses");
    assert.equal(d.get(b("cance|lled")), "canceled");
    assert.equal(d.get("advise"), undefined);
  });

  it("inverts for the British variant and skips the nse family there", () => {
    const d = buildDictionary({ variant: "british" });
    assert.equal(d.get("color"), b("colo|ur"));
    assert.equal(d.get("canceled"), b("cance|lled"));
    assert.equal(d.get("defense"), undefined);
  });

  it("accepts custom families and pairs, and rejects malformed ones", () => {
    const d = buildDictionary({ builtins: false, families: { ize: ["itemize"], pairs: { grey: "gray" } } });
    assert.equal(d.get(b("itemi|sed")), "itemized");
    assert.equal(d.get("grey"), "gray");
    assert.equal(d.get(b("colo|ur")), undefined);
    assert.throws(() => buildDictionary({ families: { ize: ["color"] } }), /must end with "ize"/);
    assert.throws(() => buildDictionary({ families: { bogus: [] } }), /unknown family/);
    assert.throws(() => buildDictionary({ variant: "canadian" }), /variant must be/);
  });

  it("splits identifiers, keeps case in suggestions and handles the un- prefix", () => {
    assert.deepEqual(splitCamelCase("HTTPServerName"), [
      { text: "HTTP", offset: 0 },
      { text: "Server", offset: 4 },
      { text: "Name", offset: 10 },
    ]);
    assert.equal(matchCase(b("COLO|UR"), "color"), "COLOR");
    assert.equal(matchCase(b("Colo|ur"), "color"), "Color");
    const found = findSpellings(`x = ${b("normali|seCountry")};\n${b("un|organi|sed")} ${b("COLO|UR")}`, {
      dictionary: buildDictionary(),
    });
    assert.deepEqual(found, [
      { line: 1, column: 5, found: b("normali|se"), suggestion: "normalize" },
      { line: 2, column: 1, found: b("un|organi|sed"), suggestion: "unorganized" },
      { line: 2, column: 13, found: b("COLO|UR"), suggestion: "COLOR" },
    ]);
  });

  it("blanks Markdown code spans and fences without moving offsets", () => {
    const md = `a \`${b("colo|ur")}\` b\n\`\`\`\n${b("colo|ur")}\n\`\`\`\n${b("colo|ur")}\n`;
    const blanked = blankMarkdownCode(md);
    assert.equal(blanked.length, md.length);
    const found = findSpellings(md, { dictionary: buildDictionary(), stripMarkdownCode: true });
    assert.deepEqual(found.map((f) => [f.line, f.column]), [[5, 1]]);
  });
});

describe("spelling gate", () => {
  it("passes a repo in one spelling, skipping excluded files", () => {
    const root = repo({
      "src/a.ts": "const color = normalize(x);\n",
      "CHANGELOG.md": `${b("colo|ur")}\n`,
      "image.png": `${b("colo|ur")}\n`,
    });
    const r = runSpelling({ root });
    assert.equal(r.ok, true);
    assert.equal(r.scanned, 1);
    assert.equal(r.variant, "american");
    assert.deepEqual(r.findings, []);
  });

  it("fails on the other variant in tracked and untracked files", () => {
    const root = repo({ "src/a.ts": `const ${b("colo|urName")} = 1;\n` });
    write(root, "docs/new.md", `The ${b("cent|re")} holds.\n`);
    const r = runSpelling({ root });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.file, f.line, f.column, f.suggestion]),
      [
        ["docs/new.md", 1, 5, "center"],
        ["src/a.ts", 1, 7, "color"],
      ],
    );
  });

  it("honors allowedRuns with a reason (including the built-in aria attribute)", () => {
    const root = repo({ "src/a.ts": `el.setAttribute("aria-${b("label|ledby")}", id); ${b("colo|urway")}\n` });
    const r = runSpelling({ root, config: { allowedRuns: [{ text: b("colo|urway"), reason: "third-party name" }] } });
    assert.equal(r.ok, true);
    assert.deepEqual(r.findings, []);
  });

  it("errors on an allowedRuns entry with no reason, a bad family, or an empty scan", () => {
    const root = repo({ "src/a.ts": "x\n" });
    const noReason = runSpelling({ root, config: { allowedRuns: [{ text: "abc" }] } });
    assert.equal(noReason.ok, false);
    assert.match(noReason.error, /need \{ text, reason \}/);
    const badFamily = runSpelling({ root, config: { families: { or: ["center"] } } });
    assert.equal(badFamily.ok, false);
    assert.match(badFamily.error, /must end with "or"/);
    const none = runSpelling({ root, config: { extensions: ["xyz"] } });
    assert.equal(none.ok, false);
    assert.match(none.error, /scanned no files/);
  });

  it("skips a file over maxFileBytes and lists it", () => {
    const root = repo({ "src/big.ts": `${b("colo|ur")} `.repeat(20), "src/a.ts": "ok\n" });
    const r = runSpelling({ root, config: { maxFileBytes: 50 } });
    assert.equal(r.ok, true);
    assert.deepEqual(r.skipped, [{ file: "src/big.ts", reason: "larger than 50 bytes" }]);
  });
});
