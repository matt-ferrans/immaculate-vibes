// Bans a polite live region that is mounted conditionally: the right side of
// `&&`, `||` or `??`, or a branch of a ternary, such as
// `{saved && <p role="status">Saved.</p>}`.
//
// Why: a screen reader announces a live region when its content CHANGES. A
// region inserted already holding its text is a new node, not a change, and
// most screen readers skip it, so a "Saved." or "Working…" line rendered under
// `&&` is silent for the reader who most needs it. Keep the region mounted and
// switch only its text: `<p role="status">{saved ? "Saved." : ""}</p>`.
//
// What counts as a live region: a JSX element with a literal `role="status"`,
// a literal `aria-live` other than "off", or an element named in
// `liveRegionComponents` (your own status component that always renders one).
// `role="alert"` is not flagged: an alert is assertive and is announced on
// insertion, which is the right shape for an error that appears.
//
// Known gaps (the rule reads one element's own position): a region inside a
// conditionally mounted parent, an early-return mount, and a role passed
// through an unlisted wrapper component or as a non-literal expression.
//
// Options: `{ liveRegionComponents?: string[] }` (default []): component names
// that always render a polite live region.

import { literalAttrValue } from "./_ast.mjs";

/** The logical operators whose right side renders only on some outcomes of the left. */
const CONDITIONAL_OPERATORS = new Set(["&&", "||", "??"]);

/**
 * True when `node` renders only under a condition: the right side of `&&`,
 * `||` or `??`, or a branch of a ternary. A fragment wrapper is looked
 * through, so `{x && <><p role="status" /></>}` is caught too.
 */
function isConditionallyMounted(node) {
  let child = node;
  let parent = node.parent;
  if (parent?.type === "JSXFragment") {
    child = parent;
    parent = parent.parent;
  }
  if (parent?.type === "LogicalExpression") {
    return CONDITIONAL_OPERATORS.has(parent.operator) && parent.right === child;
  }
  if (parent?.type === "ConditionalExpression") {
    return parent.consequent === child || parent.alternate === child;
  }
  return false;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        'Disallow a role="status" / aria-live region mounted under a condition; keep it mounted and switch its text.',
    },
    schema: [
      {
        type: "object",
        properties: {
          liveRegionComponents: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      conditional:
        'A live region mounted under a condition is not reliably announced: screen readers read a CHANGE to a region, not a new one. Keep it mounted and switch only its text. For an error that appears, use role="alert".',
    },
  },
  create(context) {
    const components = new Set(context.options[0]?.liveRegionComponents ?? []);

    /** True when this opening element declares a polite live region. */
    function isLiveRegion(opening) {
      const { name } = opening;
      if (name.type === "JSXIdentifier" && components.has(name.name)) return true;
      return opening.attributes.some((a) => {
        if (a.type !== "JSXAttribute" || a.name.type !== "JSXIdentifier") return false;
        const v = a.value === null ? undefined : literalAttrValue(a);
        if (a.name.name === "role") return v === "status";
        if (a.name.name === "aria-live") return v !== undefined && v !== "off";
        return false;
      });
    }

    return {
      JSXElement(node) {
        if (!isLiveRegion(node.openingElement)) return;
        if (isConditionallyMounted(node)) {
          context.report({ node: node.openingElement, messageId: "conditional" });
        }
      },
    };
  },
};

export default rule;
