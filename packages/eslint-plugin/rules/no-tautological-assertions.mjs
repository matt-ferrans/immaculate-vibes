// Bans `it()`/`test()` blocks whose every assertion is a content-free filler.
//
// Why: an agent (or a hurried human) turns a block green with
// `expect(result).toBeDefined()`, `.toBeTruthy()` or `expect(fn).not.toThrow()`.
// Those pass for almost any implementation that does not crash: flip the
// return value, drop a field, return the wrong row, and the test stays green.
// They satisfy `require-assertion-count` (there IS an expect) but pin nothing.
// The same goes for `expect(x).toBe(x)` / `toEqual(x)`, which compares a value
// with itself and cannot fail.
//
// Deliberately conservative. Only these count as filler:
//   - toBeDefined            (anything but undefined: a range, not a value)
//   - toBeTruthy / toBeFalsy (a coercion bucket, not a value)
//   - not.toThrow            (asserts only "it ran")
//   - a matcher whose argument is the same expression as the subject
//     (`expect(a.b).toBe(a.b)`, `expect(x).toStrictEqual(x)`)
// Exact-value matchers are strong and satisfy the rule, including
// toBeUndefined / toBeNull (a field being unset is a real claim).
//
// Options: `{ weakMatchers?: string[] }` replaces the default filler list
// (`["toBeDefined", "toBeTruthy", "toBeFalsy"]`). `not.toThrow` and the
// self-comparison check always apply.

import {
  isTestBlockInvocation,
  testBlockKind,
  isExpectCall,
  analyzeMatcher,
} from "./_test-ast.mjs";

const DEFAULT_WEAK_MATCHERS = ["toBeDefined", "toBeTruthy", "toBeFalsy"];
const EQUALITY_MATCHERS = new Set(["toBe", "toEqual", "toStrictEqual", "toMatchObject"]);

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Every it()/test() block needs at least one assertion that pins an actual value; toBeDefined/toBeTruthy/not.toThrow and expect(x).toBe(x) assert nothing.",
    },
    schema: [
      {
        type: "object",
        properties: {
          weakMatchers: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      tautological:
        "This {{kind}}() only uses filler assertions (toBeDefined/toBeTruthy/toBeFalsy/not.toThrow, or a value compared with itself) that pass for almost any implementation. Add an assertion that pins the actual value (toEqual/toBe/toMatchObject, or toThrow with a message).",
    },
  },
  create(context) {
    const weak = new Set(context.options[0]?.weakMatchers ?? DEFAULT_WEAK_MATCHERS);
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    const stack = [];

    /** True when `expect(x).<eq>(x)` compares an expression with itself. */
    function isSelfComparison(expectNode, terminal, call) {
      if (!EQUALITY_MATCHERS.has(terminal) || !call) return false;
      const [subject] = expectNode.arguments;
      const [expected] = call.arguments;
      if (!subject || !expected) return false;
      return sourceCode.getText(subject) === sourceCode.getText(expected);
    }

    /** True when the assertion hanging off `expectNode` pins nothing. */
    function isWeakAssertion(expectNode) {
      const { terminal, negated, call } = analyzeMatcher(expectNode);
      if (!terminal) {
        // No terminal matcher resolved (unusual chain); do not claim it is weak.
        return false;
      }
      if (weak.has(terminal)) return true;
      if (negated && (terminal === "toThrow" || terminal === "toThrowError")) return true;
      return !negated && isSelfComparison(expectNode, terminal, call);
    }

    return {
      CallExpression(node) {
        if (isTestBlockInvocation(node)) {
          stack.push({ node, kind: testBlockKind(node), expectCount: 0, strongCount: 0 });
          return;
        }
        const frame = stack[stack.length - 1];
        if (frame && isExpectCall(node)) {
          frame.expectCount += 1;
          if (!isWeakAssertion(node)) {
            frame.strongCount += 1;
          }
        }
      },
      "CallExpression:exit"(node) {
        if (!isTestBlockInvocation(node)) {
          return;
        }
        const frame = stack.pop();
        // Zero-expect blocks are require-assertion-count's job.
        if (frame && frame.expectCount > 0 && frame.strongCount === 0) {
          context.report({
            node: frame.node,
            messageId: "tautological",
            data: { kind: frame.kind },
          });
        }
      },
    };
  },
};

export default rule;
