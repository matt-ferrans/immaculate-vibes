#!/usr/bin/env node
// iv-hook — the Immaculate Vibes Claude Code harness hooks.
//
// One CLI entry point for every hook. .claude/settings.json wires each event
// to `node "$CLAUDE_PROJECT_DIR"/node_modules/@iv/agent-hooks/bin/iv-hook.mjs <name>`
// (node directly, not npx, because some hooks run on every tool call).
//
// Usage:
//   iv-hook <hook-name>                       # hook payload JSON on stdin
//   iv-hook record-draft-hold <pr> "<reason>" # CLI, no stdin
//   iv-hook --list
//
// Exit codes (the Claude Code hook contract):
//   0 = allow / let the turn end (a PreToolUse decision may be JSON on stdout)
//   2 = block; stderr is shown to the agent as the instruction
//   1 = record-draft-hold could not record; usage errors also exit 1
//
// Design rules every hook follows:
//   - A cheap pre-filter on the raw payload runs before JSON.parse, so most
//     tool calls cost one regex test and no module load.
//   - Fail OPEN on environment problems (no git, no gh, unparseable payload
//     for a hook that only records), fail CLOSED on verdicts (a red gate, a
//     ready flip the hook cannot read).
//   - Stop hooks are no-ops unless their ledger exists.
//   - A crash in a hook is reported and exits 0, except in the ready gate,
//     which fails closed.

import { cwdOf, parsePayload, prefilterText, readStdin } from "../lib/payload.mjs";

/** Every hook: the events it is wired to, whether it fails closed on a crash, and its module. */
const HOOKS = {
  "auto-approve": { events: "PreToolUse (all tools)", load: () => import("../lib/hooks/auto-approve.mjs") },
  "block-branch-switch": { events: "PreToolUse (Bash)", load: () => import("../lib/hooks/block-branch-switch.mjs") },
  "ensure-staged-formatted": { events: "PreToolUse (Bash)", load: () => import("../lib/hooks/ensure-staged-formatted.mjs") },
  "push-gate": { events: "PreToolUse (Bash)", load: () => import("../lib/hooks/push-gate.mjs") },
  "ready-requires-heavy-gate": {
    events: "PreToolUse (Bash, *update_pull_request)",
    failClosed: true,
    load: () => import("../lib/hooks/ready-requires-heavy-gate.mjs"),
  },
  "draft-pr-track": { events: "PostToolUse (Bash, *create_pull_request, *update_pull_request)", load: () => import("../lib/hooks/draft-pr-track.mjs") },
  "draft-pr-mark-ready": { events: "PostToolUse (Bash, *update_pull_request)", load: () => import("../lib/hooks/draft-pr-mark-ready.mjs") },
  "draft-pr-ready-gate": { events: "Stop, SubagentStop", load: () => import("../lib/hooks/draft-pr-ready-gate.mjs") },
  "screenshot-track": { events: "PostToolUse (Bash, Write)", load: () => import("../lib/hooks/screenshot-track.mjs") },
  "screenshot-mark-reviewed": { events: "PostToolUse (Read)", load: () => import("../lib/hooks/screenshot-mark-reviewed.mjs") },
  "screenshot-review-gate": { events: "Stop", load: () => import("../lib/hooks/screenshot-review-gate.mjs") },
  "session-start": { events: "SessionStart", load: () => import("../lib/hooks/session-start.mjs") },
};

/** Cheap raw-payload pre-filters, kept here so a filtered call loads no hook module. */
const PREFILTERS = {
  "block-branch-switch": /checkout|switch/,
  "ensure-staged-formatted": /commit/,
  "push-gate": /push/,
  "ready-requires-heavy-gate": /update_pull_request|ready|ccr|graphql|\bapi\b/,
  "draft-pr-track": /pull_request|pulls|pr\s+create|pr\s+ready|convert_to_draft/,
  "draft-pr-mark-ready": /update_pull_request|ready/,
  "screenshot-track": /\.png/,
  "screenshot-mark-reviewed": /\.png/,
};

/** Hooks that need the iv.config `agentHooks` block. */
const NEEDS_CONFIG = new Set(["auto-approve", "push-gate", "screenshot-track", "session-start"]);

function usage(stream) {
  stream.write(`iv-hook — Immaculate Vibes Claude Code hooks

Usage:
  iv-hook <hook-name>                        (hook payload JSON on stdin)
  iv-hook record-draft-hold <pr> "<reason>"  (hold a draft PR on purpose)
  iv-hook --list

Hooks:
${Object.entries(HOOKS)
  .map(([name, h]) => `  ${name.padEnd(27)} ${h.events}`)
  .join("\n")}
`);
}

/** Write a hook result and exit with its code. */
function finish(result) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.exit);
}

async function main() {
  const args = process.argv.slice(2);
  const name = args[0];
  if (name === undefined || name === "--help" || name === "-h") {
    usage(name === undefined ? process.stderr : process.stdout);
    process.exit(name === undefined ? 1 : 0);
  }
  if (name === "--list") {
    for (const [hook, h] of Object.entries(HOOKS)) process.stdout.write(`${hook}\t${h.events}\n`);
    process.exit(0);
  }
  if (name === "record-draft-hold") {
    const mod = await import("../lib/hooks/record-draft-hold.mjs");
    finish(await mod.run({ args: args.slice(1), env: process.env }));
  }
  const hook = HOOKS[name];
  if (!hook) {
    process.stderr.write(`iv-hook: unknown hook "${name}"\n\n`);
    usage(process.stderr);
    process.exit(1);
  }

  const raw = readStdin();
  const filter = PREFILTERS[name];
  if (filter && !filter.test(prefilterText(raw))) process.exit(0);

  const payload = parsePayload(raw);
  if (payload === null) {
    if (hook.failClosed) {
      finish({ exit: 2, stdout: "", stderr: `[${name}] Could not parse the hook payload, so this call cannot be checked.\n` });
    }
    process.exit(0);
  }

  try {
    const mod = await hook.load();
    let config = {};
    if (NEEDS_CONFIG.has(name)) {
      const { loadHookConfig } = await import("../lib/config.mjs");
      config = await loadHookConfig(process.env.CLAUDE_PROJECT_DIR || cwdOf(payload));
    }
    finish(await mod.run({ payload, env: process.env, config, args: args.slice(1) }));
  } catch (err) {
    const message = `[${name}] internal error: ${err?.stack ?? err}\n`;
    if (hook.failClosed) finish({ exit: 2, stdout: "", stderr: `${message}[${name}] Failing closed: this call cannot be checked.\n` });
    finish({ exit: 0, stdout: "", stderr: `${message}[${name}] Failing open.\n` });
  }
}

main();
