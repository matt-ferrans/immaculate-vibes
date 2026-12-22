// A dependency-free glob matcher for rule options that name files
// (`allowedFiles`). Supports `**`, `*`, `?` and `{a,b}` alternation, matched
// against the linted file's path relative to ESLint's cwd, with `/`
// separators. File scoping normally belongs in the flat config's `files` /
// `ignores`; this exists so a rule can carry its own exemption when a
// consumer turns it on outside the shared config.

import path from "node:path";

/** Escape one character for use inside a RegExp. */
function escapeChar(ch) {
  return /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

/** Compile a glob into an anchored RegExp. */
export function globToRegExp(glob) {
  let re = "";
  let inGroup = false;
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        // `**/` matches zero or more directories; a trailing `**` matches anything.
        const slash = glob[i + 2] === "/";
        re += slash ? "(?:.*/)?" : ".*";
        i += slash ? 2 : 1;
      } else {
        re += "[^/]*";
      }
    } else if (ch === "?") {
      re += "[^/]";
    } else if (ch === "{") {
      inGroup = true;
      re += "(?:";
    } else if (ch === "}" && inGroup) {
      inGroup = false;
      re += ")";
    } else if (ch === "," && inGroup) {
      re += "|";
    } else {
      re += escapeChar(ch);
    }
  }
  return new RegExp(`^${re}$`);
}

/** True when the rule's current file matches any of `globs`. */
export function fileMatches(context, globs) {
  if (!globs || globs.length === 0) return false;
  const filename = context.filename ?? context.getFilename();
  const cwd = context.cwd ?? context.getCwd?.() ?? process.cwd();
  const relative = path.relative(cwd, filename).split(path.sep).join("/");
  const absolute = filename.split(path.sep).join("/");
  return globs.some((glob) => {
    const re = globToRegExp(glob);
    return re.test(relative) || re.test(absolute);
  });
}
