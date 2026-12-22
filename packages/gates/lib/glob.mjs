// IV helper: path globs.
//
// A tiny, dependency-free glob matcher for repo-relative POSIX paths, shared
// by every gate that takes path globs from config. It supports the subset
// gate configs need:
//
//   **     any number of path segments (including none)
//   *      any run of characters inside one segment
//   ?      one character inside one segment
//   {a,b}  alternation (no nesting)
//
// A pattern with no glob characters matches that exact path, or anything
// under it when it names a directory (`docs` and `docs/` both match
// `docs/a.md`). That keeps a plain list of paths in config readable.

const GLOB_CHARS = /[*?{]/;

function escapeRegExp(s) {
  return s.replace(/[.+^$()|[\]\\]/g, "\\$&");
}

/**
 * Compile one glob to an anchored RegExp.
 *
 * @param {string} glob - a repo-relative POSIX glob.
 * @returns {RegExp}
 */
export function globToRegExp(glob) {
  let out = "";
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        // `**/` matches zero or more whole segments; a trailing `**`
        // matches everything below.
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 3;
        } else {
          out += ".*";
          i += 2;
        }
        continue;
      }
      out += "[^/]*";
    } else if (c === "?") {
      out += "[^/]";
    } else if (c === "{") {
      const close = glob.indexOf("}", i);
      if (close === -1) {
        out += "\\{";
      } else {
        const alts = glob.slice(i + 1, close).split(",").map(escapeRegExp);
        out += `(?:${alts.join("|")})`;
        i = close + 1;
        continue;
      }
    } else {
      out += escapeRegExp(c);
    }
    i += 1;
  }
  return new RegExp(`^${out}$`);
}

/**
 * Build a predicate that is true when a path matches any of `globs`.
 *
 * @param {string[]} globs
 * @returns {(path: string) => boolean}
 */
export function globMatcher(globs) {
  const tests = globs.map((g) => {
    if (GLOB_CHARS.test(g)) {
      const re = globToRegExp(g);
      return (p) => re.test(p);
    }
    const plain = g.replace(/\/+$/, "");
    return (p) => p === plain || p.startsWith(`${plain}/`);
  });
  return (path) => tests.some((t) => t(path));
}

export default globMatcher;
