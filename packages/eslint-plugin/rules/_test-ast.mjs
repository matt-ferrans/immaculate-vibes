// Shared AST helpers for the test-block rules (require-assertion-count,
// no-tautological-assertions). Kept in one place so the rules agree on what
// counts as a test block and an expect() call.

const TEST_BASE_NAMES = new Set(["it", "test"]);

// Unwrap a callee expression down to its leftmost Identifier. Handles
// `it`, `it.skip`, `it.each(table)`, `it.skip.each(table)`, and the tagged
// `it.each`...`` form, all of which bottom out at the identifier `it`.
function baseIdentifierName(node) {
  let cur = node;
  while (cur) {
    switch (cur.type) {
      case "Identifier":
        return cur.name;
      case "MemberExpression":
        cur = cur.object;
        break;
      case "CallExpression":
        cur = cur.callee;
        break;
      case "TaggedTemplateExpression":
        cur = cur.tag;
        break;
      default:
        return null;
    }
  }
  return null;
}

// True when this CallExpression is the OUTERMOST call in its chain — i.e. the
// one that receives the (name, fn) arguments. For `it.each(table)(name, fn)`
// the inner `it.each(table)` call is NOT outermost (it is the callee of the
// outer call), so only the outer call is treated as the test block.
function isOutermostCall(node) {
  const p = node.parent;
  return !(p && p.type === "CallExpression" && p.callee === node);
}

/**
 * True when `node` (a CallExpression) is a test-block invocation: its callee
 * chain bottoms out at `it`/`test` and it is the outermost call that takes the
 * test callback. Correctly excludes the `it.each(table)` currying step.
 */
export function isTestBlockInvocation(node) {
  if (node.type !== "CallExpression") {
    return false;
  }
  const base = baseIdentifierName(node.callee);
  if (base === null || !TEST_BASE_NAMES.has(base)) {
    return false;
  }
  return isOutermostCall(node);
}

/** The base name ("it" | "test") of a test-block invocation, for messages. */
export function testBlockKind(node) {
  return baseIdentifierName(node.callee) ?? "it";
}

/** True when `node` is an assertion entry point: `expect(...)` or `expect.soft(...)`. */
export function isExpectCall(node) {
  const { callee } = node;
  if (callee.type === "Identifier" && callee.name === "expect") {
    return true;
  }
  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "expect" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "soft"
  );
}

/**
 * Walk the matcher chain hanging off an `expect(...)` CallExpression and
 * return `{ terminal, negated, call }`: the final matcher name (e.g.
 * "toBeDefined", "toThrow"), whether `.not` appeared anywhere, and the matcher
 * CallExpression itself (null when no matcher is called). Modifiers like `.resolves`
 * / `.rejects` are transparent.
 */
export function analyzeMatcher(expectNode) {
  let cur = expectNode;
  let negated = false;
  let terminal = null;
  let call = null;
  while (
    cur.parent &&
    cur.parent.type === "MemberExpression" &&
    cur.parent.object === cur
  ) {
    const prop = cur.parent.property;
    const name = prop && prop.type === "Identifier" ? prop.name : null;
    if (name === "not") {
      negated = true;
    }
    const grand = cur.parent.parent;
    if (grand && grand.type === "CallExpression" && grand.callee === cur.parent) {
      terminal = name;
      call = grand;
      break;
    }
    cur = cur.parent;
  }
  return { terminal, negated, call };
}
