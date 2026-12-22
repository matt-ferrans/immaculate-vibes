// PreToolUse (Bash, on a real `git push`) — the hard gate before a push.
//
// What it enforces: before the agent's `git push` runs, this runs the
// configured gate command in the checkout being pushed (default
// `npx iv-gate run fast`). A non-zero gate blocks the push, and the tail of
// the gate's output goes back to the agent. A push the gate refuses never
// reaches the remote; that is a harder stop than a status check someone can
// click through. `git push --dry-run` / `-n` is not gated.
//
// It reads the command's segments, so `cd ../wt && git push` and
// `git -C ../wt push` gate the worktree being pushed, not the primary
// checkout, and `echo "git push"` gates nothing.
//
// Why: a written "run the gate before you push" rule was skipped often enough
// that red pushes were the common case; each one cost a CI round-trip and a
// fix-up commit. The git pre-push hook catches the same failure, but only
// once installed in the clone; this hook works in every agent session.
//
// Exit codes: 0 allows the push; 2 blocks it, with the gate's output tail
// on stderr. Fails CLOSED on a red gate. Fails OPEN only for environment
// problems it cannot fix by blocking (a package-manager gate with no
// node_modules, a gate that cannot be spawned): the git pre-push hook is the
// backstop there.
//
// Escape hatch: IV_GATE_SKIP=1, either in Claude Code's environment or
// inline (`IV_GATE_SKIP=1 git push ...`). It passes with a warning. The
// auto-approve hook holds an inline skip for a human to approve.
//
// Config (iv.config `agentHooks.pushGate`):
//   command   - gate command, run through the shell (default "npx iv-gate run fast")
//   timeoutMs - gate timeout (default 900000, 15 minutes). Give the hook a
//               matching `timeout` (seconds) in .claude/settings.json.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { commandOf, cwdOf, pass, block } from "../payload.mjs";
import { gitCall, gitDirOf, walkSegments } from "../shell.mjs";
import { toplevel } from "../git.mjs";


export const DEFAULT_GATE_COMMAND = "npx iv-gate run fast";
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const TAIL_LINES = 40;

/** The checkouts a command pushes from, and whether any push asks to skip the gate. */
export function pushTargets(cmd, cwd) {
  const roots = [];
  let skip = false;
  for (const { words, cwd: segCwd } of walkSegments(cmd, cwd)) {
    const call = gitCall(words);
    if (call === null || call.sub !== "push") continue;
    if (call.args.some((a) => a === "--dry-run" || a === "-n")) continue;
    if (call.assignments.includes("IV_GATE_SKIP=1")) skip = true;
    roots.push(gitDirOf(call, segCwd) ?? cwd);
  }
  return { roots, skip };
}

/** The last `n` lines of text. */
function tail(text, n) {
  const lines = text.trimEnd().split("\n");
  return lines.slice(-n).join("\n");
}

/**
 * Run the hook.
 *
 * @param {{ payload: object, env: object, config: object }} ctx
 */
export async function run({ payload, env, config }) {
  const cmd = commandOf(payload);
  const { roots, skip } = pushTargets(cmd, cwdOf(payload, env));
  if (roots.length === 0) return pass();
  if (env.IV_GATE_SKIP === "1" || skip) {
    return pass("[push-gate] WARNING: IV_GATE_SKIP=1 — this push was NOT gated. Run the gate before the PR is marked ready.");
  }
  const settings = config?.pushGate ?? {};
  const gate = typeof settings.command === "string" && settings.command.trim() !== "" ? settings.command : DEFAULT_GATE_COMMAND;
  const timeout = Number.isInteger(settings.timeoutMs) ? settings.timeoutMs : DEFAULT_TIMEOUT_MS;
  const notes = [];
  for (const dir of new Set(roots)) {
    const root = toplevel(dir) ?? dir;
    if (/^\s*(npx|npm|pnpm|yarn)\b/.test(gate) && !existsSync(join(root, "node_modules"))) {
      notes.push(`[push-gate] ${root} has no node_modules, so \`${gate}\` cannot run; push NOT gated (the git pre-push hook is the backstop). Install dependencies to enable it.`);
      continue;
    }
    const r = spawnSync(gate, { cwd: root, shell: true, encoding: "utf8", timeout, env, maxBuffer: 64 * 1024 * 1024 });
    if (r.error && r.error.code !== "ETIMEDOUT") {
      notes.push(`[push-gate] could not start \`${gate}\` (${r.error.message}); push NOT gated.`);
      continue;
    }
    if (r.status === 0) {
      notes.push(`[push-gate] \`${gate}\` passed in ${root}.`);
      continue;
    }
    const why = r.error?.code === "ETIMEDOUT" ? `timed out after ${Math.round(timeout / 1000)}s` : `exited ${r.status ?? r.signal}`;
    return block(
      [
        tail(`${r.stdout ?? ""}\n${r.stderr ?? ""}`, TAIL_LINES),
        "",
        `BLOCKED: the gate \`${gate}\` ${why} in ${root} — push refused.`,
        "",
        "Fix the failures above, re-run the gate until it is green, then push again.",
        "Do not bypass it with --no-verify. IV_GATE_SKIP=1 is for a deliberate",
        "non-code push a human has approved.",
      ].join("\n"),
    );
  }
  return pass(notes.join("\n"));
}
