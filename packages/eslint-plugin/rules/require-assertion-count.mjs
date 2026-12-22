// Bans `it()`/`test()` blocks that contain zero `expect(...)` calls.
//
// Why: a test that can only fail by throwing asserts no behavior. It is a
// smoke test dressed as a unit test, and it is the most common shape an agent
// emits to make a block "have a test" without committing to an observable
// outcome. `no-mock-only-assertions` deliberately skips zero-expect blocks;
// this rule covers them.
//
// Heuristic: every `it`/`test` block must contain at least one `expect(...)`
// (or `expect.soft(...)`) call. `expect.assertions(n)` and
// `expect.hasAssertions()` are setup, not assertions, and do not count. The
// curried `it.each(table)(name, fn)` form is handled (see _test-ast.mjs).
//
// Options: none.

import { isTestBlockInvocation, testBlockKind, isExpectCall } from "./_test-ast.mjs";

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Every it()/test() block must contain at least one expect() call; a test that can only fail by throwing asserts nothing.",
    },
    schema: [],
    messages: {
      noAssertions:
        "This {{kind}}() contains no expect() call. A test that can only fail by throwing asserts no behavior. Add an expect() against the observable outcome (return value, stored row, thrown error, rendered HTML).",
    },
  },
  create(context) {
    const stack = [];

    return {
      CallExpression(node) {
        if (isTestBlockInvocation(node)) {
          stack.push({ node, kind: testBlockKind(node), expectCount: 0 });
          return;
        }
        const frame = stack[stack.length - 1];
        if (frame && isExpectCall(node)) {
          frame.expectCount += 1;
        }
      },
      "CallExpression:exit"(node) {
        if (!isTestBlockInvocation(node)) {
          return;
        }
        const frame = stack.pop();
        // A block with no callback (`it.todo("name")`) has nothing to assert;
        // no-unconditional-skip owns that shape.
        const hasBody = node.arguments.some(
          (a) => a.type === "ArrowFunctionExpression" || a.type === "FunctionExpression",
        );
        if (frame && hasBody && frame.expectCount === 0) {
          context.report({
            node: frame.node,
            messageId: "noAssertions",
            data: { kind: frame.kind },
          });
        }
      },
    };
  },
};

export default rule;
