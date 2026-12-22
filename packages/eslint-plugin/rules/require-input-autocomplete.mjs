// Requires every text-like `<input>` to state what it holds, with
// `autoComplete`.
//
// Why: on a phone, the field's `autocomplete` token decides whether the
// keyboard offers the reader's saved email, name, phone number or one-time
// code, and whether a password manager fills it. A field that says nothing
// gets the browser's guess, which on a sign-in or contact form is often the
// wrong suggestion or none (WCAG 1.3.5, Identify Input Purpose).
// `autoComplete="off"` is a valid answer: it states that nothing should fill
// the field (a search box, a filter, a free-text answer).
//
// Every `<input>` is text-like except the types a reader does not type into
// (checkbox, radio, date, file, a button, ...). That follows the browser: no
// `type`, an empty one and an unknown one are all a text field. A non-literal
// `type={...}` is checked too.
//
// A spread (`<input {...props}>`) may carry `autoComplete`, so an input with
// one is not reported as missing it. An explicit `autoComplete` written beside
// the spread is still checked: an empty or non-string one states nothing.
//
// Options: none.

/** The input types a reader does not type into, where autocomplete is moot. */
const NON_TEXT_TYPES = new Set([
  "checkbox",
  "radio",
  "range",
  "color",
  "file",
  "hidden",
  "button",
  "submit",
  "reset",
  "image",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
]);

/** A literal that is not a string (`{null}`, `{false}`, `{0}`, `{undefined}`). */
const NON_STRING = Symbol("non-string literal");

/**
 * What an attribute holds: the string for `x="v"`, `x={"v"}` or a template
 * with no `${}`; NON_STRING for any other literal or the `undefined`
 * identifier; null for a bare attribute; undefined for an expression, which
 * the caller is trusted with.
 */
function attributeValue(attr) {
  const value = attr.value;
  if (value === null) return null;
  if (value.type === "Literal") return String(value.value);
  if (value.type !== "JSXExpressionContainer") return undefined;
  const expr = value.expression;
  if (expr.type === "Literal") {
    return typeof expr.value === "string" ? expr.value : NON_STRING;
  }
  if (expr.type === "TemplateLiteral" && expr.expressions.length === 0) {
    return expr.quasis[0].value.cooked;
  }
  if (expr.type === "Identifier" && expr.name === "undefined") return NON_STRING;
  return undefined;
}

/**
 * True when the `type` attribute (or its absence) makes a field someone types
 * into. Only a literal non-text type is skipped.
 */
function isTextLike(typeAttr) {
  if (!typeAttr) return true;
  const value = attributeValue(typeAttr);
  return typeof value !== "string" || !NON_TEXT_TYPES.has(value.trim().toLowerCase());
}

/** True when an `autoComplete` value states nothing: bare, empty, or not a string. */
function statesNothing(value) {
  return (
    value === null ||
    value === NON_STRING ||
    (typeof value === "string" && value.trim() === "")
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require autoComplete on every text-like <input>, so a phone offers the right suggestion.",
    },
    schema: [],
    messages: {
      missing:
        'A text-like <input> must say what it holds: autoComplete="email", "name", "tel", "one-time-code", … or "off" when nothing should fill it.',
      empty:
        'autoComplete must name a token, or say "off"; an empty or non-string value states nothing.',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "input") return;
        const attrs = node.attributes;
        const hasSpread = attrs.some((a) => a.type === "JSXSpreadAttribute");
        const find = (name) =>
          attrs.find((a) => a.type === "JSXAttribute" && a.name.name === name);
        if (!isTextLike(find("type"))) return;
        const autoComplete = find("autoComplete");
        if (!autoComplete) {
          // The spread may carry it; only a field with none can be missing it.
          if (!hasSpread) context.report({ node, messageId: "missing" });
          return;
        }
        if (statesNothing(attributeValue(autoComplete))) {
          context.report({ node: autoComplete, messageId: "empty" });
        }
      },
    };
  },
};

export default rule;
