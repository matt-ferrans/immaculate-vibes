// Requires every date format call to name its locale AND its time zone.
//
// Why: a date formatted without both inherits them from the runtime. A server
// that pre-renders a page usually runs in UTC with one default locale; the
// browser that hydrates it runs wherever the reader is. A client component
// that formats a date that way renders one string on the server and another in
// the browser: a hydration mismatch, and a date that shifts by a day for a
// reader west of UTC. Even outside server rendering, an unpinned format makes
// output depend on the machine that ran it (CI vs. a laptop).
//
// Three call shapes are checked:
//
//   1. `x.toLocaleDateString(...)` and `x.toLocaleTimeString(...)`: always a
//      date, so a locale and an options object with `timeZone` are required.
//   2. `x.toLocaleString(...)`: a bare call (no locale) is flagged, since on a
//      number it varies the separator and on a date it varies everything. With
//      a locale, it is held to (1) when the receiver is `new Date(...)` or the
//      options name a date field.
//   3. `new Intl.DateTimeFormat(...)` / `Intl.DateTimeFormat(...)`. A call read
//      only for `.resolvedOptions()` formats nothing and is exempt.
//
// Options must be an object literal holding a `timeZone` that is not
// `undefined`/`null`, or spreading another object (trusted). An options value
// passed as a variable is trusted too.
//
// Options (all optional):
//   - bannedLocaleLiterals: string[]  locale literals that must be named
//       through a shared constant instead (e.g. ["en-US"]), in the date shapes
//       above, a number's toLocaleString and the other Intl display formatters.
//       A format read only through `.formatToParts()` is exempt. Default [].
//   - localeConstant: string  the constant to name in that message
//       (default "a shared locale constant")
//   - helper: string  a shared date-format helper to name in the message

import { keyName } from "./_ast.mjs";

const DATE_METHODS = new Set(["toLocaleDateString", "toLocaleTimeString"]);

const DATE_FIELDS = new Set([
  "weekday",
  "era",
  "year",
  "month",
  "day",
  "hour",
  "minute",
  "second",
  "dateStyle",
  "timeStyle",
  "timeZoneName",
  "dayPeriod",
]);

/**
 * Whether an options argument pins the timezone: an object literal with a
 * `timeZone` key or a spread, or any non-literal value the rule cannot see into.
 */
function pinsTimeZone(options) {
  if (options.type !== "ObjectExpression") return true;
  return options.properties.some(
    (p) =>
      p.type === "SpreadElement" ||
      (keyName(p) === "timeZone" && !isRuntimeDefault(p.value)),
  );
}

/** Whether an object-literal options argument asks for a date or time field. */
function namesDateField(options) {
  if (options.type !== "ObjectExpression") return false;
  return options.properties.some((p) => DATE_FIELDS.has(keyName(p) ?? ""));
}

/**
 * Whether a locale argument asks for the runtime default: `undefined` or
 * `null` in the locale slot pins nothing, the same as leaving it out.
 */
function isRuntimeDefault(node) {
  return (
    (node.type === "Identifier" && node.name === "undefined") ||
    (node.type === "Literal" && node.value === null)
  );
}

/** Whether `node` is syntactically `new Date(...)`, a date for certain. */
function isNewDate(node) {
  return (
    node.type === "NewExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "Date"
  );
}

/**
 * Whether a DateTimeFormat construction is read only for `.resolvedOptions()`,
 * as in `Intl.DateTimeFormat().resolvedOptions().timeZone`. It formats nothing.
 */
function onlyResolvesOptions(node) {
  const { parent } = node;
  return (
    parent?.type === "MemberExpression" &&
    parent.object === node &&
    !parent.computed &&
    parent.property.type === "Identifier" &&
    parent.property.name === "resolvedOptions"
  );
}

/**
 * Whether `node` spells one of `banned` by hand: a string literal, a template
 * literal with no expressions, or a one-element array of either.
 */
function isBannedLocaleLiteral(node, banned) {
  if (banned.size === 0) return false;
  if (node?.type === "ArrayExpression") {
    return node.elements.length === 1 && isBannedLocaleLiteral(node.elements[0], banned);
  }
  if (node?.type === "TemplateLiteral") {
    return node.expressions.length === 0 && banned.has(node.quasis[0]?.value.cooked);
  }
  return node?.type === "Literal" && banned.has(node.value);
}
/** The `Intl` formatters that take a display locale but no timeZone. */
const LOCALE_ONLY_FORMATS = new Set([
  "NumberFormat",
  "RelativeTimeFormat",
  "ListFormat",
  "PluralRules",
]);

/** Whether `callee` is `Intl.NumberFormat` or another locale-only formatter. */
function isLocaleOnlyFormat(callee) {
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Intl" &&
    callee.property.type === "Identifier" &&
    LOCALE_ONLY_FORMATS.has(callee.property.name)
  );
}

/**
 * Whether a format call's result is read only through `.formatToParts()`, as
 * in `new Intl.DateTimeFormat("en-US", {…}).formatToParts(d)`. Its parts are
 * parsed as numbers, never shown, so its locale is not a display choice.
 */
function onlyFormatsToParts(node) {
  const { parent } = node;
  return (
    parent?.type === "MemberExpression" &&
    parent.object === node &&
    !parent.computed &&
    parent.property.type === "Identifier" &&
    parent.property.name === "formatToParts"
  );
}

/** Whether `callee` is the member expression `Intl.DateTimeFormat`. */
function isDateTimeFormat(callee) {
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Intl" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "DateTimeFormat"
  );
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require a date format call to name its locale and time zone, so server and browser (and every machine) produce the same string.",
    },
    schema: [
      {
        type: "object",
        properties: {
          bannedLocaleLiterals: { type: "array", items: { type: "string" } },
          localeConstant: { type: "string" },
          helper: { type: "string" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      unpinned:
        'Pin both the locale and the timeZone on this date format (e.g. `{ …, timeZone: "UTC" }`){{helper}}. An unpinned format renders differently on a UTC server and in the reader\'s browser: a hydration mismatch.',
      literalLocale:
        "Name the locale through {{constant}}, not the literal {{value}}, so the display locale changes in one place. A format read only through `.formatToParts()` keeps its literal.",
      bareToLocaleString:
        "Pass a locale to toLocaleString(). Without one, a number's separators and a date's whole shape follow the runtime, which differs between the server and the browser.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const banned = new Set(options.bannedLocaleLiterals ?? []);
    const constant = options.localeConstant ?? "a shared locale constant";
    const helper = options.helper ? `, or use ${options.helper}` : "";

    /** Report a display format that spells a banned locale literal. */
    function checkLocaleName(node, locale) {
      if (isBannedLocaleLiteral(locale, banned) && !onlyFormatsToParts(node)) {
        context.report({
          node: locale,
          messageId: "literalLocale",
          data: { constant, value: context.sourceCode.getText(locale) },
        });
      }
    }

    /** Report an unpinned format. */
    function reportUnpinned(node) {
      context.report({ node, messageId: "unpinned", data: { helper } });
    }

    /** Report when the (locale, options) pair does not pin both axes. */
    function checkArgs(node, args) {
      const [locale, opts] = args;
      if (!locale || isRuntimeDefault(locale)) {
        reportUnpinned(node);
        return;
      }
      checkLocaleName(node, locale);
      if (locale.type === "SpreadElement") return;
      if (!opts) {
        reportUnpinned(node);
        return;
      }
      if (opts.type === "SpreadElement") return;
      if (!pinsTimeZone(opts)) reportUnpinned(node);
    }

    return {
      CallExpression(node) {
        const { callee } = node;
        if (isDateTimeFormat(callee)) {
          if (!onlyResolvesOptions(node)) checkArgs(node, node.arguments);
          return;
        }
        if (isLocaleOnlyFormat(callee)) {
          checkLocaleName(node, node.arguments[0]);
          return;
        }
        if (callee.type !== "MemberExpression" || callee.computed) return;
        if (callee.property.type !== "Identifier") return;
        const name = callee.property.name;
        if (DATE_METHODS.has(name)) {
          checkArgs(node, node.arguments);
          return;
        }
        if (name === "toLocaleString") {
          const [locale] = node.arguments;
          if (!locale || isRuntimeDefault(locale)) {
            context.report({ node, messageId: "bareToLocaleString" });
            return;
          }
          if (isNewDate(callee.object)) {
            checkArgs(node, node.arguments);
            return;
          }
          checkLocaleName(node, locale);
          const opts = node.arguments[1];
          if (opts && namesDateField(opts) && !pinsTimeZone(opts)) reportUnpinned(node);
        }
      },
      NewExpression(node) {
        if (isDateTimeFormat(node.callee) && !onlyResolvesOptions(node)) {
          checkArgs(node, node.arguments);
          return;
        }
        if (isLocaleOnlyFormat(node.callee)) checkLocaleName(node, node.arguments[0]);
      },
    };
  },
};

export default rule;
