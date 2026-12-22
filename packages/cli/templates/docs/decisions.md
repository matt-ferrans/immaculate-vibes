# Decisions and their history

This file holds the **why** behind rules that live elsewhere. `AGENTS.md`
states what to do today; this file records what was tried, what broke, and
what settled the current shape.

Read it when a rule looks arbitrary and you are tempted to change it. Do not
read it to find out what to do.

**A settled decision is not reopened without new evidence.** If a rule here is
marked "do not re-litigate", follow it. To change it, bring a fact the entry
did not have, and add a new entry that supersedes the old one. Never edit an
old entry to say something different; history is append-only.

## How to write an entry

Add an entry in the same PR that makes or changes the rule. Keep it short:

```markdown
### <The rule, stated as what we do>

**Rule it explains:** <one line, as AGENTS.md or a doc states it>
**Settled in:** <issue or PR links> · **Status:** settled, do not re-litigate

**Tried:** <what we did before>
**Broke:** <the incident, with numbers where you have them>
**Now:** <the current shape, and why it beats the alternatives>
**Revisit if:** <the fact that would change the answer>
```

When `AGENTS.md` carries the rule, mark it there as "settled in <links>; do
not re-litigate", so an agent sees the warning without opening this file.

## Tooling and the gate

<!-- Entries about the gate, hooks, CI, permissions, and tooling. -->

## Product and architecture

<!-- Entries about the domain model, routes, data, and UI conventions. -->

## Operational incidents

<!-- Entries about deploys, environments, and outages that shaped a rule. -->
