// The screenshot-review ledger shared by screenshot-track,
// screenshot-mark-reviewed and screenshot-review-gate.
//
// Layout: `<git-common-dir>/iv/screenshots/<session>.json`:
//   { produced: [{ path, mtimeMs }], reviewed: [{ path, mtimeMs }], blocks }
// A shot is outstanding while its file exists and it has no review at least
// as new as the file: a re-capture to the same path overwrites the pixels,
// so an older review no longer counts.

import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, resolve } from "node:path";
import { homedir } from "node:os";
import { safeKey } from "./payload.mjs";
import { stateBase } from "./git.mjs";
import { readLedger } from "./ledger.mjs";

/** The ledger file for a session. */
export function shotLedgerFile(cwd, payload) {
  const session = safeKey(payload?.session_id) || "_nosession";
  return join(stateBase(cwd), "screenshots", `${session}.json`);
}

/** Read a ledger with every list present, or null. */
export function loadShotLedger(file) {
  const l = readLedger(file);
  if (l === null) return null;
  return {
    produced: Array.isArray(l.produced) ? l.produced : [],
    reviewed: Array.isArray(l.reviewed) ? l.reviewed : [],
    blocks: Number.isInteger(l.blocks) ? l.blocks : 0,
  };
}

/** An absolute, lexically normalized path for `p` relative to `cwd`. */
export function absPath(p, cwd) {
  const expanded = p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
  return normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
}

/** The symlink-resolved form of a path, or the path itself when it cannot be resolved. */
export function realOrSelf(p) {
  try {
    return realpathSync(p);
  } catch (err) {
    // A missing file has no real path; compare it lexically instead.
    void err;
    return p;
  }
}

/** The file's mtime in ms, or null when it does not exist. */
export function mtimeOf(p) {
  try {
    return statSync(p).mtimeMs;
  } catch (err) {
    void err;
    return null;
  }
}

/** True when two paths name the same file, lexically or through symlinks. */
export function samePath(a, b) {
  return a === b || realOrSelf(a) === realOrSelf(b);
}

/** PNG paths named in text (`saved -> /tmp/shots/home.png`, `out=shots/a.png`). */
export function pngPathsIn(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/[^\s'"`()<>|;&,[\]{}]+\.png\b/gi)) {
    let token = m[0];
    const eq = token.lastIndexOf("=");
    if (eq !== -1) token = token.slice(eq + 1);
    token = token.replace(/^[:]+/, "");
    if (token !== "" && !/^https?:/i.test(token)) out.add(token);
  }
  return [...out];
}

/** The outstanding (unreviewed, still present) shots of a ledger. */
export function outstandingShots(ledger) {
  return ledger.produced.filter((shot) => {
    const mtime = mtimeOf(shot.path);
    if (mtime === null) return false;
    const review = ledger.reviewed.find((r) => samePath(r.path, shot.path));
    return !review || review.mtimeMs < mtime;
  });
}
