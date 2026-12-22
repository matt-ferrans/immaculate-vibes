// Requires every `<th>` to state which cells it heads: `scope="col"` for a
// column header, `scope="row"` for a row header (or `colgroup` / `rowgroup`).
//
// Why: a browser guesses a header's direction from its position. The guess is
// right for a plain one-header-row table and wrong once a table has a row
// header beside column headers, a header cell inside the body, or an empty
// corner cell. Tagged-PDF renderers take the scope as written. Stating it
// costs one attribute and makes the table read the same way in every reader,
// so the rule asks for it on every `<th>`.
//
// A spread (`<th {...props}>`) and an expression value (`scope={dir}`) are
// trusted: the caller passes the scope.
//
// Options: none.

import { literalAttrValue } from "./_ast.mjs";

/** The values HTML defines for `scope`. */
const VALID_SCOPES = new Set(["col", "row", "colgroup", "rowgroup"]);
/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Require a valid scope (col, row, colgroup, rowgroup) on every <th>.",
    },
    schema: [],
    messages: {
      missing:
        'A <th> must state what it heads: scope="col" for a column header, scope="row" for a row header.',
      invalid:
        'scope="{{value}}" is not a scope. Use "col" or "row" (or "colgroup" / "rowgroup").',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "th") return;
        const attrs = node.attributes;
        if (attrs.some((a) => a.type === "JSXSpreadAttribute")) return;
        const scope = attrs.find(
          (a) => a.type === "JSXAttribute" && a.name.name === "scope",
        );
        if (!scope) {
          context.report({ node, messageId: "missing" });
          return;
        }
        // A literal value must be one the HTML spec defines; `scope=""`, a
        // bare `scope` or `scope="column"` states nothing a reader can use.
        // An expression (`scope={dir}`) is the caller's to get right.
        const literal = literalAttrValue(scope);
        if (literal !== undefined && !VALID_SCOPES.has(literal)) {
          context.report({ node: scope, messageId: "invalid", data: { value: literal } });
        }
      },
    };
  },
};

export default rule;
