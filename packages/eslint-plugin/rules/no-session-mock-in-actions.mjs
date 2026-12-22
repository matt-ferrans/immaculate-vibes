// Bans mocking the session / auth module in server-action (or handler) tests.
//
// Stubbing the auth layer deletes the very boundary the action exists to
// defend — if the session check is replaced with a hard-coded return value,
// the test passes even if the action drops its auth check entirely. Mock only
// the request boundary (cookies/headers) and sign in through a real session
// helper that issues a real signed token instead. See
// docs/testing-obligations.md → "Auth is not mockable".
//
// Options: `{ modules: string[] }` — the import specifiers that count as the
// auth boundary. Defaults cover the common Next.js `@/lib/...` layout; set
// them to your project's own session module(s).

const DEFAULT_MODULES = ["@/lib/session", "@/lib/auth/session", "@/lib/auth"];

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow vi.mock() of the session/auth module in action tests — stubbing the auth boundary defeats the point of the test.",
    },
    schema: [
      {
        type: "object",
        properties: {
          modules: { type: "array", items: { type: "string" }, minItems: 1 },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      noSessionMock:
        "Do not vi.mock({{module}}) in action tests. The auth gate is what the action exists to defend; stubbing it deletes the test's value. Sign in through a real session helper instead (see docs/testing-obligations.md).",
    },
  },
  create(context) {
    const targeted = new Set(context.options[0]?.modules ?? DEFAULT_MODULES);
    return {
      CallExpression(node) {
        if (
          node.callee.type !== "MemberExpression" ||
          node.callee.object.type !== "Identifier" ||
          node.callee.object.name !== "vi" ||
          node.callee.property.type !== "Identifier" ||
          !["mock", "doMock"].includes(node.callee.property.name)
        ) {
          return;
        }
        const [arg] = node.arguments;
        if (!arg || arg.type !== "Literal" || typeof arg.value !== "string") {
          return;
        }
        if (targeted.has(arg.value)) {
          context.report({
            node,
            messageId: "noSessionMock",
            data: { module: JSON.stringify(arg.value) },
          });
        }
      },
    };
  },
};
