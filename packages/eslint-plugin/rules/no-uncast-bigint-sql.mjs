// Bans a `sql<number>` tagged template whose SQL answers bigint or numeric
// without a cast to a type the driver hands back as a JavaScript number.
//
// Why: Postgres types `count()`, `sum()` over an integer, `row_number()`,
// `rank()` and `dense_rank()` as bigint, and `avg()`, `sum()` over a numeric,
// `stddev()`, `variance()` and `extract()` as numeric. Drivers such as
// postgres-js and node-postgres return both as a STRING so no precision is
// lost. The `sql<number>` type argument is a claim nobody checks: in
// production `rank === 1` is false for "1", `total + 1` is "11", and
// `count > 0` works only by coercion. An in-process test database (PGlite)
// returns a number for the same query, so every unit test passes and the bug
// ships.
//
// Flagged: a template tagged with one of `tags`, whose type argument includes
// `number`, whose SQL calls one of the functions above (or casts to bigint /
// numeric), and whose outermost expression is not cast to an integer or float:
//
//   sql<number>`count(*)`
//   sql<number | null>`avg(${t.score})`
//
// A cast that reaches only part of the expression does not count:
// `sum(${t.n}::int)` is still bigint. The cast must cover one parenthesized
// group, one call or one token.
//
// Not flagged: `count(*)::int`, `(count(*) filter (…))::int`,
// `cast(count(*) as int)`, `avg(${t.score})::float8`, a template chained to a
// decoder (`.mapWith(Number)`), a `sql<string>` or untyped template.
//
// The rule reads the template's type argument, so it needs a TypeScript parser
// (typescript-eslint) to report anything; under plain JS it is inert.
//
// Options (all optional):
//   - tags: string[]         tag identifiers to check (default ["sql"])
//   - decoderMethods: string[] chained methods that set the value's runtime
//                            type and excuse the template (default ["mapWith"])
const PRODUCER =
  /\b(?:count|sum|avg|row_number|rank|dense_rank|extract|stddev(?:_samp|_pop)?|var(?:iance|_samp|_pop))\s*\(|::\s*(?:bigint|int8|numeric|decimal)\b/i;
const NUMBER_TYPE = String.raw`(?:smallint|int2|int4|integer|int|real|float4|float8|double\s+precision)`;
const TRAILING_CAST = new RegExp(String.raw`::\s*${NUMBER_TYPE}\s*$`, "i");
const CAST_OPEN = /^cast\s*\(/i;
const CAST_AS = new RegExp(String.raw`\bas\s+${NUMBER_TYPE}\s*$`, "i");
const CALL_HEAD = /^[A-Za-z_][\w.]*\s*\(/;
const BARE_TOKEN = /^[\w.$]+$/;

/** Whether the paren at `open` is closed by the last character of `text`. */
function closesAtEnd(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    if (text[i] === ")") depth -= 1;
    if (depth === 0) return i === text.length - 1;
  }
  return false;
}

/**
 * Whether `text` is one operand a postfix `::` cast plainly covers whole: a
 * single parenthesized group, a single call (`coalesce(…)`), or a bare token.
 * Text with a top-level operator (`count(*) + 1`) is not: its cast reaches
 * only the last operand. A trailing `filter (…)` or `over (…)` clause is not
 * either. Postgres would cast the whole aggregate there, but the rule asks for
 * parentheses so a reader need not know the grammar to see what is cast.
 */
function isSingleOperand(text) {
  if (text.startsWith("(")) return closesAtEnd(text, 0);
  const call = CALL_HEAD.exec(text);
  if (call) return closesAtEnd(text, call[0].length - 1);
  return BARE_TOKEN.test(text);
}

/**
 * Whether the template's outermost expression is cast to a type postgres-js
 * returns as a number: `<operand>::int`, or `cast(<anything> as int)` whose
 * opening paren is the one the final paren closes.
 */
function castsOutermost(raw) {
  const text = raw.trim();
  const trailing = TRAILING_CAST.exec(text);
  if (trailing) return isSingleOperand(text.slice(0, trailing.index).trim());
  const open = CAST_OPEN.exec(text);
  if (!open || !closesAtEnd(text, open[0].length - 1)) return false;
  return CAST_AS.test(text.slice(open[0].length, -1));
}

/** Whether a type annotation node is, or is a union holding, `number`. */
function claimsNumber(typeNode) {
  if (!typeNode) return false;
  if (typeNode.type === "TSNumberKeyword") return true;
  if (typeNode.type === "TSUnionType") return typeNode.types.some(claimsNumber);
  return false;
}

/** The template's SQL, each interpolation stood in for by a placeholder. */
function sqlText(quasi) {
  return quasi.quasis.map((q) => q.value.cooked ?? q.value.raw).join("$x");
}

/** Whether the template is the object of a chained decoder call (`.mapWith(…)`). */
function isDecoded(node, decoderMethods) {
  const parent = node.parent;
  return (
    parent?.type === "MemberExpression" &&
    parent.object === node &&
    parent.property.type === "Identifier" &&
    decoderMethods.has(parent.property.name)
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow a sql<number> template over a bigint or numeric result (count, sum, avg, row_number, rank) without a cast to int or float.",
    },
    schema: [
      {
        type: "object",
        properties: {
          tags: { type: "array", items: { type: "string" } },
          decoderMethods: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      uncastBigint:
        "This SQL answers bigint or numeric, which common Postgres drivers return as a string, so sql<number> is a false claim (an in-process test database may return a number, so unit tests cannot catch it). Cast the outermost expression: `count(*)::int`, `cast(… as int)`, `avg(…)::float8`, or chain a decoder such as `.mapWith(Number)`.",
    },
  },
  create(context) {
    const tags = new Set(context.options[0]?.tags ?? ["sql"]);
    const decoderMethods = new Set(context.options[0]?.decoderMethods ?? ["mapWith"]);
    return {
      TaggedTemplateExpression(node) {
        if (node.tag.type !== "Identifier" || !tags.has(node.tag.name)) return;
        const typeArgs = node.typeArguments ?? node.typeParameters;
        if (!typeArgs || !claimsNumber(typeArgs.params[0])) return;
        const text = sqlText(node.quasi);
        if (!PRODUCER.test(text)) return;
        if (castsOutermost(text)) return;
        if (isDecoded(node, decoderMethods)) return;
        context.report({ node, messageId: "uncastBigint" });
      },
    };
  },
};

export default rule;
