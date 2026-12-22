// IV gate: permissions-sync.
//
// Fails when the live agent settings file (default `.claude/settings.json`)
// differs from its reviewed proposal file (default
// `docs/agent-permissions.settings.json`) on the compared keys (default
// `permissions` and `hooks`).
//
// Why: agents should not be able to widen their own permissions. The
// proposal is the reviewed, human-readable source; the live file is what the
// agent harness actually enforces. Until a person applies a proposal change,
// the two drift silently: an agent stops on a command the docs call approved,
// or a deny rule the docs describe does not hold. Requiring the two to match
// means a permission change shows up in review as a change to both.
//
// Comparison is on parsed JSON, like `jq -S .`: object key order is ignored,
// array order is significant.
//
// Config (`permissionsSync`):
//   live     - the live settings file. Default ".claude/settings.json".
//   proposal - the reviewed proposal. Default "docs/agent-permissions.settings.json".
//   keys     - top-level keys compared. Default ["permissions", "hooks"].
//
// Skips (passes with a note) when the proposal file does not exist, so a
// repo that has not adopted the proposal workflow is not blocked. There is no
// other escape hatch: change the proposal and the live file together.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PERMISSIONS_SYNC_DEFAULTS = {
  live: ".claude/settings.json",
  proposal: "docs/agent-permissions.settings.json",
  keys: ["permissions", "hooks"],
};

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function childPath(parent, key) {
  return parent === "" ? key : `${parent}.${key}`;
}

function drift(live, proposal, path) {
  if (Array.isArray(live) && Array.isArray(proposal)) {
    const n = Math.max(live.length, proposal.length);
    const out = [];
    for (let i = 0; i < n; i += 1) {
      out.push(...drift(live[i], proposal[i], `${path}[${i}]`));
    }
    return out;
  }
  if (isPlainObject(live) && isPlainObject(proposal)) {
    // Maps, not obj[key]: a key on one side only must read as absent, and
    // `{}["__proto__"]` would read Object.prototype.
    const l = new Map(Object.entries(live));
    const p = new Map(Object.entries(proposal));
    const keys = [...new Set([...l.keys(), ...p.keys()])].sort();
    return keys.flatMap((k) => drift(l.get(k), p.get(k), childPath(path, k)));
  }
  return live === proposal ? [] : [{ path: path === "" ? "(root)" : path, live, proposal }];
}

/**
 * Every place the two parsed values disagree, keys sorted at each level.
 *
 * @param {unknown} live
 * @param {unknown} proposal
 * @returns {Array<{ path: string, live: unknown, proposal: unknown }>}
 */
export function jsonDrift(live, proposal) {
  return drift(live, proposal, "");
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * Run the permissions-sync gate.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {object} [opts.config] - the `permissionsSync` config block.
 * @returns {{ ok: boolean, skipped?: boolean, reason?: string, live: string, proposal: string, drift: Array, error?: string }}
 */
export function runPermissionsSync({ root, config = {} }) {
  const live = config.live ?? PERMISSIONS_SYNC_DEFAULTS.live;
  const proposal = config.proposal ?? PERMISSIONS_SYNC_DEFAULTS.proposal;
  const keys = config.keys ?? PERMISSIONS_SYNC_DEFAULTS.keys;

  if (!existsSync(join(root, proposal))) {
    return {
      ok: true,
      skipped: true,
      reason: `${proposal} not found`,
      live,
      proposal,
      drift: [],
    };
  }
  if (!existsSync(join(root, live))) {
    return {
      ok: false,
      live,
      proposal,
      drift: [],
      error: `${live} not found, but the proposal ${proposal} exists`,
    };
  }

  let liveJson;
  let proposalJson;
  try {
    liveJson = readJson(join(root, live));
    proposalJson = readJson(join(root, proposal));
  } catch (err) {
    return { ok: false, live, proposal, drift: [], error: `cannot parse JSON: ${err.message}` };
  }

  const pick = (obj) => {
    const out = {};
    if (!isPlainObject(obj)) return out;
    for (const k of keys) {
      if (Object.hasOwn(obj, k)) out[k] = obj[k];
    }
    return out;
  };
  const d = jsonDrift(pick(liveJson), pick(proposalJson));
  return { ok: d.length === 0, live, proposal, drift: d };
}

export default runPermissionsSync;
