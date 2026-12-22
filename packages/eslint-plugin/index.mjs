// @iv/eslint-plugin — guardrail rules for repos where AI agents write the code.
//
// Each rule encodes an antipattern that AI-written code and tests fall into:
//   - test quality: gamed tests that stay green whatever the code does
//   - documentation: an undocumented exported surface
//   - security: weak tokens, text-ordered timestamps, lying SQL types
//   - frontend: accessibility gaps and server/browser rendering drift
// See docs/testing-obligations.md (stamped by `immaculate-vibes init`) for the
// testing rationale, and each rule file's header for its own.
//
// The rules are exposed under the plugin name "iv", so a consuming flat
// config references them as `iv/no-session-mock-in-actions`, etc.

// Test quality
import noSessionMockInActions from "./rules/no-session-mock-in-actions.mjs";
import noMockOnlyAssertions from "./rules/no-mock-only-assertions.mjs";
import noNavOnlyE2e from "./rules/no-nav-only-e2e.mjs";
import requireAssertionCount from "./rules/require-assertion-count.mjs";
import noTautologicalAssertions from "./rules/no-tautological-assertions.mjs";
import noSnapshotWithoutInline from "./rules/no-snapshot-without-inline.mjs";
import noUnconditionalSkip from "./rules/no-unconditional-skip.mjs";
// Documentation
import requireExportedJsdoc from "./rules/require-exported-jsdoc.mjs";
// Security
import noRawTokenNanoid from "./rules/no-raw-token-nanoid.mjs";
import noIsoTextCompare from "./rules/no-iso-text-compare.mjs";
import noUncastBigintSql from "./rules/no-uncast-bigint-sql.mjs";
// Frontend and accessibility
import requireSvgA11y from "./rules/require-svg-a11y.mjs";
import requireThScope from "./rules/require-th-scope.mjs";
import requireInputAutocomplete from "./rules/require-input-autocomplete.mjs";
import noConditionalLiveRegion from "./rules/no-conditional-live-region.mjs";
import noLiteralSmoothScroll from "./rules/no-literal-smooth-scroll.mjs";
import noUnpinnedDateFormat from "./rules/no-unpinned-date-format.mjs";
import rethrowNavigationInClientCatch from "./rules/rethrow-navigation-in-client-catch.mjs";

export default {
  meta: { name: "iv", version: "0.0.0" },
  rules: {
    "no-session-mock-in-actions": noSessionMockInActions,
    "no-mock-only-assertions": noMockOnlyAssertions,
    "no-nav-only-e2e": noNavOnlyE2e,
    "require-assertion-count": requireAssertionCount,
    "no-tautological-assertions": noTautologicalAssertions,
    "no-snapshot-without-inline": noSnapshotWithoutInline,
    "no-unconditional-skip": noUnconditionalSkip,
    "require-exported-jsdoc": requireExportedJsdoc,
    "no-raw-token-nanoid": noRawTokenNanoid,
    "no-iso-text-compare": noIsoTextCompare,
    "no-uncast-bigint-sql": noUncastBigintSql,
    "require-svg-a11y": requireSvgA11y,
    "require-th-scope": requireThScope,
    "require-input-autocomplete": requireInputAutocomplete,
    "no-conditional-live-region": noConditionalLiveRegion,
    "no-literal-smooth-scroll": noLiteralSmoothScroll,
    "no-unpinned-date-format": noUnpinnedDateFormat,
    "rethrow-navigation-in-client-catch": rethrowNavigationInClientCatch,
  },
};
