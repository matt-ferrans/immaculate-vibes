// Bans a literal `behavior: "smooth"` in a scroll call.
//
// Why: a CSS reduced-motion switch (`@media (prefers-reduced-motion: reduce)`)
// stops transitions, animations and `scroll-behavior`, but it cannot reach a
// scroll a script starts: `el.scrollIntoView({ behavior: "smooth" })` glides
// the page even when the reader asked the system for reduced motion (WCAG
// 2.3.3). Route the choice through one helper that answers `"auto"` under
// reduced motion and `"smooth"` otherwise, e.g.
// `matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"`.
//
// Flagged: a `behavior` property whose value is the string `"smooth"` (or a
// conditional or logical expression with `"smooth"` in a branch), inside an
// object literal passed to `scrollIntoView`, `scrollTo`, `scrollBy` or
// `scroll`, called statically or by a string-literal key. TypeScript wrappers
// on the value (`"smooth" as const`, `satisfies`, `!`) are seen through. A
// value the rule cannot see into (a helper call, a variable) is trusted.
//
// Options: `{ helper?: string }`: a project helper to name in the message,
// e.g. "scrollBehavior() from src/lib/reduced-motion".

import { calleeName, keyName } from "./_ast.mjs";

const SCROLL_METHODS = new Set(["scrollIntoView", "scrollTo", "scrollBy", "scroll"]);

// TypeScript wrappers that change a value's type but never its runtime value.
const TRANSPARENT_WRAPPERS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);

/** Whether an expression is, or may evaluate to, the literal `"smooth"`. */
function mayBeSmoothLiteral(node) {
  if (TRANSPARENT_WRAPPERS.has(node.type)) return mayBeSmoothLiteral(node.expression);
  if (node.type === "Literal") return node.value === "smooth";
  if (node.type === "TemplateLiteral") {
    return node.expressions.length === 0 && node.quasis[0]?.value.cooked === "smooth";
  }
  if (node.type === "ConditionalExpression") {
    return mayBeSmoothLiteral(node.consequent) || mayBeSmoothLiteral(node.alternate);
  }
  if (node.type === "LogicalExpression") {
    return mayBeSmoothLiteral(node.left) || mayBeSmoothLiteral(node.right);
  }
  return false;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        'Disallow a literal `behavior: "smooth"` in a scroll call; derive it from prefers-reduced-motion.',
    },
    schema: [
      {
        type: "object",
        properties: { helper: { type: "string" } },
        additionalProperties: false,
      },
    ],
    messages: {
      literalSmooth:
        'A literal `behavior: "smooth"` ignores prefers-reduced-motion. {{fix}}',
    },
  },
  create(context) {
    const helper = context.options[0]?.helper;
    const fix = helper
      ? `Use ${helper}.`
      : 'Derive it from the reader\'s preference: "auto" under prefers-reduced-motion: reduce, "smooth" otherwise.';
    return {
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (name === null || !SCROLL_METHODS.has(name)) return;
        for (const arg of node.arguments) {
          if (arg.type !== "ObjectExpression") continue;
          for (const property of arg.properties) {
            if (keyName(property) !== "behavior") continue;
            if (mayBeSmoothLiteral(property.value)) {
              context.report({ node: property, messageId: "literalSmooth", data: { fix } });
            }
          }
        }
      },
    };
  },
};

export default rule;
