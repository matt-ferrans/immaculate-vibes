// Requires a JSDoc (`/** ... */`) block on every exported function, class and
// arrow/function-expression const.
//
// Why: docstring coverage left to an advisory check (a review bot, a dashboard)
// gets merged past on every change, and agents in particular write exported
// helpers with no word on what they do or why. Making the exported subset a
// blocking lint error keeps the public surface documented where an IDE and a
// reader find it. Scope is deliberately the exported surface, not every
// internal helper.
//
// Flagged:
//   - `export function foo() {}`
//   - `export const foo = () => {}` / `export const foo = function () {}`
//   - `export const foo = memo((props) => …)`: a function handed to a known
//     wrapper (see `wrappers`) is still a function a caller invokes. Any other
//     call that takes a callback (`arr.map(fn)`) returns data and is not flagged.
//   - `export class Foo {}` / `export const Foo = class {}`
//   - `export default function () {}` / `export default () => {}` /
//     `export default class {}` / `export default memo(() => …)`
//   TypeScript `as` / `satisfies` / `!` around the value are seen through.
//
// Not flagged: non-function exports (objects, constants, types) and
// `export { foo }` specifier blocks (document the symbol at its definition).
//
// A satisfying block is a `/** … */` comment immediately before the export
// with some text or a tag in it. A `//` line comment, a plain `/* */` block,
// or an empty `/** */` does not count.
//
// Options: `{ wrappers?: string[], wrapperNamespaces?: string[] }`. Defaults:
// wrappers `["cache", "unstable_cache", "memo", "forwardRef", "lazy"]`,
// namespaces `["React"]` (so `React.memo(fn)` counts).

const FUNCTION_INIT_TYPES = new Set(["ArrowFunctionExpression", "FunctionExpression"]);
const TRANSPARENT_WRAPPERS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);
const DEFAULT_WRAPPERS = ["cache", "unstable_cache", "memo", "forwardRef", "lazy"];
const DEFAULT_NAMESPACES = ["React"];

/** Whether `comment` is a JSDoc block comment (`/** ... *\/`) with some text in it. */
function isJsDoc(comment) {
  return (
    comment.type === "Block" &&
    comment.value.startsWith("*") &&
    comment.value.replace(/[\s*]/g, "") !== ""
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Require a JSDoc docstring on exported functions, classes and arrow/function-expression consts.",
    },
    schema: [
      {
        type: "object",
        properties: {
          wrappers: { type: "array", items: { type: "string" } },
          wrapperNamespaces: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missing:
        "Exported {{kind}} {{name}} must have a JSDoc (/** ... */) docstring describing what it does. A // comment does not count.",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    const wrappers = new Set(context.options[0]?.wrappers ?? DEFAULT_WRAPPERS);
    const namespaces = new Set(context.options[0]?.wrapperNamespaces ?? DEFAULT_NAMESPACES);

    /** The wrapper name of `callee`: `memo`, or `memo` for `React.memo`. */
    function wrapperName(callee) {
      if (callee.type === "Identifier") return callee.name;
      if (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.object.type === "Identifier" &&
        namespaces.has(callee.object.name) &&
        callee.property.type === "Identifier"
      ) {
        return callee.property.name;
      }
      return null;
    }

    /** Whether `node` evaluates to a function, directly or through a known wrapper. */
    function isFunctionLike(node) {
      if (!node) return false;
      if (TRANSPARENT_WRAPPERS.has(node.type)) return isFunctionLike(node.expression);
      if (FUNCTION_INIT_TYPES.has(node.type)) return true;
      return (
        node.type === "CallExpression" &&
        wrappers.has(wrapperName(node.callee)) &&
        isFunctionLike(node.arguments[0])
      );
    }

    /** Does `exportNode` have a JSDoc block comment immediately before it? */
    function hasLeadingJsDoc(exportNode) {
      return sourceCode.getCommentsBefore(exportNode).some(isJsDoc);
    }

    function report(exportNode, kind, name) {
      context.report({
        node: exportNode,
        messageId: "missing",
        data: { kind, name: name ? `'${name}'` : "(anonymous)" },
      });
    }

    return {
      ExportNamedDeclaration(node) {
        const decl = node.declaration;
        if (!decl) return; // `export { foo }` specifier block.

        if (decl.type === "FunctionDeclaration") {
          if (!hasLeadingJsDoc(node)) report(node, "function", decl.id?.name);
          return;
        }
        if (decl.type === "ClassDeclaration") {
          if (!hasLeadingJsDoc(node)) report(node, "class", decl.id?.name);
          return;
        }
        if (decl.type === "VariableDeclaration") {
          const classDeclarator = decl.declarations.find(
            (d) => d.init?.type === "ClassExpression",
          );
          if (classDeclarator && !hasLeadingJsDoc(node)) {
            report(node, "class", classDeclarator.id?.name);
            return;
          }
          const fnDeclarator = decl.declarations.find((d) => isFunctionLike(d.init));
          if (fnDeclarator && !hasLeadingJsDoc(node)) {
            report(node, "function", fnDeclarator.id?.name);
          }
        }
      },

      ExportDefaultDeclaration(node) {
        const decl = node.declaration;
        const isClass = decl.type === "ClassDeclaration" || decl.type === "ClassExpression";
        const documented =
          decl.type === "FunctionDeclaration" || isClass || isFunctionLike(decl);
        if (documented && !hasLeadingJsDoc(node)) {
          report(node, isClass ? "class" : "function", decl.id?.name ?? "default export");
        }
      },
    };
  },
};

export default rule;
