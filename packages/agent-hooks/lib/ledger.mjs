// JSON ledgers for the Stop-gate loops (draft PRs, screenshots).
//
// A PostToolUse hook arms a ledger; a Stop hook reads it. No ledger means the
// loop never armed, and the Stop hook is a silent no-op, so an ordinary
// session never pays for it.
//
// Writes go through a unique temp file and a rename, so two hooks writing at
// once never leave a half-written file. A ledger that cannot be read is
// reported and treated as absent (fail open): a corrupt state file must not
// trap a session.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Read a ledger file, or null when it does not exist or cannot be parsed. */
export function readLedger(file) {
  if (!existsSync(file)) return null;
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value !== null && typeof value === "object" ? value : null;
  } catch (err) {
    process.stderr.write(`iv-hook: ledger ${file} is unreadable (${err.message}); ignoring it.\n`);
    return null;
  }
}

/** Write a ledger atomically. Returns true on success, false (with a note) on failure. */
export function writeLedger(file, value) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    renameSync(tmp, file);
    return true;
  } catch (err) {
    process.stderr.write(`iv-hook: could not write ledger ${file} (${err.message}).\n`);
    return false;
  }
}

/** A positive integer from the environment, else the default. */
export function envInt(env, name, fallback) {
  const raw = env[name];
  return raw !== undefined && /^\d+$/.test(String(raw)) ? Number(raw) : fallback;
}

/**
 * Loop safety for a Stop gate. A Stop hook that always exits 2 traps the
 * session, so after `max` blocks for the same armed ledger it releases.
 * Returns `{ release: true }` once the budget is spent, else bumps the
 * counter (persisted through `save`) and returns `{ release: false, count }`.
 */
export function spendBlock(ledger, max, save) {
  const used = Number.isInteger(ledger.blocks) ? ledger.blocks : 0;
  if (used >= max) return { release: true, count: used };
  ledger.blocks = used + 1;
  save(ledger);
  return { release: false, count: ledger.blocks };
}
