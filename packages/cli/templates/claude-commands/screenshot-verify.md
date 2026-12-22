---
description: Capture screenshots of the running app and actually verify the change rendered correctly — read each shot, judge it, surface it
argument-hint: "[route ...]"
---

Verify a UI change by **looking at it**, not just by producing a PNG.
Capturing a screenshot proves nothing; the deliverable is your judgment that
the change rendered correctly. Run this whenever you change what a route
renders.

Arguments (optional): the routes to capture, for example `/settings
/settings/users`. With none, capture every route the diff affects.

## Steps

1. **Capture.** Use the repo's capture script if it has one (look in
   `package.json` scripts and `scripts/` for a screenshot or capture driver).
   Otherwise drive Playwright directly against a running dev server: one
   full-page PNG per route, written to a scratch directory outside the repo.
   - Capture each route in **every authentication mode** it supports (signed
     in, signed out, a token link) the way a real user reaches it. Do not
     assume one login covers every surface.
   - Capture **mobile** too (a 375 px viewport). There is one responsive
     codebase, so a desktop-only check misses half the layout.
   - Seed the database first if the route needs data; an empty state is a
     valid shot only when that is what you changed.

2. **Look.** Open **every** PNG with the Read tool. Reading an image ingests
   its pixels; that is the act of looking. If the repo has a screenshot Stop
   hook, it blocks the turn until every shot has been read.

3. **Judge, per shot, out loud.** For each screenshot, say what you actually
   see and whether it matches the intended change: layout, spacing, the
   exact element you changed, broken images, overflow, truncated text, empty
   states, error banners. "Screenshot captured" is not a verdict.

4. **Fix and re-capture if wrong.** If a shot does not match intent, fix the
   code and capture again, then look again.

5. **Surface.** Show the user the shots you judged, as before/after pairs for
   a visual change, and attach them to the PR description or a PR comment.

## Notes

- For a visual change, capture **before** (on `origin/main`, in a separate
  worktree) and **after**, and compare.
- Keep secrets and real personal data out of shots you attach to a PR; use
  seeded demo data.
- This is the manual, semantic loop ("is this correct?"). It is separate from
  any automated pixel-baseline tests, which catch regressions but not
  wrongness.
- Did the change touch UI? Run the repo's accessibility scan too before you
  mark the PR ready; a correct-looking page can still fail keyboard or
  contrast checks.
