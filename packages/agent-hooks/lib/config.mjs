// Config for the IV hooks: the `agentHooks` block of iv.config.
//
// The loader is @iv/gates' (`findProjectRoot` + `loadConfig`), so hooks and
// gates read the same file the same way. When @iv/gates is not installed
// next to this package, a minimal copy of the same logic runs instead: walk
// up to the nearest package.json, then load iv.config.{mjs,js,json}.
//
// A config that fails to load is reported on stderr and treated as empty:
// the hooks then run on their defaults, which are the strict ones.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, parse as parsePath } from "node:path";
import { pathToFileURL } from "node:url";

const CONFIG_BASENAMES = ["iv.config.mjs", "iv.config.js", "iv.config.json"];

/** Local fallback for @iv/gates' findProjectRoot. */
function findRootLocal(start) {
  let dir = start;
  const { root: fsRoot } = parsePath(dir);
  for (;;) {
    if (existsSync(join(dir, "package.json"))) return dir;
    if (dir === fsRoot) return start;
    dir = dirname(dir);
  }
}

/** Local fallback for @iv/gates' loadConfig. */
async function loadConfigLocal(root) {
  for (const base of CONFIG_BASENAMES) {
    const full = join(root, base);
    if (!existsSync(full)) continue;
    if (base.endsWith(".json")) return JSON.parse(readFileSync(full, "utf8"));
    const mod = await import(pathToFileURL(full).href);
    return mod.default ?? mod.config ?? {};
  }
  return {};
}

/** The loader pair: @iv/gates' when it resolves, else the local copy. */
async function loaders() {
  try {
    const gates = await import("@iv/gates/config");
    if (typeof gates.findProjectRoot === "function" && typeof gates.loadConfig === "function") {
      return { findProjectRoot: gates.findProjectRoot, loadConfig: gates.loadConfig };
    }
  } catch (err) {
    // Not installed alongside this package: the local copy below is the same logic.
    void err;
  }
  return { findProjectRoot: findRootLocal, loadConfig: loadConfigLocal };
}

/**
 * The `agentHooks` config block for the project containing `start`, or `{}`.
 *
 * @param {string} start - directory to search up from (the project dir).
 * @returns {Promise<object>}
 */
export async function loadHookConfig(start) {
  try {
    const { findProjectRoot, loadConfig } = await loaders();
    const config = await loadConfig(findProjectRoot(start));
    const block = config?.agentHooks;
    return block !== null && typeof block === "object" ? block : {};
  } catch (err) {
    process.stderr.write(`iv-hook: could not load iv.config (${err?.message ?? err}); using defaults.\n`);
    return {};
  }
}

/**
 * Compile a config list of patterns (strings or RegExps) into RegExps. A
 * string that is not a valid regular expression is reported and skipped.
 */
export function toRegExps(list, label) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const p of list) {
    if (p instanceof RegExp) {
      out.push(p);
      continue;
    }
    try {
      out.push(new RegExp(String(p)));
    } catch (err) {
      process.stderr.write(`iv-hook: ${label}: invalid pattern ${JSON.stringify(p)} (${err.message}); skipped.\n`);
    }
  }
  return out;
}
