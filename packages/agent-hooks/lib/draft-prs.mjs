// The draft-PR ledger shared by draft-pr-track, draft-pr-mark-ready,
// draft-pr-ready-gate and `iv-hook record-draft-hold`.
//
// Layout: `<git-common-dir>/iv/draft-prs/<session>/<agent>.json`, where
// `<agent>` is the payload's `agent_id` (present only inside a subagent) or
// `main`. Keyed per agent, so a subagent is only ever held to a draft it
// opened itself, and an agent that opened nothing has no ledger and is never
// blocked. Under the git common dir, so every worktree of one clone, and the
// agent's own shell running `record-draft-hold`, read the same files.
//
// Ledger shape:
//   { opened:   [{ number, slug, url, at }],
//     resolved: [{ number, slug, note, at }],
//     blocks:   <Stop-gate reminders spent> }
// An entry's identity is `number` + `slug`: two repositories both have a #12.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { safeKey } from "./payload.mjs";
import { stateBase } from "./git.mjs";
import { readLedger, writeLedger } from "./ledger.mjs";

/** The root of every draft-PR ledger for the clone containing `cwd`. */
export function draftRoot(cwd) {
  return join(stateBase(cwd), "draft-prs");
}

/** The ledger file for one agent of one session. */
export function draftLedgerFile(cwd, payload) {
  const session = safeKey(payload?.session_id) || "_nosession";
  const agent = safeKey(payload?.agent_id) || "main";
  return join(draftRoot(cwd), session, `${agent}.json`);
}

/** A fresh ledger. */
export function emptyDraftLedger() {
  return { opened: [], resolved: [], blocks: 0 };
}

/** Read a ledger with every list present. */
export function loadDraftLedger(file) {
  const l = readLedger(file);
  if (l === null) return null;
  return {
    opened: Array.isArray(l.opened) ? l.opened : [],
    resolved: Array.isArray(l.resolved) ? l.resolved : [],
    blocks: Number.isInteger(l.blocks) ? l.blocks : 0,
  };
}

/** True when two entries name the same PR. */
export function samePr(a, b) {
  return String(a.number) === String(b.number) && String(a.slug).toLowerCase() === String(b.slug).toLowerCase();
}

/** The opened entries not yet resolved. */
export function outstanding(ledger) {
  return ledger.opened.filter((o) => !ledger.resolved.some((r) => samePr(o, r)));
}

/** Record a draft as opened (or re-drafted): drop any stale resolution and re-arm the counter. */
export function recordOpened(file, pr) {
  const ledger = loadDraftLedger(file) ?? emptyDraftLedger();
  if (!ledger.opened.some((o) => samePr(o, pr))) {
    ledger.opened.push({ number: String(pr.number), slug: pr.slug, url: pr.url || "", at: new Date().toISOString() });
  }
  ledger.resolved = ledger.resolved.filter((r) => !samePr(r, pr));
  ledger.blocks = 0;
  return writeLedger(file, ledger);
}

/** Record a PR as resolved in one ledger, if that ledger opened it. Returns true when written. */
export function recordResolved(file, pr, note) {
  const ledger = loadDraftLedger(file);
  if (ledger === null || !ledger.opened.some((o) => samePr(o, pr))) return false;
  ledger.resolved = ledger.resolved.filter((r) => !samePr(r, pr));
  ledger.resolved.push({ number: String(pr.number), slug: pr.slug, note, at: new Date().toISOString() });
  return writeLedger(file, ledger);
}

/** Every ledger file under the draft root, for `record-draft-hold`. */
export function allDraftLedgers(cwd) {
  const root = draftRoot(cwd);
  if (!existsSync(root)) return [];
  const files = [];
  for (const session of readdirSync(root, { withFileTypes: true })) {
    if (!session.isDirectory()) continue;
    for (const f of readdirSync(join(root, session.name), { withFileTypes: true })) {
      if (f.isFile() && f.name.endsWith(".json")) files.push(join(root, session.name, f.name));
    }
  }
  return files;
}
