// RuleTester suites for the frontend and accessibility rules of
// @iv/eslint-plugin.

import { jsTester, jsxTester } from "./_helpers.mjs";
import requireSvgA11y from "../rules/require-svg-a11y.mjs";
import requireThScope from "../rules/require-th-scope.mjs";
import requireInputAutocomplete from "../rules/require-input-autocomplete.mjs";
import noConditionalLiveRegion from "../rules/no-conditional-live-region.mjs";
import noLiteralSmoothScroll from "../rules/no-literal-smooth-scroll.mjs";
import noUnpinnedDateFormat from "../rules/no-unpinned-date-format.mjs";
import rethrowNavigationInClientCatch from "../rules/rethrow-navigation-in-client-catch.mjs";

/** Wrap a JSX snippet in an expression statement. */
const jsx = (snippet) => `const el = ${snippet};`;

jsxTester.run("require-svg-a11y", requireSvgA11y, {
  valid: [
    jsx('<svg aria-hidden="true" />'),
    jsx("<svg aria-hidden />"),
    jsx("<svg aria-hidden={true} />"),
    jsx("<svg aria-hidden={hidden} />"),
    jsx('<svg aria-label="Close" />'),
    jsx('<svg role="img" aria-label="Revenue chart" />'),
    jsx('<svg aria-labelledby="t1" />'),
    jsx("<svg><title>Chart</title><path /></svg>"),
    jsx("<svg {...props} />"),
    jsx("<Svg />"),
  ],
  invalid: [
    { code: jsx("<svg />"), errors: [{ messageId: "unlabeled" }] },
    { code: jsx('<svg role="img" />'), errors: [{ messageId: "unlabeled" }] },
    { code: jsx('<svg aria-hidden="false" />'), errors: [{ messageId: "unlabeled" }] },
    { code: jsx("<svg aria-hidden={false} />"), errors: [{ messageId: "unlabeled" }] },
    { code: jsx('<svg aria-hidden={"false"} />'), errors: [{ messageId: "unlabeled" }] },
    { code: jsx('<svg aria-label="" />'), errors: [{ messageId: "unlabeled" }] },
    { code: jsx('<svg aria-label="   " />'), errors: [{ messageId: "unlabeled" }] },
    { code: jsx('<svg aria-labelledby="" />'), errors: [{ messageId: "unlabeled" }] },
    // Only a DIRECT <title> child names the svg.
    { code: jsx("<svg><g><title>x</title></g></svg>"), errors: [{ messageId: "unlabeled" }] },
    {
      code: jsx('<div><svg viewBox="0 0 1 1"><path /></svg></div>'),
      errors: [{ messageId: "unlabeled" }],
    },
  ],
});

jsxTester.run("require-th-scope", requireThScope, {
  valid: [
    jsx('<th scope="col">A</th>'),
    jsx('<th scope="row">A</th>'),
    jsx('<th scope="colgroup">A</th>'),
    jsx('<th scope="rowgroup">A</th>'),
    jsx('<th scope={"col"}>A</th>'),
    jsx("<th scope={dir}>A</th>"),
    jsx("<th {...props}>A</th>"),
    jsx("<td>x</td>"),
    jsx("<Th>x</Th>"),
  ],
  invalid: [
    { code: jsx("<th>A</th>"), errors: [{ messageId: "missing" }] },
    {
      code: jsx('<th scope="column">A</th>'),
      errors: [{ messageId: "invalid", data: { value: "column" } }],
    },
    { code: jsx('<th scope="">A</th>'), errors: [{ messageId: "invalid", data: { value: "" } }] },
    { code: jsx("<th scope>A</th>"), errors: [{ messageId: "invalid", data: { value: "" } }] },
    {
      code: jsx('<th scope={"rows"}>A</th>'),
      errors: [{ messageId: "invalid", data: { value: "rows" } }],
    },
    {
      code: jsx('<table><thead><tr><th>A</th><th scope="col">B</th></tr></thead></table>'),
      errors: [{ messageId: "missing" }],
    },
  ],
});

const NON_TEXT_TYPES = [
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
];

jsxTester.run("require-input-autocomplete", requireInputAutocomplete, {
  valid: [
    jsx('<input autoComplete="email" />'),
    jsx('<input type="text" autoComplete="off" />'),
    jsx('<input type="password" autoComplete="current-password" />'),
    ...NON_TEXT_TYPES.map((t) => jsx(`<input type="${t}" />`)),
    jsx('<input type="CHECKBOX" />'),
    jsx('<input type=" checkbox " />'),
    jsx('<input type={"radio"} />'),
    jsx("<input {...props} />"),
    jsx("<input autoComplete={token} />"),
    jsx("<input autoComplete={`email`} />"),
    jsx("<Input />"),
    jsx("<textarea />"),
  ],
  invalid: [
    { code: jsx("<input />"), errors: [{ messageId: "missing" }] },
    { code: jsx('<input type="email" />'), errors: [{ messageId: "missing" }] },
    { code: jsx('<input type="" />'), errors: [{ messageId: "missing" }] },
    { code: jsx('<input type="unknown" />'), errors: [{ messageId: "missing" }] },
    // A non-literal type is checked too.
    { code: jsx("<input type={kind} />"), errors: [{ messageId: "missing" }] },
    { code: jsx('<input autoComplete="" />'), errors: [{ messageId: "empty" }] },
    { code: jsx('<input autoComplete="  " />'), errors: [{ messageId: "empty" }] },
    { code: jsx("<input autoComplete />"), errors: [{ messageId: "empty" }] },
    { code: jsx("<input autoComplete={null} />"), errors: [{ messageId: "empty" }] },
    { code: jsx("<input autoComplete={false} />"), errors: [{ messageId: "empty" }] },
    { code: jsx("<input autoComplete={0} />"), errors: [{ messageId: "empty" }] },
    { code: jsx("<input autoComplete={undefined} />"), errors: [{ messageId: "empty" }] },
    { code: jsx("<input autoComplete={``} />"), errors: [{ messageId: "empty" }] },
    // A spread does not excuse an explicit empty value beside it.
    { code: jsx('<input {...props} autoComplete="" />'), errors: [{ messageId: "empty" }] },
  ],
});

jsxTester.run("no-conditional-live-region", noConditionalLiveRegion, {
  valid: [
    jsx('<p role="status">{saved ? "Saved." : ""}</p>'),
    jsx('<div>{err && <p role="alert">Failed</p>}</div>'),
    jsx('<div>{x && <p aria-live="off">x</p>}</div>'),
    jsx("<div>{x && <p aria-live>x</p>}</div>"),
    jsx("<div>{x && <StatusMessage />}</div>"),
    jsx("<div>{x && <p>hi</p>}</div>"),
    jsx('<div>{x && <span />}<p role="status" /></div>'),
    jsx('<div>{render(<p role="status" />)}</div>'),
    jsx('<div>{x ? <p role={"img"} /> : null}</div>'),
  ],
  invalid: [
    {
      code: jsx('<div>{saved && <p role="status">Saved.</p>}</div>'),
      errors: [{ messageId: "conditional" }],
    },
    { code: jsx('<div>{a || <p role="status" />}</div>'), errors: [{ messageId: "conditional" }] },
    { code: jsx('<div>{a ?? <p role="status" />}</div>'), errors: [{ messageId: "conditional" }] },
    {
      code: jsx('<div>{c ? <p role="status">A</p> : null}</div>'),
      errors: [{ messageId: "conditional" }],
    },
    {
      code: jsx('<div>{c ? null : <div aria-live="polite" />}</div>'),
      errors: [{ messageId: "conditional" }],
    },
    {
      code: jsx('<div>{c && <><p role="status" /></>}</div>'),
      errors: [{ messageId: "conditional" }],
    },
    {
      code: jsx('<div>{c && <div aria-live={"assertive"} />}</div>'),
      errors: [{ messageId: "conditional" }],
    },
    {
      code: jsx('<div>{c && <p role={"status"} />}</div>'),
      errors: [{ messageId: "conditional" }],
    },
    {
      code: jsx("<div>{x && <StatusMessage />}</div>"),
      options: [{ liveRegionComponents: ["StatusMessage"] }],
      errors: [{ messageId: "conditional" }],
    },
  ],
});

const defaultScrollFix =
  'Derive it from the reader\'s preference: "auto" under prefers-reduced-motion: reduce, "smooth" otherwise.';
const smooth = (fix = defaultScrollFix) => ({ messageId: "literalSmooth", data: { fix } });

jsTester.run("no-literal-smooth-scroll", noLiteralSmoothScroll, {
  valid: [
    'el.scrollIntoView({ behavior: "auto" });',
    "el.scrollIntoView({ behavior: scrollBehavior() });",
    "el.scrollIntoView({ behavior });",
    "el.scrollIntoView({ behavior: pref });",
    'el.scrollIntoView({ block: "smooth" });',
    'el.animate({ behavior: "smooth" });',
    "el.scrollIntoView(opts);",
    'el[method]({ behavior: "smooth" });',
    "el.scrollIntoView({ behavior: `${b}` });",
    'el.scrollIntoView({ [key]: "smooth" });',
  ],
  invalid: [
    { code: 'el.scrollIntoView({ behavior: "smooth" });', errors: [smooth()] },
    { code: 'window.scrollTo({ top: 0, behavior: "smooth" });', errors: [smooth()] },
    { code: 'window.scrollBy({ top: 10, behavior: "smooth" });', errors: [smooth()] },
    { code: 'el.scroll({ behavior: "smooth" });', errors: [smooth()] },
    { code: 'scrollTo({ behavior: "smooth" });', errors: [smooth()] },
    { code: 'el["scrollIntoView"]({ behavior: "smooth" });', errors: [smooth()] },
    { code: 'el.scrollIntoView({ "behavior": "smooth" });', errors: [smooth()] },
    { code: "el.scrollIntoView({ behavior: `smooth` });", errors: [smooth()] },
    { code: 'el.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });', errors: [smooth()] },
    { code: 'el.scrollIntoView({ behavior: pref || "smooth" });', errors: [smooth()] },
    { code: 'el.scrollTo(0, { behavior: "smooth" });', errors: [smooth()] },
    { code: 'el?.scrollIntoView({ behavior: "smooth" });', errors: [smooth()] },
    {
      code: 'el.scrollIntoView({ behavior: "smooth" });',
      options: [{ helper: "scrollBehavior() from src/lib/reduced-motion" }],
      errors: [smooth("Use scrollBehavior() from src/lib/reduced-motion.")],
    },
  ],
});

const unpinned = (helper = "") => ({ messageId: "unpinned", data: { helper } });
const literalLocale = (value, constant = "a shared locale constant") => ({
  messageId: "literalLocale",
  data: { constant, value },
});
const BAN = { bannedLocaleLiterals: ["en-US"], localeConstant: "APP_LOCALE" };

jsTester.run("no-unpinned-date-format", noUnpinnedDateFormat, {
  valid: [
    'd.toLocaleDateString("en-US", { timeZone: "UTC" });',
    'd.toLocaleTimeString(LOCALE, { timeZone: TZ, hour: "2-digit" });',
    'd.toLocaleDateString("en-US", opts);',
    'd.toLocaleDateString("en-US", { ...base });',
    "d.toLocaleDateString(...args);",
    'n.toLocaleString("en-US");',
    'n.toLocaleString("en-US", { maximumFractionDigits: 2 });',
    'd.toLocaleString("en-US", { month: "short", timeZone: "UTC" });',
    'new Date().toLocaleString("en-US", { timeZone: "UTC" });',
    'new Intl.DateTimeFormat("en-US", { timeZone: "UTC" }).format(d);',
    'Intl.DateTimeFormat("en-US", { "timeZone": "UTC" });',
    "Intl.DateTimeFormat().resolvedOptions().timeZone;",
    "new Intl.DateTimeFormat().resolvedOptions();",
    'new Intl.NumberFormat("en-US");',
    // With a banned literal: a constant, another locale, or a formatToParts read.
    { code: 'd.toLocaleDateString(APP_LOCALE, { timeZone: "UTC" });', options: [BAN] },
    { code: 'new Intl.NumberFormat("de-DE");', options: [BAN] },
    {
      code: 'new Intl.DateTimeFormat("en-US", { timeZone: "UTC" }).formatToParts(d);',
      options: [BAN],
    },
  ],
  invalid: [
    { code: "d.toLocaleDateString();", errors: [unpinned()] },
    { code: 'd.toLocaleDateString("en-US");', errors: [unpinned()] },
    { code: 'd.toLocaleDateString(undefined, { timeZone: "UTC" });', errors: [unpinned()] },
    { code: 'd.toLocaleDateString(null, { timeZone: "UTC" });', errors: [unpinned()] },
    { code: 'd.toLocaleTimeString("en-US", { hour: "2-digit" });', errors: [unpinned()] },
    { code: 'd.toLocaleDateString("en-US", { timeZone: undefined });', errors: [unpinned()] },
    { code: 'd.toLocaleDateString("en-US", { timeZone: null });', errors: [unpinned()] },
    { code: "x.toLocaleString();", errors: [{ messageId: "bareToLocaleString" }] },
    { code: "x.toLocaleString(undefined);", errors: [{ messageId: "bareToLocaleString" }] },
    { code: 'new Date().toLocaleString("en-US");', errors: [unpinned()] },
    { code: 'new Date(ts).toLocaleString("en-US", { month: "short" });', errors: [unpinned()] },
    { code: 'd.toLocaleString("en-US", { month: "short" });', errors: [unpinned()] },
    { code: 'new Intl.DateTimeFormat("en-US");', errors: [unpinned()] },
    { code: 'Intl.DateTimeFormat("en-US", {});', errors: [unpinned()] },
    { code: "new Intl.DateTimeFormat();", errors: [unpinned()] },
    {
      code: 'd.toLocaleDateString("en-US");',
      options: [{ helper: "formatDate() from src/lib/dates" }],
      errors: [unpinned(", or use formatDate() from src/lib/dates")],
    },
    {
      code: 'd.toLocaleDateString("en-US", { timeZone: "UTC" });',
      options: [{ bannedLocaleLiterals: ["en-US"] }],
      errors: [literalLocale('"en-US"')],
    },
    {
      code: 'd.toLocaleDateString(["en-US"], { timeZone: "UTC" });',
      options: [BAN],
      errors: [literalLocale('["en-US"]', "APP_LOCALE")],
    },
    {
      code: 'd.toLocaleDateString(`en-US`, { timeZone: "UTC" });',
      options: [BAN],
      errors: [literalLocale("`en-US`", "APP_LOCALE")],
    },
    {
      code: 'n.toLocaleString("en-US");',
      options: [BAN],
      errors: [literalLocale('"en-US"', "APP_LOCALE")],
    },
    {
      code: 'new Intl.NumberFormat("en-US");',
      options: [BAN],
      errors: [literalLocale('"en-US"', "APP_LOCALE")],
    },
    {
      code: 'Intl.NumberFormat("en-US");',
      options: [BAN],
      errors: [literalLocale('"en-US"', "APP_LOCALE")],
    },
    {
      code: 'new Intl.RelativeTimeFormat("en-US");',
      options: [BAN],
      errors: [literalLocale('"en-US"', "APP_LOCALE")],
    },
    {
      code: 'new Intl.DateTimeFormat("en-US", { timeZone: "UTC" }).format(d);',
      options: [BAN],
      errors: [literalLocale('"en-US"', "APP_LOCALE")],
    },
    // Both axes wrong at once: unpinned (the call) and the literal (the arg).
    {
      code: 'd.toLocaleDateString("en-US");',
      options: [BAN],
      errors: [unpinned(), literalLocale('"en-US"', "APP_LOCALE")],
    },
  ],
});

const EXPECTED_DEFAULT =
  "`unstable_rethrow(err)` or `if (isRedirectError(err)) throw err` or `if (isNotFoundError(err)) throw err`";
const swallows = (expected = EXPECTED_DEFAULT) => ({
  messageId: "swallowsNavigation",
  data: { expected },
});
/** A "use client" module with `body` inside an async function. */
const client = (body) => `"use client";\nasync function f() {\n${body}\n}`;

jsTester.run("rethrow-navigation-in-client-catch", rethrowNavigationInClientCatch, {
  valid: [
    // Not a client module (clientOnly defaults to true).
    "async function f() { try { await a(); } catch (e) { setError(e); } }",
    // A try with no await cannot see a rejection.
    client("try { a(); } catch (e) { setError(e); }"),
    // An await inside a nested function is not the try's own.
    client("try { items.forEach(async (i) => { await save(i); }); } catch (e) { setError(e); }"),
    client("try { await a(); } catch (err) { unstable_rethrow(err); setError(err); }"),
    client("try { await a(); } catch (err) { if (isRedirectError(err)) throw err; setError(err); }"),
    client(
      "try { await a(); } catch (err) { if (isRedirectError(err) || isNotFoundError(err)) { throw err; } setError(err); }",
    ),
    `"use client";\nimport { unstable_rethrow as rethrow } from "next/navigation";\nasync function f() { try { await a(); } catch (e) { rethrow(e); log(e); } }`,
    `"use client";\nimport { isRedirectError as isNav } from "next/dist/client/components/redirect";\nasync function f() { try { await a(); } catch (e) { if (isNav(e)) throw e; log(e); } }`,
    `"use client";\np.catch((e) => { unstable_rethrow(e); log(e); });`,
    `"use client";\np.catch(handler);`,
    // An excuse comment on one of the two lines above the catch.
    client("  // navigation-handled: save() never redirects\n  try { await save(); } catch (e) { setError(e); }"),
    `"use client";\n// navigation-handled: fetch() never navigates\np.catch((e) => { log(e); });`,
    // Options.
    {
      code: client("try { await a(); } catch (e) { rethrowNav(e); }"),
      options: [{ rethrowFunctions: ["rethrowNav"] }],
    },
    {
      code: client("try { await a(); } catch (e) { if (isNavError(e)) throw e; }"),
      options: [{ guardFunctions: ["isNavError"] }],
    },
    {
      code: client("  // nav-ok: never redirects\n  try { await a(); } catch (e) { log(e); }"),
      options: [{ excuseComment: "nav-ok" }],
    },
  ],
  invalid: [
    { code: client("try { await a(); } catch (e) { setError(e); }"), errors: [swallows()] },
    { code: client("try { await a(); } catch { setError(); }"), errors: [swallows()] },
    {
      code: client("try { for await (const x of xs) {} } catch (e) { setError(e); }"),
      errors: [swallows()],
    },
    // A rethrow at the end is not enough.
    {
      code: client("try { await a(); } catch (e) { setError(e); unstable_rethrow(e); }"),
      errors: [swallows()],
    },
    {
      code: client("try { await a(); } catch (e) { if (x) return; unstable_rethrow(e); }"),
      errors: [swallows()],
    },
    {
      code: client("try { await a(); } catch (e) { unstable_rethrow(other); }"),
      errors: [swallows()],
    },
    {
      code: client("try { await a(); } catch (e) { if (isRedirectError(e)) throw e; else log(e); }"),
      errors: [swallows()],
    },
    {
      code: client(
        "try { await a(); } catch (e) { if (isRedirectError(e) && isNotFoundError(e)) throw e; }",
      ),
      errors: [swallows()],
    },
    {
      code: client("try { await a(); } catch (e) { if (isRedirectError(e)) throw new Error(); }"),
      errors: [swallows()],
    },
    { code: `"use client";\np.catch((e) => setError(e));`, errors: [swallows()] },
    { code: `"use client";\np.catch(() => { setError(); });`, errors: [swallows()] },
    { code: `"use client";\np.catch(function (e) { log(e); });`, errors: [swallows()] },
    // An excuse with no reason, or too far above, does not count.
    {
      code: client("  // navigation-handled:\n  try { await a(); } catch (e) { log(e); }"),
      errors: [swallows()],
    },
    {
      code: client("  // navigation-handled: reason\n\n\n  try { await a(); } catch (e) { log(e); }"),
      errors: [swallows()],
    },
    // Options.
    {
      code: "async function f() { try { await a(); } catch (e) { setError(e); } }",
      options: [{ clientOnly: false }],
      errors: [swallows()],
    },
    {
      code: client("try { await a(); } catch (e) { unstable_rethrow(e); }"),
      options: [{ rethrowFunctions: ["rethrowNav"], guardFunctions: [] }],
      errors: [swallows("`rethrowNav(err)`")],
    },
    {
      code: client("  // navigation-handled: reason\n  try { await a(); } catch (e) { log(e); }"),
      options: [{ excuseComment: "nav-ok" }],
      errors: [swallows()],
    },
  ],
});
