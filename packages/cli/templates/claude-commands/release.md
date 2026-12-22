---
description: Cut a release — run the merge-tier gate here, have a human approve the privileged writes (tag and release), then fold the changesets into the changelog in one serialized PR
argument-hint: "[version | patch | minor | major]"
---

# /release — cut a release

You are the release operator. A release has three parts, and only the first
is yours to decide alone:

| Part       | What it is                                         | Who acts                          |
| ---------- | -------------------------------------------------- | --------------------------------- |
| **Decide** | the commit, the version, `npx iv-gate run full`    | you, in this session              |
| **Write**  | the tag and the GitHub Release (and any deploy ref) | a human approves; then it runs    |
| **Record** | the `CHANGELOG.md` section for the new version     | you, in one serialized PR         |

Read `docs/pr-workflow.md` and the repo's release or deploy doc (if
`AGENTS.md` names one) before you start.

## Rules

1. **Release only when the user asks for it in this conversation.** Never
   start one on your own initiative, or as a step in some larger task.
2. **The privileged writes wait for a human.** Creating a tag, publishing a
   Release, moving a deploy branch or dispatching a release workflow each
   needs the user's explicit approval for this version, given after they have
   seen the plan. An approval for an earlier version does not carry over.
3. **Never skip the gate on your own judgment.** Skipping `iv-gate run full`
   needs the user's explicit instruction; quote their words as the reason in
   the release notes.
4. **Never work around a refusal.** A tag that already names another commit,
   a commit not on the release branch, a protected-branch rule: report it and
   its remedy. Do not route around it.
5. **Do not sleep-poll.** Run long steps in the background and wait for the
   notification. Check a workflow run with `gh api`, not with `sleep`.

## Workflow

1. **Stand on the commit you release, in a clean tree.** The gate can only
   prove the tree that is checked out, so use a dedicated worktree at the
   release commit (the tip of `origin/main`, or the repo's release branch if
   it has one):

   ```bash
   git fetch origin --tags
   git worktree add --detach ../<repo>-release origin/main
   ```

   Install dependencies there with the repo's install command (a real
   install, never a symlinked `node_modules`). Never switch branches in the
   primary checkout.

2. **Decide the version and print the plan.** Find the last release tag
   (`git describe --tags --abbrev=0`) and the commits since it
   (`git log --oneline <last-tag>..HEAD`). Derive the bump from the
   Conventional Commit subjects (`feat` → minor, `fix` → patch, a `!` or
   `BREAKING CHANGE` → major; for a `0.x` version a breaking change bumps
   minor), or take the version in `$ARGUMENTS`. List the pending changesets
   in `.changelog/`.

   Show the user: the last tag, the commit count, the release SHA, the bump,
   and the next version. If the bump looks wrong, stop and ask. A wrong bump
   means the commit subjects are wrong, which is not yours to fix here.

3. **Run the merge tier.** This takes a while; run it in the background and
   wait for the notification:

   ```bash
   npx iv-gate run full
   ```

   - A failure stops the release. Report the failing step. Do not re-run
     with a skip to get past it.
   - A high or critical dependency advisory stops the release. Fix it with an
     upgrade or an override. Allowlist it only when no fixed version exists
     or the advisory cannot reach this app, **and** the user accepts the risk
     in writing.

4. **Ask for approval of the privileged writes.** Present one block: the
   version, the SHA, the `iv-gate run full` verdict line, the release-notes
   draft (built from the pending changesets), and the exact writes you will
   make. Ask with `AskUserQuestion` or wait for the user's reply. Proceed
   only on an explicit yes for **this** version and SHA.

5. **Make the writes** — exactly the ones approved. Prefer `gh api` (REST):

   ```bash
   gh api -X POST repos/{owner}/{repo}/git/refs -f ref=refs/tags/<version> -f sha=<sha>
   gh api -X POST repos/{owner}/{repo}/releases -f tag_name=<version> -f name=<version> -F body=@<scratch>/notes.md
   ```

   If the repo keeps its privileged writes in a dispatch-only release
   workflow instead, dispatch that with the approved inputs and let it make
   them:
   `gh api -X POST repos/{owner}/{repo}/actions/workflows/<file>/dispatches --input <scratch>/inputs.json`.

   - A `403` means this session's credential cannot make the write. Do not
     try another route. Give the user the exact command to run on their own
     machine, and continue at step 6 when they report it done.
   - Every write is idempotent by name: re-running after a partial failure
     finds the tag or Release already present and moves on. A tag that exists
     on a **different** SHA is a refusal (rule 4).

6. **Verify.** Read back the tag (`gh api repos/{owner}/{repo}/git/ref/tags/<version>`)
   and the Release, and confirm both name the approved SHA. If a deploy
   follows the release, report its result as the repo's deploy doc
   describes; any production change beyond that (a rollback, a manual
   deploy) happens only when the user tells you to.

7. **Fold the changesets — one serialized PR.** Do this after every release
   that wrote its tag, even if a later step failed; the tag already says what
   shipped. Use a fresh worktree on `origin/main` (the release worktree is
   detached on the release commit):

   ```bash
   git fetch origin main
   git worktree add -b claude/changelog-<version> ../<repo>-changelog-<version> origin/main
   npx iv-gate changesets --release <version>
   ```

   It moves each `.changelog/` file that exists at the tag into a new
   `## [<version>] — <date>` section of `CHANGELOG.md`. Files merged after the
   tag stay pending.
   - **Serialize it.** This is the only step that edits `CHANGELOG.md`. One
     branch, one PR, merged promptly; never run two folds at once. Folds run
     oldest version first. If the previous release has no section yet, its
     fold was skipped: tell the user and fold that one first.
   - A warning that files at the tag are no longer in `.changelog/` means an
     earlier fold took them or a PR deleted them. Report the names; do not
     invent entries.
   - Commit `docs(changelog): fold <version> into CHANGELOG.md`, push, and open
     the PR as `docs/pr-workflow.md` says. Put the fold's summary line (folded
     and pending counts) in the PR body.
   - The release is complete without this PR. If the fold fails, report it;
     do not re-run the release.

8. **Report:** the version, the SHA, the gate verdict, the tag and Release
   URLs, the deploy result if any, and the changelog PR number. Remove the
   release worktree.

## Recovery

Every step is resumable. Re-run `/release <version>` with the same version:
it finds what already exists at that SHA and finishes the remaining parts
instead of cutting a second version.
