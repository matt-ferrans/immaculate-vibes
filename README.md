# Immaculate Vibes (IV)

IV packages a complete guardrail stack for repositories where AI coding agents
write most of the code: quality gates, git and agent hooks, lint rules, the
smell ratchet, the `.claude/` agent layer, and the docs contracts that tell an
agent how to work. A setup wizard plans the external services (hosting,
GitHub, error tracking, email) so a new app can `init` and inherit all of it.

- **[docs/playbook.md](./docs/playbook.md)** — the engineering and agent
  doctrine IV encodes: why each guardrail exists and how the pieces fit.
- **[PLAN.md](./PLAN.md)** — the framework design (library, scaffolder,
  sync/doctor, setup wizard).

## Layout

```text
immaculate-vibes/
├── docs/                            the playbook (doctrine) behind every guardrail
├── PLAN.md                          design doc (library + scaffolder + sync + wizard)
└── packages/
    ├── eslint-plugin/   @iv/eslint-plugin    custom rules (test quality, docs, security, a11y)
    ├── eslint-config/   @iv/eslint-config    shareable flat-config factory
    ├── gates/           @iv/gates            `iv-gate <name>` CLI and the tiered gate runner
    ├── agent-hooks/     @iv/agent-hooks      `iv-hook <name>` Claude Code hooks
    └── cli/             immaculate-vibes     init / doctor / sync / add / setup
```

## Quick start (in a consuming repo)

```bash
npm install -D @iv/gates @iv/agent-hooks @iv/eslint-config @iv/eslint-plugin immaculate-vibes
npx immaculate-vibes init      # stamp config, hooks, CI, .claude/, AGENTS.md, docs
npx iv-gate run fast           # the per-push gate
```

## Developing IV itself

```bash
npm ci --ignore-scripts
npm test                       # node:test over packages/*/test
npm run gate                   # IV's own per-push gate (IV gates itself)
```

IV follows its own playbook: work on a feature branch, keep the gate green,
open a PR for every change, and never bypass hooks.
