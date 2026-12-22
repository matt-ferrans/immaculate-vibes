# PR workflow

Every change gets a PR, opened as a draft as soon as it is pushed. The AI
review runs on the draft, findings are resolved on their threads, and the
agent marks the PR ready itself once the heavy gate has passed on the head
commit.

## The lifecycle

1. **Work in a dedicated worktree** on a feature branch (see
   [multi-agent.md](multi-agent.md)).
2. **Run `npx iv-gate run fast`.** The push hooks run it again and block a red
   push.
3. **Push and open the PR as a draft, immediately.** Never hold a finished
   changeset. There is no cap on open PRs.
4. **Run `/review --comment` on the draft.** Verified Critical and Major
   findings become inline comments; Minor and Nit go in the summary.
5. **Triage findings through the `review-triage` subagent.** Its tool list is
   Read, Grep, Glob, Edit and Write, enforced by the harness. Fix accepted
   findings. Reply on each declined finding's thread with a rationale, then
   resolve the thread. Never file a finding on this diff as a new issue to
   clear it. Always spawn `review-triage`, never a general-purpose agent.
6. **Refresh the verdict.** Re-run `/review --comment`, or post a reply that
   carries a fresh clear line. The last artifact on the PR must not say
   findings are open.
7. **Run `npx iv-gate run heavy` on the committed head** and paste its summary
   line in the PR body. Paste the mutation verdict line too when high-stakes
   files changed. Run the a11y scan if UI changed; run `npx iv-gate run full`
   if the e2e or deploy surface changed.
8. **Mark the PR ready yourself.** `iv-hook ready-requires-heavy-gate` checks
   for the heavy pass on the head commit. `iv-hook draft-pr-ready-gate`
   blocks your turn from ending while a draft you opened is still a draft.
9. **Subscribe to PR activity and end the turn.** React only to real events.

**Why review after the push:** the PR exists within minutes, so a human can
redirect early; findings stay attached to lines and survive the session; and
pre-push review let every fix re-stale the review. **Why the draft rule:** a
PR merged before its review finished, and the review then found two Critical
defects.

## Holding a draft on purpose

If a draft must stay a draft, say why in a PR comment, then record it:
`iv-hook record-draft-hold <pr> "<reason>"`. The reason is mandatory. An
abandoned draft and a held one otherwise look identical.

## What "ready" means

A PR is mergeable when all of these hold. The agent owns every item:

- The fast tier passed before each push.
- The heavy tier passed on the head commit, reported in the PR body.
- `/review` is posted on the draft.
- Every Critical and Major finding is fixed or declined with a reason on its
  thread, and every thread is resolved.
- The latest verdict on the PR is a clear line.

The ready gate checks one fact: that the PR left draft or got an explanation.
It cannot tell whether the review ran or its findings were real. Do not read
a passing gate as a reviewed PR.

## Leave an open PR alone

A PR does not have to be up to date with `main` to merge. Merge `main` in
only when:

- GitHub reports a real conflict (`mergeable_state: dirty`), or
- a heavy-tier failure on your branch traces to a change on `main` that your
  branch lacks, or
- the repository requires an up-to-date branch.

**`main` moving is not a reason** to merge, re-run the gate, or re-review.
Each speculative sync costs a conflict resolution plus a full fast and heavy
run, and it feeds itself: `main` moves again while you re-validate.

**Do not poll your own PR.** Subscribe to its activity and let events wake
you: a review comment, a check result, a conflict. A timer that re-checks a
green PR spends tokens to learn nothing.

**Design PRs with disjoint file sets** when work runs in parallel. Two PRs
that never touch the same file cannot conflict.

## PR body rules

- **Title:** a conventional commit subject (`feat:`, `fix:`, `docs:`, and so
  on). commitlint enforces commit subjects; match them in the title.
- **Link the issue** with `Closes #<n>` when one tracks the work. A PR needs no
  issue of its own (see [project-tracking.md](project-tracking.md)).
- **Paste verdict lines word for word:** the heavy-tier summary, and the
  mutation verdict (`PASSED`, `FAILED` or `SKIPPED`) when high-stakes files
  changed.
- **Add a changeset**, never a changelog edit:
  `npx iv-gate changesets --add <Category> "<text>" --pr <n>`.
- **End with a `## Preview` section** when the project deploys per-PR
  previews: the preview URL, computed from the PR number
  (`https://<app>-pr-<N>.<host>`), plus one line on what to click to see the
  change. Do not wait for a bot comment; compute it. If the platform's bot
  reports a different URL, fix the body to match.

## Push scope

- Push feature branches only. In cloud sessions the credential is usually
  limited to agent branches (for example `claude/*`).
- Settings deny force-push, `--force-with-lease`, a `+` refspec, `--no-verify`,
  `--tags`, `--mirror`, `--delete`, and any push to `main` or `master`
  (including `:main` and `refs/heads/main` refspecs).
- Mark ready with `gh pr ready <n>`, a GitHub MCP `update_pull_request` call
  with `draft: false`, or a `gh api` ready-for-review endpoint where your
  environment provides one. The ready hook parses all three; it refuses a
  GraphQL flip and any compound command, so run the flip as a command of its
  own.
- Do not work around a denied push. If you genuinely need one, ask the human.

## Escalate, do not churn

These are human settings problems. Say what is wrong and what the human must
change; do not re-push to satisfy them:

- Branch protection requires a status check that no longer exists, so the
  check reads "expected" forever.
- A leftover bot review in "changes requested" keeps the PR blocked after
  every thread is resolved. Ask a human to dismiss it.
- A deploy waits on GitHub checks that no workflow runs any more.
- A merge, a release, or a tag push. Those are always a human decision.
