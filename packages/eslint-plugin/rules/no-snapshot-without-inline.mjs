// Bans `expect(...).toMatchSnapshot()` / `.toMatchFileSnapshot()` in unit
// tests; requires `.toMatchInlineSnapshot()` instead.
//
// Why: an external `.snap` file is write-once, review-never. The expected value
// lives in a file no reviewer opens, and when it fails the reflex fix is
// `--update-snapshots`, which regenerates the "expectation" from the new and
// possibly wrong output. The test then asserts only "the output equals
// whatever it produced last time". An inline snapshot puts the expected value
// in the test body, where it shows up in the diff.
//
// Scope: unit tests only. Playwright's `toMatchSnapshot` is screenshot
// comparison with different semantics, so do not apply this to e2e specs.
//
// Options: `{ matchers?: string[] }` replaces the banned matcher list
// (default `["toMatchSnapshot", "toMatchFileSnapshot"]`).

const DEFAULT_MATCHERS = ["toMatchSnapshot", "toMatchFileSnapshot"];

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow external file snapshots (toMatchSnapshot/toMatchFileSnapshot) in unit tests; use toMatchInlineSnapshot so the expected value is in the diff.",
    },
    schema: [
      {
        type: "object",
        properties: {
          matchers: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      noExternalSnapshot:
        "Do not use {{matcher}}(). External snapshots are write-once and regenerated on failure, so they assert only 'output equals last output'. Use toMatchInlineSnapshot() (expected value in the test body) or a concrete matcher (toEqual/toMatchObject).",
    },
  },
  create(context) {
    const banned = new Set(context.options[0]?.matchers ?? DEFAULT_MATCHERS);
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type === "MemberExpression" &&
          callee.property.type === "Identifier" &&
          banned.has(callee.property.name)
        ) {
          context.report({
            node: callee.property,
            messageId: "noExternalSnapshot",
            data: { matcher: callee.property.name },
          });
        }
      },
    };
  },
};

export default rule;
