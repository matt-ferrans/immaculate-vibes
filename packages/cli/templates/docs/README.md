# Documentation map

Every doc in `docs/`, who it is for, and when to open it. `AGENTS.md` is the
always-on core and loads into every session; everything here is read on
demand. Do not read these docs up front. Open the one your task needs.

## Agent and process docs

| Doc                                                   | Audience          | Read it when                                               |
| ----------------------------------------------------- | ----------------- | ---------------------------------------------------------- |
| [gate.md](gate.md)                                    | Agents, humans    | You change the gate, a gate step fails, or you wait on one |
| [testing-obligations.md](testing-obligations.md)      | Agents, reviewers | You write or change tests                                  |
| [pr-workflow.md](pr-workflow.md)                      | Agents            | You open a PR, run `/review`, or work a stuck PR           |
| [review-rubric.md](review-rubric.md)                  | Reviewers         | You review a diff (every review lens reads it first)       |
| [review-taxonomy.md](review-taxonomy.md)              | Review lenses     | A lens is told which section it owns                       |
| [agent-permissions.md](agent-permissions.md)          | Agents, humans    | A routine command asks for approval, or you change rules   |
| [agent-prompt-injection.md](agent-prompt-injection.md) | Agents, humans    | You add an input channel, a control, or see an attempt     |
| [project-tracking.md](project-tracking.md)            | Agents, humans    | You file, label, or close an issue; you add a changeset    |
| [multi-agent.md](multi-agent.md)                      | Agents            | You branch, spawn a subagent, or work a batch              |
| [decisions.md](decisions.md)                          | Everyone          | A rule looks arbitrary and you are tempted to change it    |

Add a row here for every new doc in the same PR that adds the doc.

## Where new information belongs

Content landing in the wrong file is the recurring failure. Put it here:

- **A standing rule for every session** → `AGENTS.md`, only if no gate check
  can teach it on failure. Otherwise the matching `docs/` file, linked from
  the read-on-demand table in `AGENTS.md`.
- **An open, checkable task** → a GitHub Issue. Never a Markdown checklist,
  a TODO list in a doc, or a note in `AGENTS.md`.
- **The why behind a rule** (what was tried, what broke, what settled it) →
  [decisions.md](decisions.md).
- **A recurring bug shape a review found** → [review-rubric.md](review-rubric.md).
- **A shipped change** → a changeset file in the .changelog directory (see
  [project-tracking.md](project-tracking.md)). Never edit the changelog
  directly.
- **A multi-quarter idea or strategy** → a long-term planning doc, not the
  backlog.
- **A dated finding from a review or audit** → a dated audit doc (for example
  docs/audits/2026-01-15-topic.md).
- **An operational how-to** → the matching runbook in `docs/`.

## Rules for every doc

- Reference docs, not essays: imperative, tight, one topic per file.
- Every backtick-quoted path must exist; `npx iv-gate doc-paths` fails the push
  otherwise. Write a path that does not exist yet without backticks.
- `AGENTS.md` has a size budget (`npx iv-gate agent-context-size`). Docs here
  are not budgeted, so move detail out of `AGENTS.md` into them.
- `CLAUDE.md` is a symlink to `AGENTS.md`. Never replace it with a copy.
