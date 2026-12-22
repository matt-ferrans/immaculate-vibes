// Shared test setup for the @iv/eslint-plugin suites (not itself a test file:
// the runner globs `*.test.mjs`).
//
// - wires ESLint's RuleTester to node:test, so a failing case fails a test;
// - `jsTester` / `jsxTester`: espree, ES latest, module, with or without JSX;
// - `tsTypeArgParser`: a tiny stub parser that lets espree read a tagged
//   template's TypeScript type argument (`sql<number>`...``), the one piece of
//   TS syntax no-uncast-bigint-sql needs. typescript-eslint is not installed.

import { describe, it } from "node:test";
import { Linter, RuleTester } from "eslint";
import * as espree from "espree";
import plugin from "../index.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

/** A RuleTester over plain JS (espree, latest, module). */
export const jsTester = new RuleTester({
  languageOptions: { ecmaVersion: "latest", sourceType: "module" },
});

/** A RuleTester over JS + JSX. */
export const jsxTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

// `tag<Type>` immediately followed by a template's opening backtick.
const TYPE_ARG = /\b([A-Za-z_$][\w$]*)<([^<>`]*)>(?=`)/g;

/** A minimal TS type node for one member of a type-argument union. */
function typeMember(text) {
  const t = text.trim();
  if (t === "number") return { type: "TSNumberKeyword" };
  if (t === "string") return { type: "TSStringKeyword" };
  if (t === "null") return { type: "TSNullKeyword" };
  return { type: "TSTypeReference", typeName: { type: "Identifier", name: t } };
}

/** A TS type node for a type-argument text (`number`, `number | null`, ...). */
function typeNode(text) {
  const parts = text.split("|");
  return parts.length === 1
    ? typeMember(parts[0])
    : { type: "TSUnionType", types: parts.map(typeMember) };
}

/** Visit every AST node under `node`. */
function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const n of node) walk(n, visit);
    return;
  }
  if (typeof node.type === "string") visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    walk(node[key], visit);
  }
}

/**
 * Stub parser: blanks `<Type>` after a template tag (offsets preserved), parses
 * with espree, then attaches `typeArguments` (as typescript-eslint does) to the
 * matching TaggedTemplateExpression. Visitor keys keep the fake type nodes out
 * of traversal.
 */
export const tsTypeArgParser = {
  meta: { name: "iv-test-ts-type-arg-stub", version: "0.0.0" },
  parseForESLint(code, options = {}) {
    const typeArgs = new Map();
    const stripped = code.replace(TYPE_ARG, (match, tag, args, offset) => {
      typeArgs.set(offset + tag.length, args);
      return tag + " ".repeat(match.length - tag.length);
    });
    const ast = espree.parse(stripped, {
      ...options,
      ecmaVersion: "latest",
      sourceType: "module",
      range: true,
      loc: true,
      tokens: true,
      comment: true,
    });
    walk(ast, (node) => {
      if (node.type === "TaggedTemplateExpression" && typeArgs.has(node.tag.range[1])) {
        node.typeArguments = {
          type: "TSTypeParameterInstantiation",
          params: [typeNode(typeArgs.get(node.tag.range[1]))],
        };
      }
    });
    return {
      ast,
      visitorKeys: { ...espree.VisitorKeys, TaggedTemplateExpression: ["tag", "quasi"] },
    };
  },
};

/** A RuleTester whose parser understands `tag<Type>`...``. */
export const tsStubTester = new RuleTester({
  languageOptions: { parser: tsTypeArgParser },
});

/**
 * The message ids (or messages, for a fatal parse error) plugin rule `name`
 * reports on `code`, linted as JSX-enabled JS (or with `parser`).
 */
export function reportIds(name, code, { options, parser, filename } = {}) {
  const languageOptions = parser
    ? { parser }
    : { parserOptions: { ecmaFeatures: { jsx: true } } };
  return new Linter()
    .verify(
      code,
      [
        {
          plugins: { iv: plugin },
          languageOptions,
          rules: { [`iv/${name}`]: options ? ["error", options] : "error" },
        },
      ],
      filename,
    )
    .map((m) => m.messageId ?? m.message);
}
