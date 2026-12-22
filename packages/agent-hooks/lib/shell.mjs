// The shell-word parse every IV hook shares.
//
// auto-approve decides whether a Bash call needs a human; push-gate,
// block-branch-switch and ensure-staged-formatted find the real `git` call in
// a compound command; the ready gate and the draft-PR ledger read `gh` calls.
// All of them read a command through these functions, so a spelling one hook
// understands (`gh pr m''erge`, `\gh`, `/usr/bin/git`) cannot mean something
// else to another.
//
// This is not a shell. It reads words, quotes and separators well enough to
// tell a command from prose. Anything it cannot read exactly is reported as
// such, and each caller decides which way to fail.

import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

/**
 * Split a command into segments of words, the way the shell does. A separator
 * (`&&`, `||`, `;`, `|`, `&`, newline) or a space inside quotes does not
 * split, and neither does the `&` or `|` of a redirect operator (`<&-`,
 * `>&2`, `>|`, `&>`), which stays in its word. Each word carries:
 *   - `raw`: the text as written, quotes included.
 *   - `text`: what the program receives, quotes and backslashes removed.
 *   - `glob`: true when an unquoted `*`, `?` or `[` may expand the word.
 */
export function splitCommand(cmd) {
  const segments = [[]];
  let raw = "";
  let text = "";
  let glob = false;
  let quote = "";
  let redirect = false;
  const endWord = () => {
    if (raw !== "") segments[segments.length - 1].push({ raw, text, glob });
    raw = "";
    text = "";
    glob = false;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    const afterRedirect = redirect;
    redirect = false;
    if (quote !== "") {
      raw += c;
      if (c === quote) {
        quote = "";
      } else if (c === "\\" && quote === '"') {
        raw += cmd[i + 1] ?? "";
        text += cmd[++i] ?? "";
      } else {
        text += c;
      }
    } else if (c === "'" || c === '"') {
      quote = c;
      raw += c;
    } else if (c === "\\") {
      raw += c + (cmd[i + 1] ?? "");
      text += cmd[++i] ?? "";
    } else if ((c === "&" || c === "|") && afterRedirect) {
      raw += c;
      text += c;
    } else if (c === "&" && cmd[i + 1] === ">") {
      endWord();
      raw = c;
      text = c;
    } else if (/[;&|\n]/.test(c)) {
      endWord();
      if ((c === "&" || c === "|") && cmd[i + 1] === c) i++;
      segments.push([]);
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      if (/[*?[]/.test(c)) glob = true;
      redirect = c === "<" || c === ">";
      raw += c;
      text += c;
    }
  }
  endWord();
  return segments.filter((words) => words.length > 0);
}

/** Every quoted string blanked, so a hold-list match finds commands, not prose. */
export function unquoted(cmd) {
  // A double-quoted `$(...)` or unescaped backtick still runs, so that
  // string stays. An escaped character outside quotes is matched first, so
  // `can\'t` does not open a quote that blanks the commands after it.
  const runs = /^"(?:\\.|[^\\`$]|\$(?!\())*(`|\$\()/;
  return cmd.replace(/\\[\s\S]|'[^']*'|"(?:[^"\\]|\\.)*"/g, (m) =>
    m[0] === "\\" || runs.test(m) ? m : "''",
  );
}

/** True when a word's raw text expands a variable: `$` outside single quotes. */
export function hasExpansion(raw) {
  return raw.replace(/'[^']*'/g, "").includes("$");
}

/** True when the command runs text it does not show: a substitution, backtick or heredoc. */
export function runsHiddenText(cmd) {
  return /`|\$\(|<\(|>\(|<</.test(cmd);
}

/** A redirect word: `>`, `2>>`, `<`, `&>`, `>&2`, `<&-`, `>|x`. Group 2 is a glued target. */
export const REDIRECT = /^(?:\d*|&)(>&|<&|>>?\|?|<>|<)(.*)$/;

/** The words of a call minus its redirects (`> out.json`, `2>/dev/null`). */
export function withoutRedirects(words) {
  const kept = [];
  for (let i = 0; i < words.length; i++) {
    const redirect = REDIRECT.exec(words[i].raw);
    if (!redirect) kept.push(words[i]);
    else if (redirect[2] === "") i++;
  }
  return kept;
}

/** The file targets of every output redirect in a segment (`> f`, `>>f`, `&> f`). */
export function redirectTargets(words) {
  const targets = [];
  for (let i = 0; i < words.length; i++) {
    const m = REDIRECT.exec(words[i].raw);
    if (!m || m[1].startsWith("<")) continue;
    const target = m[2] !== "" ? m[2] : (words[i + 1]?.text ?? "");
    if (m[1] === ">&" && /^\d*-?$/.test(target)) continue;
    targets.push(target);
  }
  return targets;
}

/** Prefix words that only change how the next word runs. */
const RUNS_NEXT = new Set(["env", "command", "builtin", "exec", "time", "nohup"]);

/** True for a shell variable assignment word: `NAME=value`. */
export function isAssignment(word) {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(word.text);
}

/**
 * The program words of a segment: leading `NAME=value` assignments and
 * `env`/`command`/`exec` prefixes removed. Returns the assignments too, so a
 * hook can read an inline `IV_GATE_SKIP=1 git push`.
 */
export function programOf(segment) {
  const assignments = [];
  let i = 0;
  while (i < segment.length) {
    const w = segment[i];
    if (isAssignment(w)) {
      assignments.push(w.text);
      i++;
    } else if (RUNS_NEXT.has(w.text)) {
      i++;
      // `env -i`, `command -p`: drop their flags too.
      while (i < segment.length && segment[i].text.startsWith("-")) i++;
    } else {
      break;
    }
  }
  return { assignments, words: segment.slice(i) };
}

/** The basename a program word runs: `/usr/bin/git` is `git`. */
export function programName(word) {
  return word ? word.text.split("/").pop() : "";
}

/** git global options that take the next word as their value. */
const GIT_VALUE_GLOBALS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);

/**
 * Read a segment as a git call: `{ dirs, configs, sub, args, assignments }`,
 * or null when the segment does not run git. `dirs` are the `-C` values in
 * order; `configs` the `-c` settings; `sub` the subcommand.
 */
export function gitCall(segment) {
  const { assignments, words } = programOf(segment);
  if (programName(words[0]) !== "git") return null;
  const dirs = [];
  const configs = [];
  let i = 1;
  while (i < words.length && words[i].text.startsWith("-")) {
    const w = words[i].text;
    const eq = w.indexOf("=");
    const flag = eq === -1 ? w : w.slice(0, eq);
    if (GIT_VALUE_GLOBALS.has(flag)) {
      const value = eq === -1 ? words[++i]?.text : w.slice(eq + 1);
      if (flag === "-C" && value !== undefined) dirs.push(value);
      if ((flag === "-c" || flag === "--config-env") && value !== undefined) configs.push(value);
    }
    i++;
  }
  const rest = withoutRedirects(words.slice(i));
  return {
    dirs,
    configs,
    sub: rest[0]?.text ?? "",
    args: rest.slice(1).map((w) => w.text),
    assignments,
  };
}

/** Resolve a `cd`/`-C` target against a directory, as the shell would. */
function resolveDir(base, target) {
  if (target === undefined || target === "" || target === "~") return homedir();
  if (target.startsWith("~/")) return resolve(homedir(), target.slice(2));
  return isAbsolute(target) ? target : resolve(base, target);
}

/**
 * Walk a command's segments left to right, tracking the directory each one
 * runs in (`cd x && git push` pushes from x). Yields `{ words, cwd }`. A `cd`
 * the walk cannot follow (`cd -`, `cd $DIR`) leaves `cwd` null from there on,
 * so a caller can fail the way it must.
 */
export function* walkSegments(cmd, cwd) {
  let current = cwd;
  for (const segment of splitCommand(cmd)) {
    const { words } = programOf(segment);
    const name = programName(words[0]);
    if (name === "cd" || name === "pushd") {
      const target = words[1]?.text;
      if (current === null || target === "-" || (words[1] && hasExpansion(words[1].raw))) current = null;
      else current = resolveDir(current, target);
      continue;
    }
    yield { words: segment, cwd: current };
  }
}

/** The directory a git call runs in: its `-C` values applied to the segment's cwd. */
export function gitDirOf(call, cwd) {
  let dir = cwd;
  for (const d of call.dirs) dir = dir === null ? null : resolveDir(dir, d);
  return dir;
}

/** True when a word runs gh: `gh`, or a path to it (`/usr/bin/gh`). */
export function isGhWord(word) {
  return word !== undefined && /(^|\/)gh$/.test(word.text);
}

/** `gh api` flags that take a value, by every spelling the hooks accept. */
export const GH_API_VALUE_FLAGS = new Map([
  ["-X", "method"],
  ["--method", "method"],
  ["-f", "raw"],
  ["--raw-field", "raw"],
  ["-F", "typed"],
  ["--field", "typed"],
  ["--input", "input"],
  ["--hostname", "hostname"],
  ["-H", "header"],
  ["--header", "header"],
  ["-q", "other"],
  ["--jq", "other"],
  ["-t", "other"],
  ["--template", "other"],
  ["-p", "other"],
  ["--preview", "other"],
  ["--cache", "other"],
]);

/** `gh api` flags that take no value and change nothing the call sends. */
export const GH_API_BOOL_FLAGS = new Set(["--paginate", "-i", "--include", "--silent", "--verbose", "--slurp"]);

/**
 * Parse the words after `gh api` into the request it sends:
 * `{ method, endpoint, fields, headers, hasInput, hasHostname }`. Returns
 * null for anything the parse does not fully understand.
 */
export function parseGhApi(args) {
  const req = { method: "", endpoint: "", fields: [], headers: [], hasInput: false, hasHostname: false };
  for (let i = 0; i < args.length; i++) {
    let flag = args[i];
    let value;
    const long = /^(--[a-z-]+)=([^]*)$/.exec(flag);
    const short = /^(-[XfFHqtp])([^]+)$/.exec(flag);
    if (long) [, flag, value] = long;
    else if (short) [, flag, value] = short;
    if (GH_API_BOOL_FLAGS.has(flag) && value === undefined) continue;
    const kind = GH_API_VALUE_FLAGS.get(flag);
    if (kind === undefined) {
      if (flag.startsWith("-") || req.endpoint !== "") return null;
      req.endpoint = flag;
      continue;
    }
    if (value === undefined) {
      if (i + 1 >= args.length) return null;
      value = args[++i];
    }
    if (kind === "method") req.method = value.toUpperCase();
    if (kind === "input") req.hasInput = true;
    if (kind === "hostname") req.hasHostname = true;
    if (kind === "header") req.headers.push(value);
    if (kind === "raw" || kind === "typed") {
      const eq = value.indexOf("=");
      if (eq <= 0) return null;
      req.fields.push({ name: value.slice(0, eq), value: value.slice(eq + 1), typed: kind === "typed" });
    }
  }
  if (req.endpoint === "") return null;
  if (req.method === "") req.method = req.fields.length > 0 || req.hasInput ? "POST" : "GET";
  return req;
}
