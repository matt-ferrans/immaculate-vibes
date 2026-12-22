import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { runBannedPatterns } from "../lib/banned-patterns.mjs";
import { cleanup, git, makeRepo, write } from "./helpers.mjs";

after(cleanup);

// Marker words are assembled so this file carries no marker of its own.
const TODO = ["TO", "DO"].join("");

function scan(files, config) {
  const root = makeRepo();
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  git(root, ["add", "-A"]);
  return runBannedPatterns({ root, config });
}

describe("banned-patterns", () => {
  it("passes clean source, including a top-level file under the source root", () => {
    const r = scan({
      "src/a.ts": "export const a = (x: string) => x;\n",
      "src/lib/b.ts": `try { run(); } catch (err) { log(err); throw err; }\n// ${TODO}(REF-12): accountable\n`,
    });
    assert.equal(r.ok, true);
    assert.equal(r.scanned, 2);
    assert.deepEqual(r.findings, []);
  });

  it("flags an empty catch block with a parameter", () => {
    const r = scan({ "src/a.ts": "try { run(); } catch (e) {}\n" });
    assert.equal(r.ok, false);
    assert.deepEqual(r.findings, [
      { file: "src/a.ts", line: 1, detail: "empty catch block swallows errors", weight: 4 },
    ]);
  });

  it("flags a catch that returns an empty value", () => {
    const r = scan({ "src/a.ts": "export function f() {\n  try { return p(); } catch (e) { return []; }\n}\n" });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.line, f.detail]),
      [[2, "catch returns empty value, silently dropping the error"]],
    );
  });

  it("flags a sentinel name fallback in value position but not in a comparison", () => {
    const r = scan({
      "src/a.ts":
        'const displayName = input.name ?? "Unknown";\nif (title === "Unknown") skip();\nconst label = "N/A";\n',
    });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.line, f.weight]),
      [
        [1, 2],
        [3, 2],
      ],
    );
  });

  it("flags an un-accountable marker in a comment", () => {
    const r = scan({ "src/a.ts": `// ${TODO}: fix later\n// ${TODO}(): empty scope\n` });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.line, f.weight]),
      [
        [1, 1],
        [2, 1],
      ],
    );
  });

  it("ignores test files, files outside the source globs, and non-TS files", () => {
    const r = scan({
      "src/a.test.ts": "try { x(); } catch (e) {}\n",
      "src/__tests__/b.ts": "try { x(); } catch (e) {}\n",
      "lib/c.ts": "try { x(); } catch (e) {}\n",
      "src/d.js": "try { x(); } catch (e) {}\n",
      "src/ok.ts": "export {};\n",
    });
    assert.equal(r.ok, true);
    assert.equal(r.scanned, 1);
  });

  it("honors sourceGlobs from config", () => {
    const r = scan({ "lib/c.ts": "try { x(); } catch (e) {}\n" }, { sourceGlobs: ["lib"] });
    assert.equal(r.ok, false);
    assert.deepEqual(r.findings.map((f) => f.file), ["lib/c.ts"]);
  });

  it(
    "flags an empty catch with no binding (`catch {}`)",
    () => {
      const r = scan({ "src/a.ts": "try { run(); } catch {}\n" });
      assert.equal(r.ok, false);
      assert.equal(r.findings.length, 1);
    },
  );

  it(
    "flags `catch { return []; }` with no binding",
    () => {
      const r = scan({ "src/a.ts": "function f() { try { return p(); } catch { return []; } }\n" });
      assert.equal(r.ok, false);
      assert.equal(r.findings.length, 1);
    },
  );

  it(
    "flags an empty catch block that spans two lines",
    () => {
      const r = scan({ "src/a.ts": "try {\n  run();\n} catch (e) {\n}\n" });
      assert.equal(r.ok, false);
      assert.equal(r.findings.length, 1);
    },
  );
});
