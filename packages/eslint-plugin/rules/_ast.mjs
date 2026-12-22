// Shared AST helpers for the production-code rules (no-unpinned-date-format,
// no-literal-smooth-scroll, rethrow-navigation-in-client-catch, and others).
// Kept in one place so the rules agree on how an options-object key, a called
// method and a JSX attribute value are read.

/** The static name of a property key, or null for a computed one or a spread. */
export function keyName(property) {
  if (property.type !== "Property" || property.computed) return null;
  if (property.key.type === "Identifier") return property.key.name;
  if (property.key.type === "Literal") return String(property.key.value);
  return null;
}

/**
 * The method name a call invokes (`a.b.scrollTo(...)` and `a.b["scrollTo"](...)`
 * → `scrollTo`), or null when it is not static.
 */
export function calleeName(callee) {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type !== "MemberExpression") return null;
  const { property } = callee;
  if (!callee.computed) return property.type === "Identifier" ? property.name : null;
  return property.type === "Literal" && typeof property.value === "string"
    ? property.value
    : null;
}

/** True when the program's directive prologue holds `"use client"`. */
export function isUseClientProgram(program) {
  for (const statement of program.body) {
    if (statement.type !== "ExpressionStatement" || statement.directive === undefined) {
      return false;
    }
    if (statement.directive === "use client") return true;
  }
  return false;
}

/**
 * The literal string a JSX attribute holds: `""` for a bare attribute, the
 * string for `x="v"` or `x={"v"}`, undefined for any other expression.
 */
export function literalAttrValue(attr) {
  const { value } = attr;
  if (value === null) return "";
  if (value.type === "Literal") return String(value.value);
  if (value.type === "JSXExpressionContainer" && value.expression.type === "Literal") {
    return String(value.expression.value);
  }
  return undefined;
}

/** True when a JSX opening element is the intrinsic element `name` (`<th>`, `<svg>`). */
export function isIntrinsic(opening, name) {
  return opening.name.type === "JSXIdentifier" && opening.name.name === name;
}

/** The JSX attribute named `name` on an opening element, or undefined. */
export function findAttr(opening, name) {
  return opening.attributes.find(
    (a) => a.type === "JSXAttribute" && a.name.type === "JSXIdentifier" && a.name.name === name,
  );
}

/** True when the opening element spreads props (`<x {...props}>`). */
export function hasSpread(opening) {
  return opening.attributes.some((a) => a.type === "JSXSpreadAttribute");
}
