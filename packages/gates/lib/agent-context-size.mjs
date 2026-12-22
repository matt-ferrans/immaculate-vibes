// IV gate: agent-context-size.
//
// Fails when a file that loads WHOLE into an agent's context grows past its
// byte budget, and when CLAUDE.md exists but is not a symlink to AGENTS.md.
//
// Why: the always-loaded agent file (AGENTS.md, which CLAUDE.md should point
// at) is paid for by every session and every subagent, and a command file
// that a review fan-out loads is paid once per lens. A kilobyte added there
// is a kilobyte paid many times over, and every agent that learns something
// wants to write it down in exactly that file. The budget is the ratchet: it
// does not judge what belongs, it makes the cost visible the moment someone
// adds to it. Two copies of the agent file (CLAUDE.md and AGENTS.md as
// regular files) drift apart, and only one of them is under budget, so the
// symlink rule keeps one budget covering the file both names resolve to.
//
// Config (`agentContextSize`):
//   budgets         - files under budget; each a path string or
//                     { file, maxBytes?, reason? }. Default AGENTS.md and
//                     .claude/commands/review.md.
//   defaultMaxBytes - budget for an entry with no maxBytes. Default 30000.
//   symlink         - { link, target } that must be a relative symlink when
//                     `link` exists. Default CLAUDE.md → AGENTS.md. Set
//                     null to turn the rule off.
//
// A budgeted file that does not exist is reported as missing (a note, not a
// failure), so a repo without a review command still passes.
//
// Escape hatch: raise a file's maxBytes in config, as a deliberate decision.
// The fix the gate is asking for is to move reference material into a doc
// that is read on demand and link it from the budgeted file.

import { lstatSync, readlinkSync, statSync } from "node:fs";
import { join } from "node:path";

export const AGENT_CONTEXT_SIZE_DEFAULTS = {
  defaultMaxBytes: 30_000,
  budgets: [
    {
      file: "AGENTS.md",
      reason: "loads into every session and every subagent",
    },
    {
      file: ".claude/commands/review.md",
      reason: "loads whole on every review run, once per review lens",
    },
  ],
  symlink: { link: "CLAUDE.md", target: "AGENTS.md" },
};

function probeLink(path) {
  try {
    const stats = lstatSync(path);
    if (stats.isSymbolicLink()) {
      return { kind: "symlink", target: readlinkSync(path) };
    }
    return stats.isFile() ? { kind: "regular-file" } : { kind: "other" };
  } catch (err) {
    if (err.code === "ENOENT") return { kind: "missing" };
    throw err;
  }
}

/**
 * Describe what is wrong with `link`, or null when it is fine. A missing link
 * is fine: the rule only applies when the file exists.
 *
 * @param {string} link
 * @param {string} target
 * @param {{kind: string, target?: string}} probe
 * @returns {string|null}
 */
export function describeSymlinkProblem(link, target, probe) {
  switch (probe.kind) {
    case "missing":
      return null;
    case "symlink":
      return probe.target === target
        ? null
        : `${link} is a symlink to "${probe.target}", not to "${target}".`;
    case "regular-file":
      return (
        `${link} is a regular file. It must be a symlink to ${target} so the two cannot ` +
        `drift. Merge any new text into ${target}, then run: ` +
        `rm ${link} && ln -s ${target} ${link}`
      );
    default:
      return `${link} is neither a file nor a symlink. It must be a symlink to ${target}.`;
  }
}

function normalizeBudget(entry, defaultMaxBytes) {
  if (typeof entry === "string") {
    return { file: entry, maxBytes: defaultMaxBytes, reason: "" };
  }
  return {
    file: entry.file,
    maxBytes: entry.maxBytes ?? defaultMaxBytes,
    reason: entry.reason ?? "",
  };
}

/**
 * Run the agent-context-size gate.
 *
 * @param {object} opts
 * @param {string} opts.root - project root.
 * @param {object} [opts.config] - the `agentContextSize` config block.
 * @returns {{ ok: boolean, files: Array, over: Array, missing: string[], unreadable: Array, symlinkProblem: string|null }}
 */
export function runAgentContextSize({ root, config = {} }) {
  const defaultMaxBytes = config.defaultMaxBytes ?? AGENT_CONTEXT_SIZE_DEFAULTS.defaultMaxBytes;
  const budgets = (config.budgets ?? AGENT_CONTEXT_SIZE_DEFAULTS.budgets).map((b) =>
    normalizeBudget(b, defaultMaxBytes),
  );
  const symlink =
    config.symlink === undefined ? AGENT_CONTEXT_SIZE_DEFAULTS.symlink : config.symlink;

  const files = [];
  const over = [];
  const missing = [];
  const unreadable = [];

  for (const budget of budgets) {
    let bytes;
    try {
      bytes = statSync(join(root, budget.file)).size;
    } catch (err) {
      if (err.code === "ENOENT") {
        missing.push(budget.file);
      } else {
        // A broken symlink loop or a permissions problem is not "missing":
        // report the real errno so nobody edits the budget list to fix it.
        unreadable.push({ file: budget.file, code: err.code ?? "unknown error" });
      }
      continue;
    }
    const row = { ...budget, bytes, approxTokens: Math.round(bytes / 4) };
    files.push(row);
    if (bytes > budget.maxBytes) {
      over.push(row);
    }
  }

  const symlinkProblem =
    symlink === null
      ? null
      : describeSymlinkProblem(symlink.link, symlink.target, probeLink(join(root, symlink.link)));

  return {
    ok: over.length === 0 && unreadable.length === 0 && symlinkProblem === null,
    files,
    over,
    missing,
    unreadable,
    symlinkProblem,
  };
}

export default runAgentContextSize;
