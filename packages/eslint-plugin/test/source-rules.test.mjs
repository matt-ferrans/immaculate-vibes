// RuleTester suites for the documentation and security rules of
// @iv/eslint-plugin: require-exported-jsdoc, no-raw-token-nanoid,
// no-iso-text-compare, no-uncast-bigint-sql.

import { test } from "node:test";
import assert from "node:assert/strict";
import { jsTester, tsStubTester, reportIds } from "./_helpers.mjs";
import requireExportedJsdoc from "../rules/require-exported-jsdoc.mjs";
import noRawTokenNanoid from "../rules/no-raw-token-nanoid.mjs";
import noIsoTextCompare from "../rules/no-iso-text-compare.mjs";
import noUncastBigintSql from "../rules/no-uncast-bigint-sql.mjs";

const missing = (kind, name) => ({ messageId: "missing", data: { kind, name } });

jsTester.run("require-exported-jsdoc", requireExportedJsdoc, {
  valid: [
    "/** Does x. */\nexport function foo() {}",
    "/** Does x. */\nexport async function foo() {}",
    "/** @returns {number} */\nexport const f = () => 1;",
    "/**\n * Multi-line doc.\n */\nexport const f = function () {};",
    "/** A widget. */\nexport class A {}",
    "/** A widget. */\nexport const A = class {};",
    "/** Memoized. */\nexport const C = memo((p) => null);",
    "/** Default. */\nexport default function () {}",
    "/** Default. */\nexport default class {}",
    // Non-function exports and specifier blocks are out of scope.
    "export const x = 1;",
    "export const obj = { a() {} };",
    "function foo() {}\nexport { foo };",
    'export * from "./x";',
    "export default { a: 1 };",
    // A call that is not a known wrapper returns data.
    "export const list = items.map((i) => i);",
    "export const C = observer(() => null);",
    "export const C = Foo.memo(() => null);",
    // `wrappers` replaces the defaults.
    { code: "export const C = memo(() => null);", options: [{ wrappers: ["observer"] }] },
    // `wrapperNamespaces` replaces the default `React`.
    {
      code: "export const C = React.memo(() => null);",
      options: [{ wrapperNamespaces: ["Preact"] }],
    },
  ],
  invalid: [
    { code: "export function foo() {}", errors: [missing("function", "'foo'")] },
    { code: "// does foo\nexport function foo() {}", errors: [missing("function", "'foo'")] },
    { code: "/* does foo */\nexport function foo() {}", errors: [missing("function", "'foo'")] },
    { code: "/** */\nexport function foo() {}", errors: [missing("function", "'foo'")] },
    { code: "/**\n *\n */\nexport function foo() {}", errors: [missing("function", "'foo'")] },
    // The doc must sit immediately before the export.
    {
      code: "/** Doc for a. */\nconst a = 1;\nexport function foo() {}",
      errors: [missing("function", "'foo'")],
    },
    { code: "export const f = () => {};", errors: [missing("function", "'f'")] },
    { code: "export const f = function () {};", errors: [missing("function", "'f'")] },
    { code: "export const a = 1, f = () => 1;", errors: [missing("function", "'f'")] },
    { code: "export const C = memo((p) => null);", errors: [missing("function", "'C'")] },
    {
      code: "export const C = React.forwardRef(function (p, r) { return null; });",
      errors: [missing("function", "'C'")],
    },
    { code: "export const C = memo(forwardRef(() => null));", errors: [missing("function", "'C'")] },
    { code: "export const C = cache(async () => 1);", errors: [missing("function", "'C'")] },
    { code: "export const C = lazy(() => import('./x'));", errors: [missing("function", "'C'")] },
    { code: "export const C = unstable_cache(() => 1);", errors: [missing("function", "'C'")] },
    { code: "export class A {}", errors: [missing("class", "'A'")] },
    { code: "export const A = class {};", errors: [missing("class", "'A'")] },
    { code: "export default function () {}", errors: [missing("function", "'default export'")] },
    { code: "export default function named() {}", errors: [missing("function", "'named'")] },
    { code: "export default () => {};", errors: [missing("function", "'default export'")] },
    { code: "export default class {}", errors: [missing("class", "'default export'")] },
    { code: "export default memo(() => null);", errors: [missing("function", "'default export'")] },
    {
      code: "export const C = observer(() => null);",
      options: [{ wrappers: ["observer"] }],
      errors: [missing("function", "'C'")],
    },
    {
      code: "export const C = Preact.memo(() => null);",
      options: [{ wrapperNamespaces: ["Preact"] }],
      errors: [missing("function", "'C'")],
    },
  ],
});

const NANOID = 'import { nanoid } from "nanoid";\n';
const dflt = { fn: "newToken", module: "your token module" };

jsTester.run("no-raw-token-nanoid", noRawTokenNanoid, {
  valid: [
    `${NANOID}const id = nanoid();`,
    `${NANOID}const user = { id: nanoid() };`,
    `${NANOID}const tokens = list.map(() => newToken());`,
    // An unrelated local `nanoid` is not the package's.
    "function nanoid(n) { return n; }\nconst token = nanoid(32);",
    // A comparison yields a boolean, not a token.
    "const tokenFlag = Math.random() < 0.5;",
    // A call that consumes the random value is not the token.
    "const token = pick(Math.random());",
    "const id = Math.random();",
    'import { urlAlphabet } from "nanoid";',
    // allowedFiles exempts the token module itself.
    {
      code: `${NANOID}export const newToken = () => nanoid(32);`,
      filename: "src/lib/tokens.js",
      options: [{ allowedFiles: ["src/lib/*.js"] }],
    },
    {
      code: `${NANOID}export const newToken = () => nanoid(32);`,
      filename: "/repo/src/lib/tokens.js",
      options: [{ allowedFiles: ["**/tokens.{js,ts}"] }],
    },
    // tokenNamePattern replaces "token".
    { code: `${NANOID}const token = nanoid();`, options: [{ tokenNamePattern: "secret" }] },
  ],
  invalid: [
    {
      code: `${NANOID}const id = nanoid(10);`,
      errors: [{ messageId: "sizedNanoid", data: dflt }],
    },
    {
      code: 'import nano from "nanoid";\nconst id = nano(32);',
      errors: [{ messageId: "sizedNanoid" }],
    },
    {
      code: `${NANOID}const id = nanoid(10);`,
      filename: "src/other.js",
      options: [{ allowedFiles: ["src/lib/tokens.js"] }],
      errors: [{ messageId: "sizedNanoid" }],
    },
    {
      code: `${NANOID}const id = nanoid(10);`,
      options: [{ tokenFunction: "mintToken", tokenModule: "src/lib/tokens.ts" }],
      errors: [
        { messageId: "sizedNanoid", data: { fn: "mintToken", module: "src/lib/tokens.ts" } },
      ],
    },
    {
      code: 'import { nanoid as gen } from "nanoid";\nconst token = gen();',
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: 'import * as n from "nanoid";\nconst token = n.nanoid();',
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}const TOKEN = nanoid();`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "TOKEN" } }],
    },
    {
      code: `${NANOID}let resetToken;\nresetToken = nanoid();`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "resetToken" } }],
    },
    {
      code: `${NANOID}review.token = nanoid();`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}review["token"] = nanoid();`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}const row = { token: nanoid() };`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}const row = { "inviteToken": nanoid() };`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "inviteToken" } }],
    },
    {
      code: `${NANOID}class A { token = nanoid(); }`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}function f(token = nanoid()) { return token; }`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}const { token = nanoid() } = opts;`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}function makeToken() { return nanoid(); }`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "makeToken" } }],
    },
    {
      code: `${NANOID}const makeToken = () => nanoid();`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "makeToken" } }],
    },
    {
      code: `${NANOID}const o = { makeToken() { return nanoid(); } };`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "makeToken" } }],
    },
    {
      code: `${NANOID}exports.makeToken = function () { return nanoid(); };`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "makeToken" } }],
    },
    {
      code: `${NANOID}async function f() { const token = await nanoid(); }`,
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "token" } }],
    },
    {
      code: `${NANOID}const apiSecret = nanoid();`,
      options: [{ tokenNamePattern: "secret" }],
      errors: [{ messageId: "tokenNanoid", data: { ...dflt, name: "apiSecret" } }],
    },
    {
      code: 'import { nanoid } from "nanoid/non-secure";',
      errors: [{ messageId: "nonSecure", data: dflt }],
    },
    {
      code: 'export { nanoid } from "nanoid/non-secure";',
      errors: [{ messageId: "nonSecure", data: dflt }],
    },
    {
      code: 'export * from "nanoid/non-secure";',
      errors: [{ messageId: "nonSecure", data: dflt }],
    },
    {
      code: 'import { customAlphabet } from "nanoid";\nconst gen = customAlphabet("abc", 10);',
      errors: [{ messageId: "customGenerator", data: { ...dflt, name: "customAlphabet" } }],
    },
    {
      code: 'export { customRandom } from "nanoid";',
      errors: [{ messageId: "customGenerator", data: { ...dflt, name: "customRandom" } }],
    },
    {
      code: 'import * as n from "nanoid";\nn.customAlphabet("abc", 5);',
      errors: [{ messageId: "customGenerator", data: { ...dflt, name: "customAlphabet" } }],
    },
    {
      code: "const token = Math.random().toString(36).slice(2);",
      errors: [{ messageId: "tokenMathRandom", data: { ...dflt, name: "token" } }],
    },
    {
      code: "const sessionToken = `t_${Math.random()}`;",
      errors: [{ messageId: "tokenMathRandom", data: { ...dflt, name: "sessionToken" } }],
    },
    {
      code: 'const token = "t" + Math.random();',
      errors: [{ messageId: "tokenMathRandom", data: { ...dflt, name: "token" } }],
    },
    {
      code: "const token = existing ?? Math.random();",
      errors: [{ messageId: "tokenMathRandom", data: { ...dflt, name: "token" } }],
    },
    {
      code: "const token = c ? a : Math.random();",
      errors: [{ messageId: "tokenMathRandom", data: { ...dflt, name: "token" } }],
    },
    {
      code: "function genToken() { return Math.random().toString(36); }",
      errors: [{ messageId: "tokenMathRandom", data: { ...dflt, name: "genToken" } }],
    },
  ],
});

const isoErr = (op, fix = "Compare instants: Date.parse(a) > Date.parse(b).") => ({
  messageId: "isoTextCompare",
  data: { op, fix },
});

jsTester.run("no-iso-text-compare", noIsoTextCompare, {
  valid: [
    "a.createdAt < b.createdAt;",
    "Date.parse(x) > now.getTime();",
    "expiresAt === nowIso;",
    "function f(now) { return expiresAt > now; }",
    "const now = Date.now(); expiresAt > now;",
    "const isolated = 1; isolated > 0;",
    "obj[key] > 1;",
    // isoNamePattern replaces the default.
    { code: "x > nowIso;", options: [{ isoNamePattern: "At$" }] },
  ],
  invalid: [
    { code: "expiresAt > nowIso;", errors: [isoErr(">")] },
    { code: "row.expiresAt <= new Date().toISOString();", errors: [isoErr("<=")] },
    {
      code: "const now = new Date().toISOString();\nif (expiresAt > now) {}",
      errors: [isoErr(">")],
    },
    {
      code: "const now = d.toISOString();\nfunction f(a) { return a < now; }",
      errors: [isoErr("<")],
    },
    { code: "startISO >= x;", errors: [isoErr(">=")] },
    { code: "iso < x;", errors: [isoErr("<")] },
    { code: "row.updatedIso > cutoff;", errors: [isoErr(">")] },
    { code: "a.toISOString() < b;", errors: [isoErr("<")] },
    {
      code: "a.createdAt < b.createdAt;",
      options: [{ isoNamePattern: "At$" }],
      errors: [isoErr("<")],
    },
    {
      code: "expiresAt > nowIso;",
      options: [{ compareHelper: "compareInstants() from src/lib/time" }],
      errors: [isoErr(">", "Use compareInstants() from src/lib/time.")],
    },
  ],
});

// Under plain JS (espree) there is no type argument to read, so the rule is
// inert: a `sql`...`` over count() without `<number>` is never reported.
jsTester.run("no-uncast-bigint-sql (plain JS: inert)", noUncastBigintSql, {
  valid: [
    "const n = sql`select count(*) from t`;",
    "const n = sql`avg(${t.score})`;",
    "const n = db.select({ c: sql`count(*)` });",
  ],
  invalid: [],
});

// With a stub parser that attaches the TS type argument (see _helpers.mjs).
tsStubTester.run("no-uncast-bigint-sql (TS type argument)", noUncastBigintSql, {
  valid: [
    "sql<number>`count(*)::int`;",
    "sql<number>`count(*)::integer`;",
    "sql<number>`  count(*) :: int4  `;",
    "sql<number>`count(*)::double precision`;",
    "sql<number>`(count(*) filter (where ${t.done}))::int`;",
    "sql<number>`cast(count(*) as int)`;",
    "sql<number>`avg(${t.score})::float8`;",
    "sql<number>`coalesce(sum(${t.n}), 0)::int`;",
    "sql<number>`count(*)`.mapWith(Number);",
    "sql<string>`count(*)`;",
    "sql`count(*)`;",
    "sql<number>`${t.n} + 1`;",
    "sql<Row>`count(*)`;",
    "other<number>`count(*)`;",
    { code: "sql<number>`count(*)`;", options: [{ tags: ["db"] }] },
    {
      code: "sql<number>`count(*)`.decode(Number);",
      options: [{ decoderMethods: ["decode"] }],
    },
  ],
  invalid: [
    { code: "sql<number>`count(*)`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number | null>`avg(${t.score})`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<null | number>`sum(${t.n})`;", errors: [{ messageId: "uncastBigint" }] },
    // A cast that reaches only part of the expression does not count.
    { code: "sql<number>`sum(${t.n}::int)`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`count(*) + 1::int`;", errors: [{ messageId: "uncastBigint" }] },
    {
      code: "sql<number>`count(*) filter (where ${t.done})::int`;",
      errors: [{ messageId: "uncastBigint" }],
    },
    { code: "sql<number>`row_number() over (order by ${t.id})`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`rank() over (order by x)`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`dense_rank() over (order by x)`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`extract(epoch from now())`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`stddev_samp(x)`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`variance(x)`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`${t.n}::bigint`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`x::numeric`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`cast(count(*) as bigint)`;", errors: [{ messageId: "uncastBigint" }] },
    { code: "sql<number>`COUNT(*)`;", errors: [{ messageId: "uncastBigint" }] },
    {
      code: "db<number>`count(*)`;",
      options: [{ tags: ["db"] }],
      errors: [{ messageId: "uncastBigint" }],
    },
    {
      code: "sql<number>`count(*)`.mapWith(Number);",
      options: [{ decoderMethods: ["decode"] }],
      errors: [{ messageId: "uncastBigint" }],
    },
  ],
});

test("the TS stub parser is what makes no-uncast-bigint-sql report (sanity)", () => {
  // Same source, espree: `sql<number>` parses as comparisons, nothing reported.
  assert.deepEqual(reportIds("no-uncast-bigint-sql", "sql<number>`count(*)`;"), []);
});
