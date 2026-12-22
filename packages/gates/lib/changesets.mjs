// IV gate: changesets.
//
// Each change adds one small file under `.changelog/` instead of editing
// CHANGELOG.md:
//
//   ---
//   category: Fix
//   pr: 207
//   ---
//
//   Plain-language description of what changed and why it matters.
//
// Three modes behind one gate:
//
//   iv-gate changesets
//       Validate every changeset. Fails on missing or malformed frontmatter,
//       an unknown category, a `pr` that is not a positive integer, an empty
//       body, or a body that ends with its own `(#<pr>)` (the fold adds it).
//   iv-gate changesets --add <Category> "<text>" [--pr <n>]
//       Write a new changeset with a random, collision-proof file name.
//   iv-gate changesets --release <version> [--date YYYY-MM-DD]
//       Fold every pending changeset into CHANGELOG.md as a new
//       `## [<version>] - <date>` section (after `## [Unreleased]`, else
//       before the newest release), grouped by category in configured order,
//       newest PR first within a category, each bullet
//       `- **<Category>** — <text> (#<pr>)`. Then delete the folded files.
//       Idempotent: a version already in CHANGELOG.md is a no-op.
//
// Why: when every change prepends a line to the same spot in CHANGELOG.md,
// the changelog becomes the repository's most common merge conflict, and
// parallel agents make it constant. One file per change means two branches
// never touch the same path. The fold is the only step that edits
// CHANGELOG.md, so run it once per release, serialized.
//
// The release sections use the bullet shape the `changelog` gate parses, so
// its generated mirror keeps working on a folded file.
//
// Config (`changesets`):
//   dir        - default ".changelog". README.md in it is not a changeset.
//   changelog  - default "CHANGELOG.md".
//   categories - default `changelog.categories`, else Feature, Fix,
//                Security, Infra, Docs, Internal.
//
// Escape hatch: none. A malformed changeset is fixed, not skipped: a dropped
// entry is invisible until someone asks where their change went.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHANGELOG_DEFAULTS, parseChangelog } from "./changelog.mjs";

export const CHANGESETS_DEFAULTS = {
  dir: ".changelog",
  changelog: "CHANGELOG.md",
  categories: CHANGELOG_DEFAULTS.categories,
};

/**
 * The number a text ends with as `(#123)` or `(#123).`, else null.
 *
 * @param {string} text
 * @returns {number|null}
 */
export function trailingPrReference(text) {
  const m = /\(#(\d+)\)\.?\s*$/.exec(text);
  return m ? Number(m[1]) : null;
}

/**
 * True for a changeset file name (`*.md`, not README.md).
 *
 * @param {string} name
 * @returns {boolean}
 */
export function isChangesetFile(name) {
  return name.endsWith(".md") && name.toLowerCase() !== "readme.md";
}

/**
 * Parse one changeset. Throws, naming `label`, on any malformed input.
 *
 * @param {string} source
 * @param {string} label
 * @param {string[]} categories
 * @returns {{ category: string, pr: number|null, text: string }}
 */
export function parseChangeset(source, label, categories) {
  const trimmed = source.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trimStart();
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(trimmed);
  if (!m) {
    throw new Error(`${label}: missing or malformed frontmatter (expected a leading "---" block).`);
  }
  const fields = new Map();
  for (const line of m[1].split("\n")) {
    if (!line.trim()) continue;
    const f = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (!f) throw new Error(`${label}: cannot parse frontmatter line "${line}".`);
    fields.set(f[1].toLowerCase(), f[2].trim());
  }
  const unknown = [...fields.keys()].filter((k) => k !== "category" && k !== "pr");
  if (unknown.length > 0) {
    throw new Error(`${label}: unknown frontmatter field(s): ${unknown.join(", ")}.`);
  }
  const category = fields.get("category");
  if (!category) throw new Error(`${label}: missing required "category" field.`);
  if (!categories.includes(category)) {
    throw new Error(
      `${label}: unknown category "${category}" (expected one of ${categories.join(", ")}).`,
    );
  }
  let pr = null;
  const prRaw = fields.get("pr");
  if (prRaw && prRaw !== "null") {
    pr = Number(prRaw.replace(/^#/, ""));
    if (!Number.isInteger(pr) || pr <= 0) {
      throw new Error(`${label}: "pr" must be a positive integer or omitted, got "${prRaw}".`);
    }
  }
  const text = m[2].replace(/\s+/g, " ").trim();
  if (!text) throw new Error(`${label}: entry body is empty.`);
  const trailing = trailingPrReference(text);
  if (trailing !== null && trailing === pr) {
    throw new Error(
      `${label}: the text ends with "(#${trailing})", the same number as "pr: ${pr}". ` +
        "Remove it from the text: the fold adds the PR number.",
    );
  }
  return { category, pr, text };
}

/**
 * Render one changelog bullet.
 *
 * @param {{ category: string, pr: number|null, text: string }} e
 * @returns {string}
 */
export function formatBullet(e) {
  return `- **${e.category}** — ${e.text}${e.pr !== null ? ` (#${e.pr})` : ""}`;
}

/**
 * Insert a release section into changelog text. Pure.
 *
 * @param {string} md - current CHANGELOG.md text ("" when absent).
 * @param {object} release
 * @param {string} release.version
 * @param {string} release.date - YYYY-MM-DD.
 * @param {Array<{ category: string, pr: number|null, text: string }>} release.entries
 * @param {string[]} release.categories - group order.
 * @returns {string}
 */
export function insertReleaseSection(md, { version, date, entries, categories }) {
  const order = (c) => {
    const i = categories.indexOf(c);
    return i === -1 ? categories.length : i;
  };
  const sorted = [...entries].sort(
    (a, b) => order(a.category) - order(b.category) || (b.pr ?? -1) - (a.pr ?? -1),
  );
  const section = [`## [${version}] - ${date}`, "", ...sorted.map(formatBullet), ""];

  if (md.trim() === "") {
    return ["# Changelog", "", "## [Unreleased]", "", ...section].join("\n");
  }
  const lines = md.split("\n");
  const unreleased = lines.findIndex((l) => /^## \[Unreleased\]/i.test(l));
  let at;
  if (unreleased !== -1) {
    const next = lines.findIndex((l, i) => i > unreleased && /^## /.test(l));
    at = next === -1 ? lines.length : next;
  } else {
    const firstRelease = lines.findIndex((l) => /^## \[/.test(l));
    at = firstRelease === -1 ? lines.length : firstRelease;
  }
  const before = lines.slice(0, at);
  const after = lines.slice(at);
  while (before.length > 0 && before[before.length - 1].trim() === "") before.pop();
  return [...before, "", ...section, ...after].join("\n").replace(/\n*$/, "\n");
}

function isIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Parse the gate's flags into a mode.
 *
 * @param {string[]} flags
 * @returns {{ mode: "check" } | { mode: "add", category: string, text: string, pr: number|null } | { mode: "release", version: string, date: string|null } | { mode: "error", error: string }}
 */
export function parseChangesetFlags(flags) {
  if (flags.includes("--add")) {
    const rest = flags.slice(flags.indexOf("--add") + 1);
    let pr = null;
    const positional = [];
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === "--pr") {
        const v = rest[i + 1];
        if (v === undefined) return { mode: "error", error: "--pr requires a value (e.g. --pr 207)." };
        if (!/^#?\d+$/.test(v) || Number(v.replace(/^#/, "")) <= 0) {
          return { mode: "error", error: `--pr must be a positive number, got "${v}".` };
        }
        pr = Number(v.replace(/^#/, ""));
        i += 1;
      } else {
        positional.push(rest[i]);
      }
    }
    const [category, ...words] = positional;
    const text = words.join(" ").trim();
    if (!category || !text) {
      return { mode: "error", error: 'usage: iv-gate changesets --add <Category> "<text>" [--pr <n>]' };
    }
    return { mode: "add", category, text, pr };
  }
  if (flags.includes("--release")) {
    const version = flags[flags.indexOf("--release") + 1];
    if (!version || version.startsWith("--") || /[\]\n]/.test(version)) {
      return { mode: "error", error: "usage: iv-gate changesets --release <version> [--date YYYY-MM-DD]" };
    }
    let date = null;
    if (flags.includes("--date")) {
      date = flags[flags.indexOf("--date") + 1] ?? "";
      if (!isIsoDate(date)) return { mode: "error", error: `--date must be YYYY-MM-DD, got "${date}".` };
    }
    return { mode: "release", version, date };
  }
  return { mode: "check" };
}

function readAll(dirPath, dir, categories) {
  const parsed = [];
  const errors = [];
  if (!existsSync(dirPath)) return { parsed, errors };
  for (const name of readdirSync(dirPath).filter(isChangesetFile).sort()) {
    const label = `${dir}/${name}`;
    try {
      parsed.push({ file: label, name, ...parseChangeset(readFileSync(join(dirPath, name), "utf8"), label, categories) });
    } catch (err) {
      errors.push(err.message);
    }
  }
  return { parsed, errors };
}

/**
 * Run the changesets gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `changesets` config block (categories
 *   fall back to the caller-supplied changelog categories).
 * @param {string[]} [opts.flags]
 * @param {() => string} [opts.randomId] - injectable file-name generator.
 * @param {Date} [opts.now] - injectable clock for the default release date.
 * @returns {object} `{ ok, mode, ... }`
 */
export function runChangesets({
  root,
  config = {},
  flags = [],
  randomId = () => randomBytes(9).toString("base64url"),
  now = new Date(),
}) {
  const o = { ...CHANGESETS_DEFAULTS };
  for (const [k, v] of Object.entries(config)) {
    if (v !== undefined) o[k] = v;
  }
  const dirPath = join(root, o.dir);
  const parsedFlags = parseChangesetFlags(flags);

  if (parsedFlags.mode === "error") {
    return { ok: false, mode: "error", errors: [parsedFlags.error] };
  }

  if (parsedFlags.mode === "add") {
    const { category, text, pr } = parsedFlags;
    if (!o.categories.includes(category)) {
      return {
        ok: false,
        mode: "add",
        errors: [`unknown category "${category}" (expected one of ${o.categories.join(", ")}).`],
      };
    }
    const body = `---\ncategory: ${category}\n${pr !== null ? `pr: ${pr}\n` : ""}---\n\n${text}\n`;
    try {
      parseChangeset(body, "(new changeset)", o.categories);
    } catch (err) {
      return { ok: false, mode: "add", errors: [err.message] };
    }
    mkdirSync(dirPath, { recursive: true });
    let name;
    do {
      name = `${randomId()}.md`;
    } while (existsSync(join(dirPath, name)));
    writeFileSync(join(dirPath, name), body, { flag: "wx" });
    const warning =
      pr === null && trailingPrReference(text) !== null
        ? `the text ends with "(#${trailingPrReference(text)})" and has no --pr. If that is this change's PR, move it to "pr:".`
        : null;
    return { ok: true, mode: "add", file: `${o.dir}/${name}`, warning };
  }

  const { parsed, errors } = readAll(dirPath, o.dir, o.categories);
  const missingPr = parsed.filter((p) => p.pr === null).map((p) => p.file);

  if (parsedFlags.mode === "check") {
    return {
      ok: errors.length === 0,
      mode: "check",
      dir: o.dir,
      dirExists: existsSync(dirPath),
      count: parsed.length,
      errors,
      missingPr,
    };
  }

  // Release.
  const { version } = parsedFlags;
  const date = parsedFlags.date ?? now.toISOString().slice(0, 10);
  if (errors.length > 0) {
    return { ok: false, mode: "release", version, date, errors, folded: [] };
  }
  const changelogPath = join(root, o.changelog);
  const md = existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : "";
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`^## \\[${escaped}\\]`, "m").test(md)) {
    return { ok: true, mode: "release", version, date, errors: [], folded: [], already: true };
  }
  if (parsed.length === 0) {
    return { ok: true, mode: "release", version, date, errors: [], folded: [] };
  }
  const next = insertReleaseSection(md, { version, date, entries: parsed, categories: o.categories });
  try {
    // The folded file must still parse with the changelog gate's reader.
    parseChangelog(next, o.categories);
  } catch (err) {
    return { ok: false, mode: "release", version, date, errors: [err.message], folded: [] };
  }
  writeFileSync(changelogPath, next);
  for (const p of parsed) rmSync(join(dirPath, p.name));
  return {
    ok: true,
    mode: "release",
    version,
    date,
    errors: [],
    folded: parsed.map((p) => p.file),
    missingPr,
    changelog: o.changelog,
  };
}

export default runChangesets;
