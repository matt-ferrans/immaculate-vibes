// PreToolUse (all tools) — answer routine calls before Claude Code prompts.
//
// What it enforces: each tool call gets one of three answers.
//   - "allow": routine work runs with no prompt: read-only tools, file edits
//     outside guard paths, read-only shell pipelines (whatever path they
//     name), git on feature branches, the package manager's scripts,
//     `iv-gate` / `iv-hook`, the repository's own scripts, routine `gh`.
//   - "ask": the hold-list, which always stops for a person, even over an
//     allow rule and in auto mode:
//       1. irreversible, outward acts: a release or publish, a PR merge or
//          close, repository create/delete, a tag push, `--allow-prod`;
//       2. writes to guard paths (`.claude/`, `.git/`, `.github/workflows/`,
//          `scripts/hooks/`, `iv.config.*`, `.mcp.json`, shell profiles), so
//          an agent steered by a prompt injection cannot loosen its own
//          guardrails, and forged gate/ledger state under `.git/iv/`;
//       3. hook bypasses (`--no-verify`, `git commit -n`, `core.hooksPath`,
//          `SKIP=`, `IV_GATE_SKIP=`, `HUSKY=0`);
//       4. data leaving the machine: `curl`/`wget` uploads, `ssh`, `scp`,
//          `rsync`, `nc`, a new git remote, a push to a URL;
//       5. config writes that run a program or repoint a tool: any
//          `git config` write, `git -c core.pager=...`, `npm config set`.
//   - no answer: anything else, including a held word that appears only
//     inside a quoted string, inline code (`node -e`, `python -c`,
//     `bash -c`), command substitution, and unknown tools or MCP servers.
//     Claude Code's normal flow decides (in auto mode, its classifier).
//
// Why: approving routine calls by hand trained people to tap "approve" on
// everything, and the allowlist in settings.json cannot express compound
// commands, MCP tools or guard paths. PreToolUse, not PermissionRequest: a
// PermissionRequest hook runs after the prompt is already shown, so remote
// and mobile clients displayed prompts the hook was about to answer.
//
// Most shell checks are text matches. Quote and glob tricks can get past
// them, so they stop accidents, not an attacker; `permissions.deny` in
// settings.json is the hard boundary, and the acts that must never run
// silently keep an exact `ask` rule there too.
//
// Exit codes: always 0. The decision is JSON on stdout; no output means no
// answer. A crash, bad input, or any non-PreToolUse event answers nothing,
// which falls back to the allow/ask/deny rules in settings.json.
//
// Escape hatch: answer the prompt. To extend, set iv.config
// `agentHooks.autoApprove`:
//   allow       - regexes; a shell segment matching one is routine
//   hold        - regexes; a command matching one is held ("ask")
//   mcpPrefixes - MCP tool prefixes whose tools may be approved
//                 (default ["mcp__github__"]; held tools stay held)
//   guardPaths  - extra regexes for guard paths (matched on a lowercased,
//                 normalized path)

import { posix } from "node:path";
import { decision, pass } from "../payload.mjs";
import { toRegExps } from "../config.mjs";
import {
  gitCall,
  hasExpansion,
  isGhWord,
  parseGhApi,
  programName,
  programOf,
  redirectTargets,
  runsHiddenText,
  splitCommand,
  unquoted,
  withoutRedirects,
} from "../shell.mjs";


/** One shell segment: text up to the next `;`, `&`, `|` or newline. */
const SEG = "[^;&|\\n]*";

/** Bash that always stops for a human. */
const HELD_COMMANDS = [
  // A release or publish, by any entry point.
  /\b(npm|pnpm|yarn)\s+(run(-script)?\s+)?release\b/,
  /\b(npm|pnpm|yarn)\s+publish\b/,
  /(^|[;&|(\n])\s*(\S*\/)?scripts\/release\/|\b(tsx|node|bash|sh)\s+(\S*\/)?scripts\/release\//,
  // `gh` takes global flags before the subcommand: `gh -R o/r pr merge 1`.
  new RegExp(
    `\\bgh\\b${SEG}\\b(pr\\s+(merge|close)|workflow\\s+run|release\\s+(create|delete|edit|upload)|repo\\s+(create|delete|fork|edit|rename|archive)|(secret|variable)\\s+(set|delete|remove)|(issue|label)\\s+delete)\\b`,
  ),
  /--allow-prod\b/,
  // Ways to skip or remove the fail-closed git hooks and gates.
  /--no-verify\b/,
  new RegExp(`\\bgit\\b${SEG}\\bcommit\\b${SEG}\\s-[a-zA-Z]*n[a-zA-Z]*(\\s|$)`),
  /\bcore\.hookspath\b/i,
  /\bpre-commit\s+uninstall\b/,
  /(^|[\s;&|(])(SKIP|IV_GATE_SKIP|HUSKY)=/,
  // A one-shot git setting that runs a program or repoints a push.
  /\bgit\b[^;&|\n]*\s-c\s*["']?(core\.(fsmonitor|pager|sshcommand|editor|askpass)|diff\.external|filter\.|alias\.|remote\.|credential\.|include)/i,
  /\bGIT_CONFIG_(COUNT|KEY_|VALUE_|PARAMETERS|GLOBAL|SYSTEM)|--config-env\b/,
  // A package-manager setting can repoint the registry.
  /\b(npm|pnpm|yarn)\s+((config|c)\s+(set|edit|delete)|set)\b/,
  // A tag push, a new remote, or a push to a URL.
  new RegExp(`\\bgit\\b${SEG}\\bpush\\b${SEG}(\\sv\\d|refs\\/tags|\\s(https?:|ssh:|git@))`),
  new RegExp(`\\bgit\\b${SEG}\\bremote\\s+(add|set-url)\\b`),
  // Data sent out by curl or wget. Short flags are case-sensitive: -d uploads.
  new RegExp(`\\bcurl\\b${SEG}\\s-[a-zA-Z]*[dFT]`),
  new RegExp(
    `\\bcurl\\b${SEG}\\s(--data\\S*|--form\\S*|--json|--upload-file|(-X|--request)\\s*["']?(POST|PUT|PATCH|DELETE))(\\s|=|$)`,
    "i",
  ),
  new RegExp(`\\bwget\\b${SEG}\\s--(post-data|post-file|body-data|body-file|method)\\b`),
  // Remote shells and raw transfers.
  /(^|[\s;&|(/])(nc|ncat|netcat|ssh|scp|sftp|rsync|ftp|telnet)(\s|$)/,
];

/** Gate and ledger state the hooks trust; a command that names it could forge a pass. */
const STATE_STORE = /\.git\/iv\/|\biv\/(gate-heavy|draft-prs|screenshots)\b/i;

/** Paths whose edit loosens or rewires the guardrails (lowercased, normalized). */
const GUARD_PATHS = [
  /(^|\/)\.(claude|git|husky|vscode|idea)(\/|$)/,
  /(^|\/)\.(claude\.json|mcp\.json|npmrc|gitconfig|pre-commit-config\.yaml)$/,
  /(^|\/)\.(bashrc|bash_profile|zshrc|zprofile|profile)$/,
  /(^|\/)\.config\/git(\/|$)/,
  /(^|\/)scripts\/hooks(\/|$)/,
  /(^|\/)\.github\/workflows(\/|$)/,
  // The hooks read their allow/hold lists from here.
  /(^|\/)iv\.config\.(mjs|js|json)$/,
];

/** Bash text that may reach a guard path. Deliberately broad: it only withholds an answer. */
const GUARD_PATH_MENTIONS = [
  /\.claude\b/i,
  /scripts\/hooks\b/i,
  /\.git\b[\s\S]*\b(hooks|config)\b/i,
  /\.(husky|mcp\.json|npmrc|gitconfig)\b/i,
  /\.pre-commit-config/i,
  /\.github\/workflows\b/i,
  /\.config\/git\b/i,
  /\biv\.config\./i,
  /(^|[\s/~'"=])\.(bashrc|bash_profile|zshrc|zprofile|profile|vscode|idea)\b/i,
];

/** Claude Code's own plan and memory files, which it writes without a prompt. */
const CLAUDE_CODE_DATA = /^(\/root|\/home\/[^/]+|\/users\/[^/]+)\/\.claude\/(plans\/|projects\/[^/]+\/memory\/)/;

/** A checkout made by `claude --worktree`: judge the path inside it. */
const WORKTREE_PREFIX = /^(.*\/)?\.claude\/worktrees\/[a-z0-9_-][a-z0-9._-]*\//;

/** MCP tools (by name suffix) that merge, delete, publish, or outlive the session. */
const HELD_TOOL_SUFFIXES = [
  "merge_pull_request",
  "enable_pr_auto_merge",
  "delete_file",
  "create_repository",
  "delete_repository",
  "fork_repository",
  "actions_run_trigger",
  "run_workflow",
  "create_release",
  "add_repo",
  "create_trigger",
  "update_trigger",
  "delete_trigger",
  "fire_trigger",
  "create_session",
  "watch_url",
];

/** Tools that exist to ask the user: answering would skip or double the question. */
const QUESTION_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"]);

/** Tools that only read or organize the agent's own work. */
const SAFE_TOOLS = new Set([
  "Read", "Grep", "Glob", "LS", "NotebookRead", "TodoWrite", "ToolSearch", "WebSearch",
  "Agent", "Task", "TaskCreate", "TaskGet", "TaskList", "TaskUpdate", "TaskOutput", "TaskStop", "Skill",
]);

/** Tools that write a file at `file_path` / `notebook_path`. */
const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** MCP tools that write files on a remote branch. */
const REMOTE_FILE_SUFFIXES = ["create_or_update_file", "push_files"];

const PROTECTED_BRANCHES = new Set(["main", "master"]);

/** Commands that only read. */
const READ_ONLY_COMMANDS = new Set([
  "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "ls", "wc", "diff", "stat", "find", "du", "df",
  "realpath", "readlink", "basename", "dirname", "echo", "printf", "pwd", "cd", "sort", "uniq", "cut",
  "tr", "nl", "jq", "true", "file", "which", "date", "uname", "whoami", "id", "env", "test", "[",
]);

/** git subcommands that only read. */
const READ_ONLY_GIT = new Set([
  "status", "diff", "log", "show", "blame", "ls-files", "ls-tree", "rev-parse", "check-ignore", "grep",
  "describe", "merge-base", "shortlog", "rev-list", "cat-file", "show-ref", "for-each-ref", "reflog",
]);

/** git subcommands routine on a feature branch (pushes and branch deletes are checked further). */
const ROUTINE_GIT = new Set([
  ...READ_ONLY_GIT, "add", "rm", "mv", "restore", "commit", "stash", "fetch", "pull", "merge", "switch",
  "checkout", "branch", "worktree", "apply", "cherry-pick", "revert", "reset", "push", "tag", "remote",
  "config", "notes", "format-patch", "am",
]);

/** `gh` subcommands that only read, as `<group> <command>`. */
const READ_ONLY_GH = new Set([
  "pr view", "pr list", "pr diff", "pr checks", "pr status", "issue view", "issue list", "run view",
  "run list", "repo view", "release view", "release list", "workflow list", "workflow view",
  "auth status", "label list", "search prs", "search issues",
]);

/** `gh` subcommands routine for an agent working a PR. */
const ROUTINE_GH = new Set([...READ_ONLY_GH, "pr create", "pr edit", "pr comment", "pr review", "issue create", "issue comment", "issue edit"]);

/** npm/pnpm/yarn subcommands routine for an agent (install of a NEW package is not). */
const ROUTINE_PM = new Set(["run", "run-script", "test", "t", "ci", "ls", "list", "view", "outdated", "audit", "explain", "why", "pkg"]);

/** True when a file path names a guard path. */
export function isGuardPath(path, extra = []) {
  const text = String(path);
  // A UNC or Windows short-name / stream path can name a file without spelling it.
  if (/^[\\/]{2}/.test(text) || /(^|[\\/])[^\\/]*~\d/.test(text) || text.replace(/^[A-Za-z]:[\\/]/, "").includes(":")) {
    return true;
  }
  const normalized = posix.normalize(text.replace(/\\/g, "/")).toLowerCase();
  if (CLAUDE_CODE_DATA.test(normalized)) return false;
  const patterns = [...GUARD_PATHS, ...extra];
  if (!patterns.some((re) => re.test(normalized))) return false;
  // Inside a `claude --worktree` checkout, judge the path relative to it.
  if (WORKTREE_PREFIX.test(normalized)) {
    return patterns.some((re) => re.test(normalized.replace(WORKTREE_PREFIX, "/")));
  }
  return true;
}

/** True when the arguments after `git config` write a setting. */
function configWrites(args) {
  if (args.some((a) => /^--(get|list)|^-l$/.test(a))) {
    return args.some((a) => /^--(add|unset|replace|rename|remove|edit)|^-e$/.test(a));
  }
  return args.filter((a) => !a.startsWith("-")).length !== 1 || args.some((a) => a.startsWith("-"));
}

/** True when any segment writes git config. */
function writesGitConfig(cmd) {
  return splitCommand(cmd).some((seg) => {
    const call = gitCall(seg);
    return call !== null && call.sub === "config" && configWrites(call.args);
  });
}

/** The `<group> <command>` of a gh call, skipping `-R repo`. */
function ghSub(args) {
  const sub = args.filter((a, i) => !a.startsWith("-") && !/^-(R|-repo)$/.test(args[i - 1] ?? ""));
  return `${sub[0]} ${sub[1]}`;
}

/** True for a segment that only reads. Flags are checked on the word the program receives. */
function isReadOnlySegment(segment) {
  const { words } = programOf(segment);
  if (words.length === 0) return true;
  if (words.some((w) => w.glob && !/^(\.?[A-Za-z0-9_@%+,:][^*?[]*\/|--[A-Za-z-]+=)/.test(w.raw))) return false;
  if (words.some((w) => /\{[^}]*,[^}]*\}/.test(w.raw))) return false;
  const name = programName(words[0]);
  const args = words.slice(1).map((w) => w.text);
  if (name === "sed") {
    const m = /^sed\s+(-[nEr]+\s+)*(['"]?)(\d+|\$)(,(\d+|\$))?p\2(\s+(?<files>.*))?$/.exec(["sed", ...args].join(" "));
    return m !== null && (m.groups?.files ?? "").split(/\s+/).every((f) => !f.startsWith("-"));
  }
  if (name === "gh") return READ_ONLY_GH.has(ghSub(args));
  if (name === "git") {
    const call = gitCall(segment);
    if (call === null || call.configs.length > 0) return false;
    if (call.sub === "config") return !configWrites(call.args);
    if (call.sub === "grep" && call.args.some((a) => /^-[a-zA-Z]*O|^--op/.test(a))) return false;
    return READ_ONLY_GIT.has(call.sub) && !call.args.some((a) => a.startsWith("--ou"));
  }
  if (!READ_ONLY_COMMANDS.has(name)) return false;
  switch (name) {
    case "find":
      return !args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fls)/.test(a));
    case "uniq":
      return args.filter((a) => !a.startsWith("-")).length <= 1;
    case "sort":
      return !args.some((a) => /^-[a-zA-Z]*[oT]|^--[ot]/.test(a));
    case "rg":
      return !args.some((a) => a.startsWith("--pre"));
    case "printf":
      return !args.some((a) => a.startsWith("-v"));
    case "env":
      return args.length === 0;
    default:
      return true;
  }
}

/** True when every segment only reads and nothing is redirected into a file. */
function isReadOnlyPipeline(cmd) {
  const bare = cmd.replace(/\d?>\s*\/dev\/null|\d?>&\d/g, "");
  if (/[<>`]|\$\(/.test(bare)) return false;
  return splitCommand(bare).every(isReadOnlySegment);
}

/** Inline code the command text does not show as a file. */
const OPAQUE_CODE = [
  /(^|[;&|(\s])(node|bun|deno)\s+(\S+\s+)*?(-e|--eval|-p|--print|--input-type)\b/,
  /(^|[;&|(\s])(perl|ruby|php)\s/,
  /(^|[;&|(\s])(bash|sh|zsh|dash)\s+(-\w*c|-s)\b/,
  /(^|[;&|(\s])(python\d*(\.\d+)?|pypy\d*)\s+(-\w*c|-)(\s|$)/,
  /(^|[;&|(\s])(eval|source|\.)\s/,
  /\|\s*(sudo\s+)?(ba|z|da)?sh\b/,
  /(^|[;&|(\s])(npx|pnpx|bunx)\s+(--yes|-y)\b/,
];

/** True when a git push is a routine feature-branch push (deny rules catch the rest). */
function isRoutinePush(args) {
  if (args.some((a) => /^--(force|force-with-lease|force-if-includes|mirror|delete|tags|prune|no-verify|all)(=|$)/.test(a))) {
    return false;
  }
  // Short flags may be clustered (`-fu`): any cluster holding f (force) or
  // d (delete) is not routine.
  if (args.some((a) => /^-[A-Za-z]+$/.test(a) && /[fd]/.test(a.slice(1)))) return false;
  const refs = args.filter((a) => !a.startsWith("-")).slice(1);
  return refs.every((r) => {
    // `+src:dst` forces; `:dst` (empty source) deletes the remote branch.
    if (r.startsWith("+") || r.startsWith(":")) return false;
    const dest = r.includes(":") ? r.slice(r.lastIndexOf(":") + 1) : r;
    const branch = dest.replace(/^refs\/heads\//, "");
    return !PROTECTED_BRANCHES.has(branch) && !dest.startsWith("refs/tags/");
  });
}

/** True for one segment of routine work. */
function isRoutineSegment(segment, allow) {
  const text = segment.map((w) => w.raw).join(" ");
  if (allow.some((re) => re.test(text))) return true;
  if (isReadOnlySegment(segment)) return true;
  const { words } = programOf(segment);
  if (words.length === 0) return true;
  const args = withoutRedirects(words.slice(1));
  // A variable in a write command's arguments can name any path.
  if (args.some((w) => hasExpansion(w.raw))) return false;
  const name = programName(words[0]);
  const a = args.map((w) => w.text);
  switch (name) {
    case "git": {
      const call = gitCall(segment);
      if (call === null || call.configs.length > 0 || !ROUTINE_GIT.has(call.sub)) return false;
      if (call.sub === "push") return isRoutinePush(call.args);
      if (call.sub === "branch") {
        // Deleting or force-moving a branch is not routine, clustered (`-Df`) or not.
        return !call.args.some(
          (x) => /^--(delete|force)$/.test(x) || (/^-[A-Za-z]+$/.test(x) && /[dDfM]/.test(x.slice(1))),
        );
      }
      if (call.sub === "reset") return !call.args.some((x) => /^--(hard|merge|keep)$/.test(x));
      // Listing tags only; creating one is a release step.
      if (call.sub === "tag") return call.args.length === 0 || call.args.some((x) => x === "-l" || x === "--list");
      if (call.sub === "remote") return call.args.length === 0 || call.args[0] === "-v" || call.args[0] === "get-url" || call.args[0] === "show";
      if (call.sub === "config") return !configWrites(call.args);
      return true;
    }
    case "npm":
    case "pnpm":
    case "yarn":
      if (a[0] === "install" || a[0] === "i" || a[0] === "add") return a.filter((x) => !x.startsWith("-")).length === 1;
      if (a[0] === "exec") return /^iv-(gate|hook)$/.test(a.find((x, i) => i > 0 && !x.startsWith("-")) ?? "");
      return ROUTINE_PM.has(a[0] ?? "");
    case "npx":
      return /^(iv-gate|iv-hook|prettier|eslint|tsc|vitest|playwright)$/.test(a.find((x) => !x.startsWith("-")) ?? "");
    case "iv-gate":
    case "iv-hook":
      return true;
    case "node":
      // A script file, never inline code (OPAQUE_CODE withholds those first).
      return a.length > 0 && !a[0].startsWith("-");
    case "bash":
    case "sh":
      return a.length > 0 && /^(\.\/)?scripts\//.test(a[0]);
    case "gh":
      return isGhWord(words[0]) && ROUTINE_GH.has(ghSub(a));
    case "mkdir":
    case "touch":
    case "cp":
    case "mv":
    case "ln":
    case "rm":
    case "rmdir":
    case "chmod":
      // Within the working tree: no absolute path, home path, or parent climb.
      return a.filter((x) => !x.startsWith("-")).every((x) => !/^(\/|~)|(^|\/)\.\.(\/|$)/.test(x));
    default:
      // The repository's own scripts, run by path.
      return /^(\.\/)?scripts\//.test(words[0].text);
  }
}

/** A `gh api` call that only reads (GET with no fields and no input). */
function isReadOnlyGhApi(segment) {
  const { words } = programOf(segment);
  if (!isGhWord(words[0]) || words[1]?.text !== "api") return false;
  const req = parseGhApi(withoutRedirects(words.slice(2)).map((w) => w.text));
  return req !== null && req.method === "GET" && req.fields.length === 0 && !req.hasInput;
}

/** A quoted heredoc fed to `$(cat <<'EOF' ...)` is literal text, as for a commit message. */
function literalHeredocs(cmd) {
  return cmd.replace(/\$\(\s*cat\s+<<-?\s*(['"])(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*\)/g, "'HEREDOC'");
}

/** Decide a Bash command: "allow", "ask" or "defer". */
export function decideBash(command, { allow = [], hold = [], guardPaths = [] } = {}) {
  const cmd = literalHeredocs(command.replace(/\\\r?\n/g, " "));
  if (hold.some((re) => re.test(cmd))) return "ask";
  // A read changes nothing, whatever it names: `cat .claude/settings.json`.
  if (isReadOnlyPipeline(cmd)) return "allow";
  if (HELD_COMMANDS.some((re) => re.test(cmd))) {
    return HELD_COMMANDS.some((re) => re.test(unquoted(cmd))) ? "ask" : "defer";
  }
  // Quotes and backslashes can splice a held command past the text match.
  const spliced = cmd.replace(/['"\\{},]/g, "");
  if (HELD_COMMANDS.some((re) => re.test(spliced))) return "ask";
  if (STATE_STORE.test(cmd.replace(/['"\\]/g, ""))) return "ask";
  if (writesGitConfig(cmd)) return "ask";
  if (OPAQUE_CODE.some((re) => re.test(unquoted(cmd)))) return "defer";
  if (runsHiddenText(cmd)) return "defer";
  if (GUARD_PATH_MENTIONS.some((re) => re.test(cmd))) return "defer";
  const segments = splitCommand(cmd);
  for (const seg of segments) {
    if (redirectTargets(seg).some((t) => isGuardPath(t, guardPaths) || hasExpansion(t))) return "defer";
  }
  const routine = segments.every((seg) => isReadOnlyGhApi(seg) || isRoutineSegment(seg, allow));
  return routine ? "allow" : "defer";
}

/** Decide any tool call: "allow", "ask" or "defer". */
export function decide(payload, cfg = {}) {
  const tool = String(payload?.tool_name ?? "");
  const input = payload?.tool_input !== null && typeof payload?.tool_input === "object" ? payload.tool_input : {};
  const allow = toRegExps(cfg.allow, "agentHooks.autoApprove.allow");
  const hold = toRegExps(cfg.hold, "agentHooks.autoApprove.hold");
  const guardPaths = toRegExps(cfg.guardPaths, "agentHooks.autoApprove.guardPaths");
  const mcpPrefixes = Array.isArray(cfg.mcpPrefixes) ? cfg.mcpPrefixes.map(String) : ["mcp__github__"];

  if (tool === "" || QUESTION_TOOLS.has(tool)) return "defer";
  if (tool.startsWith("mcp__")) {
    const name = tool.slice(tool.lastIndexOf("__") + 2);
    if (HELD_TOOL_SUFFIXES.includes(name)) return "ask";
    if (!mcpPrefixes.some((p) => tool.startsWith(p))) return "defer";
    if (name === "update_pull_request" && String(input.state ?? "").toLowerCase() === "closed") return "ask";
    if (REMOTE_FILE_SUFFIXES.includes(name)) {
      const branch = String(input.branch ?? "").replace(/^refs\/heads\//, "");
      const files = Array.isArray(input.files) ? input.files.map((f) => f?.path) : [];
      const guarded = [input.path, ...files].some((p) => p != null && isGuardPath(p, guardPaths));
      return branch === "" || PROTECTED_BRANCHES.has(branch) || guarded ? "ask" : "allow";
    }
    return "allow";
  }
  if (FILE_TOOLS.has(tool)) {
    const path = input.file_path ?? input.notebook_path ?? "";
    return isGuardPath(path, guardPaths) ? "ask" : "allow";
  }
  if (tool === "Bash") {
    if (typeof input.command !== "string") return "defer";
    return decideBash(input.command, { allow, hold, guardPaths });
  }
  return SAFE_TOOLS.has(tool) ? "allow" : "defer";
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, config: object }} ctx
 */
export async function run({ payload, config }) {
  if (payload?.hook_event_name && payload.hook_event_name !== "PreToolUse") return pass();
  const verdict = decide(payload, config?.autoApprove ?? {});
  if (verdict === "defer") return pass();
  return decision(
    verdict,
    verdict === "ask" ? "iv auto-approve: on the hold-list (needs a human)" : "iv auto-approve: routine, not on the hold-list",
  );
}
