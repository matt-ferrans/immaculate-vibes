// Hook payload helpers shared by every `iv-hook`.
//
// Claude Code hands a hook one JSON object on stdin. These helpers read it,
// pull fields out of it whatever shape the host used, and build the result
// each hook returns to the dispatcher:
//
//   { exit: 0 | 1 | 2, stdout: string, stderr: string }
//
// exit 0 allows the call (or ends a Stop turn), exit 2 blocks it and shows
// stderr to the agent, and stdout carries a PreToolUse JSON decision when a
// hook answers one. A hook returns its verdict rather than writing it, so a
// test can call a hook's `run()` and inspect the result directly. (Shared
// helpers may still print a diagnostic to stderr, such as a ledger they
// could not write.)

import { readFileSync } from "node:fs";

/** Read all of stdin. An unreadable stdin reads as empty: the hooks then fail open. */
export function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch (err) {
    process.stderr.write(`iv-hook: could not read stdin (${err?.code ?? err}); treating it as empty.\n`);
    return "";
  }
}

/**
 * The raw payload reduced for a cheap pre-filter: quotes and backslashes
 * dropped and lowercased, so `rea''dy` or `\gh` still matches the word the
 * shell would read. Runs before any JSON.parse.
 */
export function prefilterText(raw) {
  return String(raw).replace(/['"\\]/g, "").toLowerCase();
}

/** Parse the payload, or null when it is not a JSON object. */
export function parsePayload(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`iv-hook: hook payload is not JSON (${err.message}).\n`);
    return null;
  }
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}

/**
 * Unwrap a tool response that arrived as a JSON string, a one-element array,
 * or the MCP `{content:[{type:"text",text:"…"}]}` envelope, so a field lookup
 * gets the same answer whichever shape the host produced.
 */
export function unwrap(value, depth = 0) {
  if (depth > 4 || value == null) return value;
  if (typeof value === "string") {
    const t = value.trim();
    if (!t.startsWith("{") && !t.startsWith("[")) return value;
    try {
      return unwrap(JSON.parse(t), depth + 1);
    } catch (err) {
      // A string that only looks like JSON is still a plain string value.
      void err;
      return value;
    }
  }
  if (Array.isArray(value)) return value.length === 1 ? unwrap(value[0], depth + 1) : value;
  if (typeof value === "object" && Array.isArray(value.content)) {
    const text = value.content.find((c) => c && typeof c.text === "string");
    if (text) return unwrap(text.text, depth + 1);
  }
  return value;
}

/** A dotted-path field of the payload (`tool_input.draft`), unwrapping each step. */
export function field(payload, path) {
  let cur = payload;
  for (const key of path.split(".")) {
    cur = cur == null ? undefined : unwrap(cur[key]);
  }
  return cur;
}

/** The Bash command of a payload, with line continuations joined as bash reads them. */
export function commandOf(payload) {
  const cmd = payload?.tool_input?.command;
  return typeof cmd === "string" ? cmd.replace(/\\\r?\n/g, " ") : "";
}

/** A finished Bash call's stdout, whichever shape the host sent. */
export function stdoutOf(payload) {
  const r = payload?.tool_response;
  if (typeof r === "string") return r;
  if (r && typeof r === "object") return String(r.stdout ?? r.output ?? "");
  return "";
}

/** A finished Bash call's stderr, when the host sent it separately. */
export function stderrOf(payload) {
  const r = payload?.tool_response;
  return r && typeof r === "object" ? String(r.stderr ?? "") : "";
}

/** The directory a hook should treat as the session's working directory. */
export function cwdOf(payload, env = process.env) {
  const cwd = payload?.cwd;
  if (typeof cwd === "string" && cwd !== "") return cwd;
  return env.CLAUDE_PROJECT_DIR || process.cwd();
}

/** Allow (or let the turn end), optionally with a note on stderr. */
export function pass(stderr = "") {
  return { exit: 0, stdout: "", stderr: stderr === "" || stderr.endsWith("\n") ? stderr : `${stderr}\n` };
}

/** Block, with an instruction to the agent on stderr. */
export function block(message) {
  return { exit: 2, stdout: "", stderr: message.endsWith("\n") ? message : `${message}\n` };
}

/** A PreToolUse permission decision ("allow", "ask" or "deny") as JSON on stdout. */
export function decision(permissionDecision, reason) {
  const body = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision,
      permissionDecisionReason: reason,
    },
  };
  return { exit: 0, stdout: JSON.stringify(body), stderr: "" };
}

/** Sanitize an id into one safe path segment, or "" when nothing usable is left. */
export function safeKey(id) {
  const key = String(id ?? "").replace(/[^A-Za-z0-9._-]/g, "_");
  if (key === "" || key === "." || key === ".." || /^_+$/.test(key)) return "";
  return key;
}
