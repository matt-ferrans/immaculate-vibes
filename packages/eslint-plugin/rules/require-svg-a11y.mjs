// Requires every inline `<svg>` to state what assistive technology should do
// with it: hide it (`aria-hidden`, not `"false"`) or name it (`aria-label`,
// `aria-labelledby`, or a `<title>` child). A `role` alone names nothing, so it
// does not count.
//
// Why: an `<svg>` with neither is exposed as an unnamed graphic. Screen
// readers then read nothing useful, or announce "image" with no name. Icon
// helpers often render inside a wrapper that is already `aria-hidden`, so a
// bare `<svg>` works by accident until the same helper is reused outside that
// wrapper. Making the choice on the `<svg>` itself keeps the icon correct
// wherever it renders.
//
// A spread (`<svg {...props}>`) is left alone: the caller passes the choice.
//
// Options: none.

/** True for `""`, `{""}` and an empty template literal: values that name nothing. */
function isEmptyValue(value) {
  if (value?.type === "Literal") return String(value.value).trim() === "";
  if (value?.type !== "JSXExpressionContainer") return false;
  const e = value.expression;
  if (e.type === "Literal") return String(e.value).trim() === "";
  return e.type === "TemplateLiteral" && e.expressions.length === 0 && e.quasis[0].value.cooked.trim() === "";
}

/**
 * True when the element has an attribute of this name whose value is not an
 * empty string: `aria-label=""` names nothing.
 */
function hasAttr(attrs, name) {
  return attrs.some(
    (a) =>
      a.type === "JSXAttribute" &&
      a.name.name === name &&
      !isEmptyValue(a.value),
  );
}

/**
 * True when `aria-hidden` is present and not literally false. `aria-hidden`,
 * `aria-hidden="true"` and `aria-hidden={true}` hide; `aria-hidden="false"`
 * and `aria-hidden={false}` expose the graphic again.
 */
function isHidden(attrs) {
  const attr = attrs.find(
    (a) => a.type === "JSXAttribute" && a.name.name === "aria-hidden",
  );
  if (!attr) return false;
  const { value } = attr;
  if (value === null) return true;
  if (value.type === "Literal") return value.value !== "false" && value.value !== false;
  if (value.type === "JSXExpressionContainer" && value.expression.type === "Literal") {
    return value.expression.value !== false && value.expression.value !== "false";
  }
  return true;
}

/** True when the element has a direct `<title>` child, the SVG's own name. */
function hasTitleChild(node) {
  return node.children.some(
    (c) => c.type === "JSXElement" && c.openingElement.name.name === "title",
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require an inline <svg> to be hidden (aria-hidden) or named (aria-label, aria-labelledby, or a <title> child).",
    },
    schema: [],
    messages: {
      unlabeled:
        'An inline <svg> must be hidden or named. Add aria-hidden="true" to a decorative icon, or role="img" with aria-label (or a <title> child) for one that carries meaning.',
    },
  },
  create(context) {
    return {
      JSXElement(node) {
        const opening = node.openingElement;
        if (opening.name.type !== "JSXIdentifier" || opening.name.name !== "svg") return;
        const attrs = opening.attributes;
        if (attrs.some((a) => a.type === "JSXSpreadAttribute")) return;
        const named =
          hasAttr(attrs, "aria-label") ||
          hasAttr(attrs, "aria-labelledby") ||
          hasTitleChild(node);
        if (!isHidden(attrs) && !named) {
          context.report({ node: opening, messageId: "unlabeled" });
        }
      },
    };
  },
};

export default rule;
