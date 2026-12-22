// In a client module, a handler that catches an awaited rejection must first
// let the framework's navigation errors through.
//
// Why: in frameworks where a server function navigates by throwing (Next.js
// `redirect()` / `notFound()`), the awaited promise on the client rejects with
// a navigation error. The router starts the navigation itself, but the
// rejection still reaches the caller, and a handler that treats it as a
// failure runs its failure path for a navigation already under way: it
// flashes "Something went wrong", reports the redirect to an error tracker as
// a crash, or (a retrying autosave) calls the server function again. Agents
// write `try { await action() } catch { setError(...) }` by reflex.
//
// Two shapes are checked:
//   - a `catch (err)` clause whose `try` block awaits (outside any nested
//     function); a `try` with no `await` cannot see a rejection and is skipped;
//   - a `.catch((err) => { … })` callback, which must have a block body.
// The handler must take its error as a parameter and its FIRST statement must
// be one of:
//   - `rethrow(err);`  where `rethrow` is a name in `rethrowFunctions`
//     (default `unstable_rethrow` from next/navigation), or
//   - `if (guard(err)) throw err;`  where `guard` is in `guardFunctions`
//     (default `isRedirectError`, `isNotFoundError`); several guards may be
//     joined with `||`.
// A rethrow at the end is not enough: an early `return` before it still
// swallows the navigation.
//
// A handler whose failure path is itself the right answer says so with a
// `// <excuseComment>: <why>` comment on one of the two lines above the
// `catch` / `.catch` (default marker `navigation-handled`).
//
// Options (all optional):
//   - rethrowFunctions: string[]  default ["unstable_rethrow"]
//   - guardFunctions: string[]    default ["isRedirectError", "isNotFoundError"]
//   - clientOnly: boolean         default true: apply only to modules whose
//                                 directive prologue holds "use client"
//   - excuseComment: string       default "navigation-handled"
//
// Helper names match by their imported name (an aliased import is followed) or
// by a local identifier of the same name. A hook module with no "use client"
// line of its own is out of reach under `clientOnly`: the rule sees one file,
// not who imports it.

import { isUseClientProgram } from "./_ast.mjs";

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);
const DEFAULT_RETHROW = ["unstable_rethrow"];
const DEFAULT_GUARDS = ["isRedirectError", "isNotFoundError"];
/** How far above the `catch` an excuse comment may end. */
const EXCUSE_LOOKBACK_LINES = 2;

/** True when `node` holds an `await` (or `for await`) outside any nested function. */
function awaitsDirectly(node) {
  if (node === null || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some(awaitsDirectly);
  if (node.type === "AwaitExpression") return true;
  if (node.type === "ForOfStatement" && node.await) return true;
  if (FUNCTION_TYPES.has(node.type)) return false;
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    const child = node[key];
    if (child && typeof child === "object" && awaitsDirectly(child)) return true;
  }
  return false;
}

/** True when `call` is `<fn>(<name>)` for a callee in `names`. */
function isCallOn(call, names, name) {
  return (
    call?.type === "CallExpression" &&
    call.callee.type === "Identifier" &&
    names.has(call.callee.name) &&
    call.arguments.length === 1 &&
    call.arguments[0].type === "Identifier" &&
    call.arguments[0].name === name
  );
}

/** True when `test` is a guard call on `name`, or guard calls joined by `||`. */
function isGuardTest(test, guards, name) {
  if (test?.type === "LogicalExpression" && test.operator === "||") {
    return isGuardTest(test.left, guards, name) && isGuardTest(test.right, guards, name);
  }
  return isCallOn(test, guards, name);
}

/** True when `statement` is `throw <name>;` or `{ throw <name>; }`. */
function throwsName(statement, name) {
  const target =
    statement?.type === "BlockStatement" && statement.body.length === 1
      ? statement.body[0]
      : statement;
  return (
    target?.type === "ThrowStatement" &&
    target.argument.type === "Identifier" &&
    target.argument.name === name
  );
}

/** The `.catch(fn)` callback of a call, or null. */
function catchCallback(node) {
  const { callee } = node;
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  if (callee.property.type !== "Identifier" || callee.property.name !== "catch") {
    return null;
  }
  const [fn] = node.arguments;
  return fn && FUNCTION_TYPES.has(fn.type) ? fn : null;
}

/** Escape a string for use inside a RegExp. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "In a client module, a catch around an await, or a .catch() callback, must first rethrow the framework's navigation errors.",
    },
    schema: [
      {
        type: "object",
        properties: {
          rethrowFunctions: { type: "array", items: { type: "string" } },
          guardFunctions: { type: "array", items: { type: "string" } },
          clientOnly: { type: "boolean" },
          excuseComment: { type: "string", minLength: 1 },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      swallowsNavigation:
        "This handler treats a navigation error (a server-side redirect or not-found) as a failure. Take the error as a parameter and start the handler with {{expected}}.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const rethrowImported = options.rethrowFunctions ?? DEFAULT_RETHROW;
    const guardImported = options.guardFunctions ?? DEFAULT_GUARDS;
    const clientOnly = options.clientOnly ?? true;
    const marker = new RegExp(`${escapeRegExp(options.excuseComment ?? "navigation-handled")}:\\s*\\S`);
    const sourceCode = context.sourceCode ?? context.getSourceCode();

    // Local names bound to each helper: the configured names themselves, plus
    // any alias an import gives them.
    const rethrowNames = new Set(rethrowImported);
    const guardNames = new Set(guardImported);
    const expected = [
      ...rethrowImported.map((n) => `\`${n}(err)\``),
      ...guardImported.map((n) => `\`if (${n}(err)) throw err\``),
    ].join(" or ");

    /** The last line of every excuse comment. */
    const excuseLines = sourceCode
      .getAllComments()
      .filter((c) => marker.test(c.value))
      .map((c) => c.loc.end.line);
    /** True when an excuse comment ends just above `line`. */
    const excused = (line) =>
      excuseLines.some((end) => end < line && line - end <= EXCUSE_LOOKBACK_LINES);

    /** True when a handler with error parameter `param` and block `body` starts safely. */
    function startsWithRethrow(param, body) {
      if (param?.type !== "Identifier" || body?.type !== "BlockStatement") return false;
      const [first] = body.body;
      if (first?.type === "ExpressionStatement" && isCallOn(first.expression, rethrowNames, param.name)) {
        return true;
      }
      return (
        first?.type === "IfStatement" &&
        first.alternate === null &&
        isGuardTest(first.test, guardNames, param.name) &&
        throwsName(first.consequent, param.name)
      );
    }

    let active = !clientOnly;
    const report = (node) =>
      context.report({ node, messageId: "swallowsNavigation", data: { expected } });

    return {
      Program(program) {
        if (clientOnly) active = isUseClientProgram(program);
        for (const statement of program.body) {
          if (statement.type !== "ImportDeclaration") continue;
          for (const spec of statement.specifiers) {
            if (spec.type !== "ImportSpecifier" || spec.imported.type !== "Identifier") continue;
            if (rethrowImported.includes(spec.imported.name)) rethrowNames.add(spec.local.name);
            if (guardImported.includes(spec.imported.name)) guardNames.add(spec.local.name);
          }
        }
      },
      CatchClause(node) {
        if (!active) return;
        if (!awaitsDirectly(node.parent.block)) return;
        if (startsWithRethrow(node.param, node.body)) return;
        if (excused(node.loc.start.line)) return;
        report(node);
      },
      CallExpression(node) {
        if (!active) return;
        const fn = catchCallback(node);
        if (!fn) return;
        if (startsWithRethrow(fn.params[0], fn.body)) return;
        if (excused(node.callee.property.loc.start.line)) return;
        report(fn);
      },
    };
  },
};

export default rule;
