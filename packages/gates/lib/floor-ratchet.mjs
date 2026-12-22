// IV helper: the one-way floor ratchet behind coverage-floors and
// mutation-floors.
//
// A floors file is plain JSON:
//
//   {
//     "default": 70,                       // any top-level number is a floor
//     "global": { "lines": 80, "branches": 70 },
//     "files": {
//       "src/lib/a.ts": 90,                // one number per file, or
//       "src/lib/b.ts": { "lines": 95 }    // one number per metric
//     },
//     "floorNotes": {
//       "src/lib/a.ts": "Measured again after the parser rewrite; 3 equivalent mutants remain."
//     }
//   }
//
// Keys starting with "_" (such as "_comment") are ignored.
//
// Flattened floor keys: a top-level number is `<key>`; a global metric is
// `global.<metric>`; a per-file number is `<path>`; a per-file metric is
// `<path>#<metric>`. A lowered or removed floor is justified by a
// `floorNotes` entry keyed by the floor key itself, or by its group
// (`global`, or the file path). The note must have at least `minNoteWords`
// words and must be NEW or CHANGED versus the base, so a second drop needs a
// second reason. Notes stay in the file as the record of why.
//
// A per-file floor whose file the branch renamed (git rename detection)
// carries over to the new path: the floor must reappear there at the same
// value or higher.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileAtCommit, resolveBase, splitPaths, tryGit } from "./git-base.mjs";

function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkNumber(value, where) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${where} must be a number, got ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * Flatten a parsed floors file.
 *
 * @param {unknown} json
 * @param {string} label - file name, for errors.
 * @returns {{ floors: Map<string, { value: number, noteKeys: string[], path?: string, metric?: string }>, notes: Record<string, string> }}
 */
export function flattenFloors(json, label) {
  if (!isRecord(json)) throw new Error(`${label} must be a JSON object`);
  const floors = new Map();
  for (const [key, value] of Object.entries(json)) {
    if (key.startsWith("_") || key === "floorNotes") continue;
    if (key === "global") {
      if (!isRecord(value)) throw new Error(`${label}: "global" must be an object of metrics`);
      for (const [metric, v] of Object.entries(value)) {
        const k = `global.${metric}`;
        floors.set(k, { value: checkNumber(v, `${label}: ${k}`), noteKeys: [k, "global"] });
      }
    } else if (key === "files") {
      if (!isRecord(value)) throw new Error(`${label}: "files" must be an object`);
      for (const [path, v] of Object.entries(value)) {
        if (isRecord(v)) {
          for (const [metric, mv] of Object.entries(v)) {
            const k = `${path}#${metric}`;
            floors.set(k, {
              value: checkNumber(mv, `${label}: ${k}`),
              noteKeys: [k, path],
              path,
              metric,
            });
          }
        } else {
          floors.set(path, { value: checkNumber(v, `${label}: ${path}`), noteKeys: [path], path });
        }
      }
    } else {
      floors.set(key, { value: checkNumber(value, `${label}: ${key}`), noteKeys: [key] });
    }
  }
  const notes = json.floorNotes ?? {};
  if (!isRecord(notes)) throw new Error(`${label}: "floorNotes" must be an object of strings`);
  for (const [k, v] of Object.entries(notes)) {
    if (typeof v !== "string") throw new Error(`${label}: floorNotes["${k}"] must be a string`);
  }
  return { floors, notes };
}

function wordCount(s) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Every floor the head lowers or removes without a new written reason.
 *
 * @param {ReturnType<typeof flattenFloors>} base
 * @param {ReturnType<typeof flattenFloors>} head
 * @param {object} [opts]
 * @param {number} [opts.minNoteWords] - default 3.
 * @param {(path: string) => string|undefined} [opts.renamedTo]
 * @returns {Array<{ key: string, kind: "lowered"|"removed", from: number, to?: number, noteKeys: string[] }>}
 */
export function findLowerings(base, head, { minNoteWords = 3, renamedTo = () => undefined } = {}) {
  const justified = (noteKeys) =>
    noteKeys.some((k) => {
      const note = head.notes[k];
      return note !== undefined && wordCount(note) >= minNoteWords && note !== base.notes[k];
    });

  const findings = [];
  for (const [key, b] of base.floors) {
    let h = head.floors.get(key);
    if (h === undefined && b.path !== undefined) {
      const moved = renamedTo(b.path);
      if (moved !== undefined) {
        h = head.floors.get(b.metric === undefined ? moved : `${moved}#${b.metric}`);
      }
    }
    if (h === undefined) {
      if (!justified(b.noteKeys)) {
        findings.push({ key, kind: "removed", from: b.value, noteKeys: b.noteKeys });
      }
    } else if (h.value < b.value && !justified(b.noteKeys)) {
      findings.push({ key, kind: "lowered", from: b.value, to: h.value, noteKeys: b.noteKeys });
    }
  }
  return findings;
}

function renameMap(root, commit) {
  const out = tryGit(root, ["diff", "-z", "--name-status", "-M", "--relative", commit]);
  const map = new Map();
  if (out === null) return map;
  const parts = splitPaths(out);
  for (let i = 0; i < parts.length; ) {
    const status = parts[i];
    if (status.startsWith("R") || status.startsWith("C")) {
      map.set(parts[i + 1], parts[i + 2]);
      i += 3;
    } else {
      i += 2;
    }
  }
  return map;
}

/**
 * Run a floor ratchet over one floors file against the merge-base.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {string} opts.file - floors file path relative to root.
 * @param {object} opts.config - the gate's config slice (baseRef, minNoteWords).
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @returns {{ ok: boolean, file: string, skipped?: boolean, reason?: string, base?: string, floors: number, findings: Array, error?: string }}
 */
export function runFloorRatchet({ root, file, config = {}, env = process.env }) {
  const minNoteWords = config.minNoteWords ?? 3;
  const base = resolveBase(root, config, env);
  if (base.mergeBase === null) {
    return { ok: true, file, skipped: true, reason: base.reason, floors: 0, findings: [] };
  }
  const baseText = fileAtCommit(root, base.mergeBase, file);
  const headPath = join(root, file);
  const headExists = existsSync(headPath);
  if (baseText === null) {
    return {
      ok: true,
      file,
      skipped: true,
      reason: headExists
        ? `${file} is new on this branch — nothing to compare yet`
        : `${file} not found`,
      floors: 0,
      findings: [],
    };
  }
  try {
    const b = flattenFloors(JSON.parse(baseText), `${base.ref}:${file}`);
    if (!headExists) {
      const findings = [...b.floors].map(([key, v]) => ({
        key,
        kind: "removed",
        from: v.value,
        noteKeys: v.noteKeys,
      }));
      return {
        ok: findings.length === 0,
        file,
        base: base.ref,
        floors: 0,
        findings,
        error: `${file} was deleted; every floor it held is removed`,
      };
    }
    const h = flattenFloors(JSON.parse(readFileSync(headPath, "utf8")), file);
    const renames = renameMap(root, base.mergeBase);
    const findings = findLowerings(b, h, {
      minNoteWords,
      renamedTo: (p) => renames.get(p),
    });
    return { ok: findings.length === 0, file, base: base.ref, floors: h.floors.size, findings };
  } catch (err) {
    return { ok: false, file, floors: 0, findings: [], error: err.message };
  }
}

export default runFloorRatchet;
