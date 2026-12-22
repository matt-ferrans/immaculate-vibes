// Contract gaps found while writing the rule suites, now fixed. Each test
// states what the rule's header (or README) promises, so the gap cannot return.

import { test } from "node:test";
import assert from "node:assert/strict";
import { reportIds } from "./_helpers.mjs";

test(
  "no-mock-only-assertions: expect(fooMock.mock.calls) is a mock-only assertion",
  () => {
    assert.deepEqual(
      reportIds(
        "no-mock-only-assertions",
        'it("x", () => { expect(sendMock.mock.calls).toEqual([[1]]); });',
      ),
      ["mockOnly"],
    );
  },
);

test(
  "no-nav-only-e2e: a heading TEXT assertion is behavioral; only heading visibility is nav-only",
  () => {
    assert.deepEqual(
      reportIds(
        "no-nav-only-e2e",
        'test("x", async ({ page }) => { await expect(page.getByRole("heading")).toHaveText("Welcome, Ann"); });',
      ),
      [],
    );
  },
);

test(
  'require-svg-a11y: aria-label={""} names nothing, like aria-label=""',
  () => {
    assert.deepEqual(reportIds("require-svg-a11y", 'const el = <svg aria-label={""} />;'), [
      "unlabeled",
    ]);
  },
);

test(
  "no-raw-token-nanoid: an optional call `nanoid?.()` filling a token is still flagged",
  () => {
    assert.deepEqual(
      reportIds("no-raw-token-nanoid", 'import { nanoid } from "nanoid";\nconst token = nanoid?.();'),
      ["tokenNanoid"],
    );
  },
);
