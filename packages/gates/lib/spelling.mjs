// IV gate: spelling.
//
// Fails when a tracked text or source file uses the other spelling variant
// of a listed word: in prose, in comments, and inside code identifiers
// (camelCase, PascalCase and snake_case are split into words). The default
// variant is American, so the British form of a listed word fails the push
// and the report names the American one.
//
// Why: a codebase written by many agents drifts into two spellings, and then
// into two names for one thing — a function spelled one way, its caller
// searching for the other, a UI label that disagrees with the API field it
// shows. One spelling makes that a mechanical check instead of a review habit.
//
// How words are listed: as explicit word FAMILIES, never by a suffix rule. A
// rule like "-ise becomes -ize" cannot tell a listed verb from `advise` or
// `supervise`, which are correct as written, so it would fail correct text.
// Each family entry is written in its AMERICAN form and expands to every
// inflection; the other spelling is derived mechanically:
//
//   ize  - verbs: organize → -ise, -ised, -ising, -iser, -isable, -isation ...
//   yze  - verbs: analyze → -yse, -ysed, -ysing, -yser (never the -s form,
//          which is also the plural of the -is noun)
//   or   - nouns: color → -our, -ours, -oured, -ourful, -ourite ...
//   er   - nouns: center → -re, -res, -red, -ring
//   nse  - nouns: defense → -nce, -nces (American variant only)
//   ll   - inflections: canceled → the doubled-l form (-lled, -lling, -ller,
//          -llor, -llous)
//   pairs - { "<wrong>": "<right>" } for irregular words, used as written in
//          either variant.
//
// The built-in families are a small, generic set; add your own with config.
// The blind spot is deliberate and is the mirror of the precision: a word
// nobody listed is never flagged. A word that is also correct in the target
// variant must never be listed.
//
// Config (`spelling`):
//   variant      - "american" (default) or "british". British inverts the
//                  ize, yze, or, er and ll families; nse is skipped there,
//                  because British keeps the -se verb.
//   builtins     - include the built-in families. Default true.
//   families     - { ize, yze, or, er, nse, ll: string[], pairs: {} }, merged
//                  with the built-ins.
//   allowedRuns  - [{ text, reason }]: a whole letter run (case-insensitive,
//                  before camelCase splitting) that is never checked. For
//                  external names only (a DOM attribute, a third-party option).
//                  An entry with no reason is a config error.
//   extensions   - file extensions scanned.
//   exclude      - path globs or plain paths never scanned. Default: the
//                  lockfiles, CHANGELOG.md (the historical record keeps its
//                  text) and iv.config.* (which names the words).
//   maxFileBytes - larger tracked files are skipped and listed. Default 2 MiB.
//
// Escape hatches, for external names only: wrap the word in Markdown
// backticks (code spans and fenced blocks in .md/.mdx are skipped), or add an
// `allowedRuns` entry with a one-line reason. Never use either to keep prose
// in the other variant.

import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { listTrackedAndUntracked } from "./git-base.mjs";
import { globMatcher } from "./glob.mjs";

const BUILTIN_FAMILIES = {
  ize: `
    apologize authorize capitalize categorize centralize characterize criticize
    customize deserialize emphasize finalize generalize initialize localize
    materialize maximize memoize minimize normalize optimize organize
    parameterize prioritize randomize realize recognize sanitize serialize
    specialize stabilize standardize summarize synchronize tokenize utilize
    virtualize visualize`,
  yze: "analyze catalyze paralyze",
  or: `
    armor behavior color endeavor favor flavor harbor honor humor labor
    neighbor odor rumor savior vapor vigor`,
  er: "caliber center fiber liter luster meager saber scepter somber specter theater",
  nse: "defense license offense pretense",
  ll: `
    canceled canceling counseled counseling counselor counselors dialed dialing
    fueled fueling labeled labeling leveled leveling marveled marvelous
    modeled modeling signaled signaling totaled totaling traveled traveler
    travelers traveling`,
};

const BUILTIN_ALLOWED_RUNS = [
  { text: "labelledby", reason: "the DOM attribute aria-labelledby is spelled this way" },
];

export const SPELLING_DEFAULTS = {
  variant: "american",
  builtins: true,
  families: {},
  allowedRuns: [],
  extensions: [
    "ts", "tsx", "js", "jsx", "mjs", "cjs", "css", "scss", "md", "mdx", "sh",
    "yml", "yaml", "html", "toml", "txt", "py", "rb", "go", "rs",
  ],
  exclude: [
    "package-lock.json",
    "npm-shrinkwrap.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "CHANGELOG.md",
    "iv.config.mjs",
    "iv.config.js",
    "iv.config.json",
  ],
  maxFileBytes: 2 * 1024 * 1024,
};

function words(list) {
  if (Array.isArray(list)) return list.map((w) => w.trim().toLowerCase()).filter(Boolean);
  return String(list ?? "")
    .trim()
    .split(/\s+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
}

function requireSuffix(word, suffix, family) {
  if (!word.endsWith(suffix)) {
    throw new Error(`spelling: "${word}" in the ${family} family must end with "${suffix}"`);
  }
}

// Each expander returns [american, british] pairs.
const EXPANDERS = {
  ize(word) {
    requireSuffix(word, "ize", "ize");
    const stem = word.slice(0, -2);
    const tails = [
      "e", "es", "ed", "ing", "er", "ers", "able", "ably", "ability",
      "ation", "ations", "ational",
    ];
    return tails.map((t) => [`${stem}z${t}`, `${stem}s${t}`]);
  },
  yze(word) {
    requireSuffix(word, "yze", "yze");
    const stem = word.slice(0, -3);
    return ["e", "ed", "ing", "er", "ers"].map((t) => [`${stem}yz${t}`, `${stem}ys${t}`]);
  },
  or(word) {
    requireSuffix(word, "or", "or");
    const british = `${word.slice(0, -2)}our`;
    const tails = [
      "", "s", "ed", "ing", "er", "ers", "ful", "fully", "less", "able", "ably",
      "al", "ally", "ite", "ites", "ist", "ists", "hood", "hoods", "y",
    ];
    return tails.map((t) => [`${word}${t}`, `${british}${t}`]);
  },
  er(word) {
    requireSuffix(word, "er", "er");
    const britishStem = `${word.slice(0, -2)}r`;
    return [
      [word, `${britishStem}e`],
      [`${word}s`, `${britishStem}es`],
      [`${word}ed`, `${britishStem}ed`],
      [`${word}ing`, `${britishStem}ing`],
    ];
  },
  nse(word) {
    requireSuffix(word, "nse", "nse");
    const british = `${word.slice(0, -3)}nce`;
    return [
      [word, british],
      [`${word}s`, `${british}s`],
    ];
  },
  ll(word) {
    const british = word.replace(/l(ed|ing|er|ers|or|ors|ous)$/, "ll$1");
    if (british === word) {
      throw new Error(
        `spelling: "${word}" in the ll family must end in l + ed/ing/er/ers/or/ors/ous`,
      );
    }
    return [[word, british]];
  },
};

// Families whose British side is a word British English does not use for
// the American form's every sense, so they are never inverted.
const AMERICAN_ONLY_FAMILIES = new Set(["nse"]);

/**
 * Build the wrong → right dictionary for a variant.
 *
 * @param {object} opts
 * @param {"american"|"british"} [opts.variant]
 * @param {boolean} [opts.builtins]
 * @param {object} [opts.families] - extra families (American forms) and `pairs`.
 * @returns {Map<string, string>} lowercase wrong form → lowercase right form.
 */
export function buildDictionary({ variant = "american", builtins = true, families = {} } = {}) {
  if (variant !== "american" && variant !== "british") {
    throw new Error(`spelling: variant must be "american" or "british", got "${variant}"`);
  }
  const dict = new Map();
  for (const [family, expand] of Object.entries(EXPANDERS)) {
    if (variant === "british" && AMERICAN_ONLY_FAMILIES.has(family)) continue;
    const list = [
      ...(builtins ? words(BUILTIN_FAMILIES[family]) : []),
      ...words(families[family]),
    ];
    for (const w of list) {
      for (const [american, british] of expand(w)) {
        if (variant === "american") dict.set(british, american);
        else dict.set(american, british);
      }
    }
  }
  for (const [wrong, right] of Object.entries(families.pairs ?? {})) {
    if (!wrong || !right) throw new Error(`spelling: malformed pair "${wrong}": "${right}"`);
    dict.set(wrong.toLowerCase(), right.toLowerCase());
  }
  const unknown = Object.keys(families).filter((f) => f !== "pairs" && !EXPANDERS[f]);
  if (unknown.length > 0) {
    throw new Error(`spelling: unknown family "${unknown.join(", ")}"`);
  }
  return dict;
}

/**
 * Rewrite `right` in the letter case of `found` (lower, UPPER, Title).
 *
 * @param {string} found
 * @param {string} right
 * @returns {string}
 */
export function matchCase(found, right) {
  if (found === found.toLowerCase()) return right;
  if (found === found.toUpperCase()) return right.toUpperCase();
  if (found[0] === found[0].toUpperCase() && found.slice(1) === found.slice(1).toLowerCase()) {
    return right[0].toUpperCase() + right.slice(1);
  }
  return right;
}

/**
 * Split a letter run on camelCase / PascalCase boundaries, keeping acronyms
 * whole (`HTTPServer` → `HTTP`, `Server`).
 *
 * @param {string} run
 * @param {number} offset - offset of the run in the text.
 * @returns {Array<{ text: string, offset: number }>}
 */
export function splitCamelCase(run, offset = 0) {
  const tokens = [];
  let start = 0;
  const isLower = (c) => c === c.toLowerCase();
  const isUpper = (c) => c === c.toUpperCase();
  for (let i = 1; i < run.length; i += 1) {
    const prev = run[i - 1];
    const cur = run[i];
    const lowerToUpper = isLower(prev) && !isLower(cur);
    const acronymEnd =
      isUpper(prev) && isUpper(cur) && i + 1 < run.length && isLower(run[i + 1]) &&
      !isUpper(run[i + 1]);
    if (lowerToUpper || acronymEnd) {
      tokens.push({ text: run.slice(start, i), offset: offset + start });
      start = i;
    }
  }
  tokens.push({ text: run.slice(start), offset: offset + start });
  return tokens;
}

function blankRange(chars, from, to) {
  for (let i = from; i < to; i += 1) {
    if (chars[i] !== "\n") chars[i] = " ";
  }
}

function fenceMarker(line) {
  const m = /^[ \t]*(`{3,}|~{3,})/.exec(line);
  return m ? { ch: m[1][0], len: m[1].length } : null;
}

function backtickRuns(line) {
  const runs = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      i += 1;
      continue;
    }
    const start = i;
    while (i < line.length && line[i] === "`") i += 1;
    runs.push({ start, len: i - start });
  }
  return runs;
}

// CommonMark inline spans: a run of N backticks closes at the next run of
// exactly N. A per-length cursor keeps this linear in the number of runs.
function blankInlineSpans(chars, line, lineStart) {
  const runs = backtickRuns(line);
  const byLen = new Map();
  runs.forEach((run, index) => {
    if (!byLen.has(run.len)) byLen.set(run.len, []);
    byLen.get(run.len).push({ index, run });
  });
  const cursors = new Map();
  let index = 0;
  while (index < runs.length) {
    const open = runs[index];
    const candidates = byLen.get(open.len);
    let cursor = cursors.get(open.len) ?? 0;
    while (cursor < candidates.length && candidates[cursor].index <= index) cursor += 1;
    cursors.set(open.len, cursor);
    const close = candidates[cursor];
    if (!close) {
      index += 1;
      continue;
    }
    blankRange(chars, lineStart + open.start, lineStart + close.run.start + close.run.len);
    index = close.index + 1;
  }
}

/**
 * Blank Markdown code spans and fenced blocks, keeping every other character
 * at its offset so line/column numbers stay true. A line scanner, not a
 * regex: the obvious regexes backtrack quadratically on long backtick runs,
 * and this runs on every tracked doc on every push. An unclosed fence or
 * span blanks nothing (reporting too much is the safe direction).
 *
 * @param {string} text
 * @returns {string}
 */
export function blankMarkdownCode(text) {
  const chars = text.split("");
  const lines = text.split("\n");
  const fenced = new Array(lines.length).fill(false);
  let openLine = -1;
  let open = null;
  lines.forEach((line, i) => {
    const m = fenceMarker(line);
    if (open === null) {
      if (m) {
        open = m;
        openLine = i;
      }
      return;
    }
    if (m && m.ch === open.ch && m.len >= open.len) {
      for (let j = openLine; j <= i; j += 1) fenced[j] = true;
      open = null;
    }
  });
  let lineStart = 0;
  lines.forEach((line, i) => {
    if (fenced[i]) blankRange(chars, lineStart, lineStart + line.length);
    else blankInlineSpans(chars, line, lineStart);
    lineStart += line.length + 1;
  });
  return chars.join("");
}

function lookup(dict, lower) {
  const direct = dict.get(lower);
  if (direct !== undefined) return direct;
  // A negating `un-` never changes how the stem is spelled.
  if (lower.startsWith("un") && lower.length >= 6) {
    const stem = dict.get(lower.slice(2));
    if (stem !== undefined) return `un${stem}`;
  }
  return undefined;
}

/**
 * Find every listed wrong-variant word in `text`.
 *
 * @param {string} text
 * @param {object} opts
 * @param {Map<string, string>} opts.dictionary - from buildDictionary().
 * @param {Set<string>} [opts.allowedRuns] - lowercase whole runs to skip.
 * @param {boolean} [opts.stripMarkdownCode] - blank Markdown code first.
 * @returns {Array<{ line: number, column: number, found: string, suggestion: string }>}
 */
export function findSpellings(text, { dictionary, allowedRuns = new Set(), stripMarkdownCode = false }) {
  const scanned = stripMarkdownCode ? blankMarkdownCode(text) : text;
  const starts = [0];
  for (let i = 0; i < scanned.length; i += 1) {
    if (scanned[i] === "\n") starts.push(i + 1);
  }
  const lineOf = (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const findings = [];
  const runRe = /[A-Za-z]+/g;
  let m;
  while ((m = runRe.exec(scanned)) !== null) {
    if (allowedRuns.has(m[0].toLowerCase())) continue;
    for (const tok of splitCamelCase(m[0], m.index)) {
      const right = lookup(dictionary, tok.text.toLowerCase());
      if (right === undefined) continue;
      const li = lineOf(tok.offset);
      findings.push({
        line: li + 1,
        column: tok.offset - starts[li] + 1,
        found: tok.text,
        suggestion: matchCase(tok.text, right),
      });
    }
  }
  return findings;
}

/**
 * Run the spelling gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `spelling` config block.
 * @returns {{ ok: boolean, variant: string, scanned: number, findings: Array, skipped: Array<{file: string, reason: string}>, error?: string }}
 */
export function runSpelling({ root, config = {} }) {
  const o = { ...SPELLING_DEFAULTS, ...config };
  const base = { variant: o.variant, scanned: 0, findings: [], skipped: [] };

  let dictionary;
  try {
    dictionary = buildDictionary(o);
  } catch (err) {
    return { ok: false, ...base, error: err.message };
  }
  const allowed = [...BUILTIN_ALLOWED_RUNS, ...(o.allowedRuns ?? [])];
  const bad = allowed.filter(
    (a) => typeof a?.text !== "string" || !a.text || typeof a.reason !== "string" || !a.reason.trim(),
  );
  if (bad.length > 0) {
    return {
      ok: false,
      ...base,
      error: `spelling.allowedRuns entries need { text, reason }: ${JSON.stringify(bad)}`,
    };
  }
  const allowedRuns = new Set(allowed.map((a) => a.text.toLowerCase()));
  const extensions = new Set(o.extensions.map((e) => e.replace(/^\./, "").toLowerCase()));
  const excluded = globMatcher(o.exclude);

  for (const file of listTrackedAndUntracked(root)) {
    const ext = file.includes(".") ? file.split(".").pop().toLowerCase() : "";
    if (!extensions.has(ext) || excluded(file)) continue;
    const abs = resolve(root, file);
    let text;
    try {
      const st = statSync(abs);
      if (!st.isFile()) {
        base.skipped.push({ file, reason: "not a regular file" });
        continue;
      }
      if (st.size > o.maxFileBytes) {
        base.skipped.push({ file, reason: `larger than ${o.maxFileBytes} bytes` });
        continue;
      }
      text = readFileSync(abs, "utf8");
    } catch (err) {
      // Tracked but unreadable (deleted in the worktree, a race with a
      // checkout): name it rather than pass over it silently.
      base.skipped.push({ file, reason: err.code ?? err.message });
      continue;
    }
    base.scanned += 1;
    const stripMarkdownCode = ext === "md" || ext === "mdx";
    for (const f of findSpellings(text, { dictionary, allowedRuns, stripMarkdownCode })) {
      base.findings.push({ file, ...f });
    }
  }

  if (base.scanned === 0) {
    return {
      ok: false,
      ...base,
      error: "scanned no files — an empty scan is a false green. Check spelling.extensions and spelling.exclude.",
    };
  }
  return { ok: base.findings.length === 0, ...base };
}

export default runSpelling;
