// Bans ordering an ISO-8601 timestamp string with `<`, `<=`, `>` or `>=`.
//
// Why: two timestamp strings only order correctly as text when they share one
// exact format. A database timestamp read back as text often does not: a
// Postgres `timestamptz` in string mode reads as `"2026-11-18 23:00:00+00"`,
// while `new Date().toISOString()` is `"2026-11-18T10:00:00.000Z"`. Compared
// as text, the space at character 10 sorts before the `T`, so on the same UTC
// day every stored value reads as earlier than "now": a link that expires at
// 23:00 counts as expired at 10:00. Compare instants (epoch milliseconds, or a
// project helper) instead. Two values of the same named shape (`a.createdAt <
// b.createdAt`) are not flagged.
//
// Flagged: an operand the rule can see is an ISO string, by its name (see
// `isoNamePattern`), by a `.toISOString()` call, or by a `const`/`let`/`var`
// binding initialized with one:
//
//   expiresAt > nowIso
//   row.expiresAt <= new Date().toISOString()
//   const now = new Date().toISOString(); … expiresAt > now
//
// Not flagged: `Date.parse(x) > now.getTime()`, `a.deletedAt < b.deletedAt`.
// Known gap: a parameter carrying an ISO string under a plain name is
// invisible; name such parameters to match `isoNamePattern`.
//
// Options (all optional):
//   - isoNamePattern: string  RegExp source for a name that holds an ISO string
//                             (default "(?:Iso|ISO)$|^iso$")
//   - compareHelper: string   a project helper to name in the message, e.g.
//                             "compareInstants() from src/lib/time"

const DEFAULT_ISO_NAME_PATTERN = "(?:Iso|ISO)$|^iso$";

/** Whether `node` is a non-computed `.toISOString()` call. */
function isToIsoCall(node) {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "toISOString"
  );
}

/** The variable `name` resolves to from `scope`, walking outward, or null. */
function findVariable(scope, name) {
  for (let s = scope; s; s = s.upper) {
    const variable = s.set.get(name);
    if (variable) return variable;
  }
  return null;
}

/**
 * Whether the identifier `node` is bound by a declarator whose initializer is a
 * `.toISOString()` call. A parameter, an import, or an unresolved global has
 * no such declarator and is not flagged.
 */
function isIsoBinding(context, node) {
  const sourceCode = context.sourceCode ?? context.getSourceCode();
  const variable = findVariable(sourceCode.getScope(node), node.name);
  if (!variable) return false;
  return variable.defs.some(
    (def) =>
      def.type === "Variable" &&
      def.node.type === "VariableDeclarator" &&
      def.node.id.type === "Identifier" &&
      def.node.init !== null &&
      isToIsoCall(def.node.init),
  );
}

/** Whether `node` is an ISO-8601 string by name, binding, or a `.toISOString()` call. */
function isIsoOperand(context, node, isIsoName) {
  if (node.type === "Identifier") {
    return isIsoName(node.name) || isIsoBinding(context, node);
  }
  if (node.type === "MemberExpression" && !node.computed) {
    return node.property.type === "Identifier" && isIsoName(node.property.name);
  }
  return isToIsoCall(node);
}

const ORDERING = new Set(["<", "<=", ">", ">="]);

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow ordering an ISO-8601 timestamp string with < / > / <= / >=; compare instants instead.",
    },
    schema: [
      {
        type: "object",
        properties: {
          isoNamePattern: { type: "string" },
          compareHelper: { type: "string" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      isoTextCompare:
        "Do not order an ISO timestamp string with `{{op}}`. Timestamp text from a database may use another format (`2026-11-18 23:00:00+00` sorts before `2026-11-18T…` on the same day). {{fix}}",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const isoName = new RegExp(options.isoNamePattern ?? DEFAULT_ISO_NAME_PATTERN);
    const isIsoName = (name) => isoName.test(name);
    const fix = options.compareHelper
      ? `Use ${options.compareHelper}.`
      : "Compare instants: Date.parse(a) > Date.parse(b).";
    return {
      BinaryExpression(node) {
        if (!ORDERING.has(node.operator)) return;
        if (
          !isIsoOperand(context, node.left, isIsoName) &&
          !isIsoOperand(context, node.right, isIsoName)
        ) {
          return;
        }
        context.report({ node, messageId: "isoTextCompare", data: { op: node.operator, fix } });
      },
    };
  },
};

export default rule;
