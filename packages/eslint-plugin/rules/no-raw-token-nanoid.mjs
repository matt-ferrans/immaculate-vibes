// Bans raw security-token generation through `nanoid` or `Math.random()`, and
// steers every token mint through one project helper (default `newToken()`).
//
// Why: entity ids commonly use a bare `nanoid()` (21 chars) while security
// tokens use a longer sized call such as `nanoid(32)`. That split lives only
// in prose, so a dropped size argument on a token call (`const token =
// nanoid()`) silently cuts the token's entropy with no compile-time or runtime
// signal. Agents copy the nearest id-generation line and make exactly that
// mistake. This rule makes it a lint error:
//
//   1. Any sized `nanoid(<n>)` is flagged. Once every token routes through the
//      token helper, a sized `nanoid` should appear only in the token module
//      (exempt via `allowedFiles` or the config's `ignores`).
//   2. A bare `nanoid()` filling a token-named target (`token` property, a
//      `*token*` variable, or the return value of a `*token*` function) is
//      flagged: the "dropped the size" typo.
//   3. Any import from `nanoid/non-secure` is flagged: it draws from
//      `Math.random()`, so its output is predictable.
//   4. `customAlphabet` / `customRandom` are flagged: an arbitrary alphabet and
//      size is a hand-rolled token.
//   5. `Math.random()` flowing into a token-named target is flagged.
//
// Entity-id generation (`const id = nanoid()`) is untouched. The callee is
// resolved by its import binding from "nanoid", so aliased, default and
// namespace imports are covered and an unrelated local `nanoid` is not.
//
// Options (all optional):
//   - allowedFiles: string[]   globs (relative to the ESLint cwd) where the
//                              rule is off, e.g. ["src/lib/tokens.ts"]
//   - tokenNamePattern: string case-insensitive RegExp source a target name
//                              must match to count as a token (default "token")
//   - tokenFunction: string    the helper named in messages (default "newToken")
//   - tokenModule: string      where that helper lives, named in messages
//                              (default "your token module")

import { fileMatches } from "./_glob.mjs";

const DEFAULT_TOKEN_NAME_PATTERN = "token";

/**
 * Extract the assignment-target name for a `nanoid()` call, so a bare call can
 * be judged by intent: the variable it initializes, the variable it is assigned
 * to, or the property it fills. Returns null when the call isn't a direct
 * init/assignment/value of a named target.
 */
function targetName(start) {
  const node = outermostTransparent(start);
  const parent = node.parent;
  if (!parent) return null;
  // `const token = nanoid()`
  if (parent.type === "VariableDeclarator" && parent.init === node) {
    return parent.id.type === "Identifier" ? parent.id.name : null;
  }
  // `token = nanoid()` (re-assignment to an already-declared binding), or
  // `review.token = nanoid()` (member-expression LHS — the property name is
  // the token target).
  if (parent.type === "AssignmentExpression" && parent.right === node) {
    const { left } = parent;
    if (left.type === "Identifier") return left.name;
    if (left.type === "MemberExpression") {
      const { property } = left;
      // `obj.token = …` (non-computed identifier property)
      if (!left.computed && property.type === "Identifier") return property.name;
      // `obj["token"] = …` (computed string-literal property)
      if (
        left.computed &&
        property.type === "Literal" &&
        typeof property.value === "string"
      ) {
        return property.value;
      }
    }
    return null;
  }
  // `{ token: nanoid() }` and a class field `class A { token = nanoid(); }`
  if (
    (parent.type === "Property" || parent.type === "PropertyDefinition") &&
    parent.value === node
  ) {
    const { key } = parent;
    if (key.type === "Identifier") return key.name;
    if (key.type === "Literal" && typeof key.value === "string") return key.value;
  }
  // A default: `function f(token = nanoid()) {}` / `const { token = nanoid() } = o`
  if (parent.type === "AssignmentPattern" && parent.right === node) {
    return parent.left.type === "Identifier" ? parent.left.name : null;
  }
  // `function makeToken() { return nanoid(); }` / `const makeToken = () =>
  // nanoid()`: the returned value fills the function's name.
  if (parent.type === "ReturnStatement" && parent.argument === node) {
    return functionName(enclosingFunction(parent));
  }
  if (parent.type === "ArrowFunctionExpression" && parent.body === node) {
    return functionName(parent);
  }
  return null;
}

/**
 * Nodes that pass a value through unchanged: a TypeScript cast (`as`,
 * `satisfies`, `<T>x`, the non-null `!`) and `await`. `const token = nanoid()
 * as Token` fills `token` exactly as `const token = nanoid()` does.
 */
const TRANSPARENT = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "TSNonNullExpression",
  "AwaitExpression",
  // `nanoid?.()` wraps the call in a ChainExpression.
  "ChainExpression",
]);

/** Climb from `node` through every transparent wrapper around it. */
function outermostTransparent(node) {
  let cur = node;
  while (cur.parent && TRANSPARENT.has(cur.parent.type)) cur = cur.parent;
  return cur;
}

/** The nearest function node enclosing `node`, or null at module level. */
function enclosingFunction(node) {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (
      cur.type === "FunctionDeclaration" ||
      cur.type === "FunctionExpression" ||
      cur.type === "ArrowFunctionExpression"
    ) {
      return cur;
    }
  }
  return null;
}

/**
 * The name a function is known by: its own id, or the variable, property or
 * method it is assigned to. Null for an anonymous callback.
 */
function functionName(fn) {
  if (!fn) return null;
  if (fn.id && fn.id.type === "Identifier") return fn.id.name;
  const parent = fn.parent;
  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") {
    return parent.id.name;
  }
  // `{ makeToken() {…} }`, `class A { makeToken() {…} }`, and a class field
  // `class A { makeToken = () => … }`.
  if (
    (parent?.type === "Property" ||
      parent?.type === "MethodDefinition" ||
      parent?.type === "PropertyDefinition") &&
    parent.key.type === "Identifier"
  ) {
    return parent.key.name;
  }
  // `exports.makeToken = function () {…}` / `makeToken = () => …`
  if (parent?.type === "AssignmentExpression" && parent.right === fn) {
    const { left } = parent;
    if (left.type === "Identifier") return left.name;
    if (
      left.type === "MemberExpression" &&
      !left.computed &&
      left.property.type === "Identifier"
    ) {
      return left.property.name;
    }
  }
  return null;
}

/**
 * Expressions a random value flows through on its way to a target unchanged in
 * kind: `Math.random().toString(36).slice(2)`, `` `t_${Math.random()}` ``,
 * `"t" + Math.random()`, `x ?? Math.random()`, `c ? a : Math.random()`.
 */
const VALUE_WRAPPERS = new Set([
  "MemberExpression",
  "CallExpression",
  "TemplateLiteral",
  "BinaryExpression",
  "LogicalExpression",
  "ConditionalExpression",
  "ChainExpression",
  ...TRANSPARENT,
]);

/**
 * Binary operators whose result still carries the random value. A comparison
 * (`Math.random() < 0.5`) yields a boolean, not a token, so it stops the climb.
 */
const CARRYING_OPERATORS = new Set(["+", "-", "*", "/", "%", "**"]);

/**
 * Climb from a `Math.random()` call to the outermost expression that still
 * carries its value, so `targetName` can judge what that value fills. Stops at
 * a call that takes the random value as an ARGUMENT (`pick(Math.random())`):
 * there the value is consumed, not passed through.
 */
function carriedValue(node) {
  let cur = node;
  while (cur.parent && VALUE_WRAPPERS.has(cur.parent.type)) {
    const p = cur.parent;
    if (p.type === "CallExpression" && p.callee !== cur) break;
    if (p.type === "MemberExpression" && p.object !== cur) break;
    if (p.type === "BinaryExpression" && !CARRYING_OPERATORS.has(p.operator)) break;
    // `c ? Math.random() : x` carries it; `Math.random() ? a : b` tests it.
    if (p.type === "ConditionalExpression" && p.test === cur) break;
    cur = p;
  }
  return cur;
}

/** True for a `Math.random()` call. */
function isMathRandom(node) {
  const { callee } = node;
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Math" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "random"
  );
}

/** True for the "nanoid" package or one of its subpath entry points. */
function isNanoidSource(source) {
  return source === "nanoid" || source.startsWith("nanoid/");
}

/** nanoid exports that build a generator of arbitrary alphabet and size. */
const CUSTOM_GENERATORS = new Set(["customAlphabet", "customRandom"]);

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow raw token generation via nanoid() or Math.random(); require one token helper so a dropped size argument cannot silently weaken a token.",
    },
    schema: [
      {
        type: "object",
        properties: {
          allowedFiles: { type: "array", items: { type: "string" } },
          tokenNamePattern: { type: "string" },
          tokenFunction: { type: "string" },
          tokenModule: { type: "string" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      sizedNanoid:
        "Do not call nanoid() with a size argument outside the token module. Generate security tokens with {{fn}}() from {{module}} so the length is guaranteed; entity ids use a bare nanoid().",
      tokenNanoid:
        "This nanoid() fills a token target ('{{name}}') with no guaranteed length; a bare nanoid() is 21 chars and silently weakens the token. Use {{fn}}() from {{module}}.",
      nonSecure:
        "Do not import from 'nanoid/non-secure': it draws from Math.random(), so its ids are predictable. Import { nanoid } from 'nanoid' for an entity id, or use {{fn}}() from {{module}} for a token.",
      customGenerator:
        "Do not build a generator with nanoid's {{name}}(): an arbitrary alphabet and size is a hand-rolled token. Use {{fn}}() from {{module}} for a token, or a bare nanoid() for an entity id.",
      tokenMathRandom:
        "Math.random() fills a token target ('{{name}}'). It is predictable, not a source of secrets. Use {{fn}}() from {{module}}.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    if (fileMatches(context, options.allowedFiles)) return {};
    const tokenName = new RegExp(options.tokenNamePattern ?? DEFAULT_TOKEN_NAME_PATTERN, "i");
    const fn = options.tokenFunction ?? "newToken";
    const module = options.tokenModule ?? "your token module";
    /** True when `name` reads as a security-token identifier. */
    const isTokenName = (name) => typeof name === "string" && tokenName.test(name);
    /** Report with the helper names merged into the message data. */
    const report = (node, messageId, data = {}) =>
      context.report({ node, messageId, data: { fn, module, ...data } });

    // Local names bound to the `nanoid` export of the "nanoid" package.
    const nanoidBindings = new Set();
    // Local names of `import * as ns from "nanoid"`.
    const namespaceBindings = new Set();

    /** True when `callee` calls the "nanoid" package's `nanoid` export. */
    function isNanoidCallee(callee) {
      if (callee.type === "Identifier") return nanoidBindings.has(callee.name);
      return (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.object.type === "Identifier" &&
        namespaceBindings.has(callee.object.name) &&
        callee.property.type === "Identifier" &&
        callee.property.name === "nanoid"
      );
    }

    return {
      // A re-export hands nanoid's generators to every importer of this module.
      "ExportNamedDeclaration, ExportAllDeclaration"(node) {
        const source = node.source?.value;
        if (typeof source !== "string" || !isNanoidSource(source)) return;
        if (node.exportKind === "type") return;
        if (source === "nanoid/non-secure") {
          report(node, "nonSecure");
          return;
        }
        for (const spec of node.specifiers ?? []) {
          const local = spec.local;
          if (local?.type === "Identifier" && CUSTOM_GENERATORS.has(local.name)) {
            report(spec, "customGenerator", { name: local.name });
          }
        }
      },
      ImportDeclaration(node) {
        const source = node.source.value;
        if (typeof source !== "string" || !isNanoidSource(source)) return;
        if (node.importKind === "type") return;
        if (source === "nanoid/non-secure") {
          report(node, "nonSecure");
          return;
        }
        for (const spec of node.specifiers) {
          if (
            spec.type === "ImportSpecifier" &&
            spec.importKind !== "type" &&
            spec.imported.type === "Identifier"
          ) {
            if (spec.imported.name === "nanoid") nanoidBindings.add(spec.local.name);
            if (CUSTOM_GENERATORS.has(spec.imported.name)) {
              report(spec, "customGenerator", { name: spec.imported.name });
            }
          }
          if (spec.type === "ImportDefaultSpecifier") nanoidBindings.add(spec.local.name);
          if (spec.type === "ImportNamespaceSpecifier") namespaceBindings.add(spec.local.name);
        }
      },
      CallExpression(node) {
        const { callee } = node;
        // `ns.customAlphabet(...)` through a namespace import.
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.object.type === "Identifier" &&
          namespaceBindings.has(callee.object.name) &&
          callee.property.type === "Identifier" &&
          CUSTOM_GENERATORS.has(callee.property.name)
        ) {
          report(node, "customGenerator", { name: callee.property.name });
          return;
        }
        if (isMathRandom(node)) {
          const name = targetName(carriedValue(node));
          if (isTokenName(name)) report(node, "tokenMathRandom", { name });
          return;
        }
        if (!isNanoidCallee(callee)) return;
        if (node.arguments.length > 0) {
          report(node, "sizedNanoid");
          return;
        }
        const name = targetName(node);
        if (isTokenName(name)) report(node, "tokenNanoid", { name });
      },
    };
  },
};

export default rule;
