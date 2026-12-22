// Bans unconditionally skipped or placeholder tests: `it.skip(...)`,
// `test.skip(...)`, `describe.skip(...)`, the `.todo` forms, `.skip.each`, and
// the `xit` / `xtest` / `xdescribe` aliases.
//
// Why: a skipped test reports green while asserting nothing, and nobody comes
// back for it. An agent that cannot make a test pass reaches for `.skip`
// because it ends the red run without a visible failure. A test that must not
// run somewhere says so with a condition (`it.skipIf(isWindows)(...)`,
// `it.runIf(cond)(...)`, or Playwright's `test.skip(cond, "reason")` inside a
// test), which this rule allows.
//
// A `.skip` call is flagged when it declares a test (its first argument is a
// title string or template) or when it is called with no arguments (an
// unconditional runtime skip). A `.skip` whose first argument is anything else
// is a condition and is allowed. `.only` is out of scope: pair this rule with
// `eslint-plugin-no-only-tests`. Playwright's `.fixme` is not flagged.
//
// Options: `{ allowTodo?: boolean }` (default false) allows `.todo` as a
// tracked placeholder; `{ blocks?: string[] }` names the test-block
// identifiers (default `["it", "test", "describe", "suite"]`).

const DEFAULT_BLOCKS = ["it", "test", "describe", "suite"];
const X_ALIASES = new Set(["xit", "xtest", "xdescribe"]);

/** True when `node` is a string or template literal: a test title. */
function isTitle(node) {
  return (
    node?.type === "TemplateLiteral" ||
    (node?.type === "Literal" && typeof node.value === "string")
  );
}

/**
 * Walk a callee chain (`describe.concurrent.skip`, `it.skip.each(table)`) and
 * return `{ base, modifiers }`: the leftmost identifier and the member names
 * after it.
 */
function chainOf(callee) {
  const modifiers = [];
  let cur = callee;
  while (cur) {
    if (cur.type === "MemberExpression" && !cur.computed && cur.property.type === "Identifier") {
      modifiers.unshift(cur.property.name);
      cur = cur.object;
    } else if (cur.type === "CallExpression") {
      cur = cur.callee;
    } else if (cur.type === "TaggedTemplateExpression") {
      cur = cur.tag;
    } else {
      break;
    }
  }
  return { base: cur?.type === "Identifier" ? cur.name : null, modifiers };
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow unconditional .skip / .todo / x-prefixed tests; use skipIf/runIf (or a conditional skip) when a test must not run somewhere.",
    },
    schema: [
      {
        type: "object",
        properties: {
          allowTodo: { type: "boolean" },
          blocks: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      skip: "Do not commit an unconditionally skipped test ({{name}}). It reports green and asserts nothing. Fix it, delete it, or skip it under a stated condition (skipIf/runIf).",
      todo: "Do not commit a placeholder test ({{name}}). Write the test, or track the gap in your issue tracker.",
    },
  },
  create(context) {
    const allowTodo = context.options[0]?.allowTodo ?? false;
    const blocks = new Set(context.options[0]?.blocks ?? DEFAULT_BLOCKS);
    const sourceCode = context.sourceCode ?? context.getSourceCode();

    return {
      CallExpression(node) {
        // Only the outermost call of a curried chain (`it.skip.each(t)(name, fn)`).
        if (node.parent?.type === "CallExpression" && node.parent.callee === node) return;
        const { callee } = node;
        const name = sourceCode.getText(callee).split("(")[0];
        if (callee.type === "Identifier" && X_ALIASES.has(callee.name)) {
          context.report({ node: callee, messageId: "skip", data: { name } });
          return;
        }
        const { base, modifiers } = chainOf(callee);
        if (base === null) return;
        if (!blocks.has(base) && !X_ALIASES.has(base)) return;
        if (X_ALIASES.has(base)) {
          context.report({ node: callee, messageId: "skip", data: { name } });
          return;
        }
        if (modifiers.includes("todo")) {
          if (!allowTodo) context.report({ node: callee, messageId: "todo", data: { name } });
          return;
        }
        if (!modifiers.includes("skip")) return;
        // `.skip.each(...)` always declares tests.
        const declares =
          modifiers.includes("each") ||
          node.arguments.length === 0 ||
          isTitle(node.arguments[0]);
        if (declares) {
          context.report({ node: callee, messageId: "skip", data: { name } });
        }
      },
    };
  },
};

export default rule;
