#!/usr/bin/env node
// iv-gate — the Immaculate Vibes gate runner.
//
// One CLI entry point for every IV gate. Scaffolded shims (pre-commit
// hooks, harness hooks, CI steps) call `npx iv-gate <name>` or
// `npx iv-gate run <tier>` so the gate logic lives in this versioned
// package, not duplicated in each consumer repo.
//
// Usage:
//   iv-gate <name> [--json] [gate-specific flags]
//   iv-gate run <tier> [--no-cache] [--json]
//   iv-gate --list
//
// Exit codes: 0 = clean, 1 = findings, 2 = usage or config error.
//
// Each gate lives in lib/<name>.mjs as a pure-ish `run<Name>()` returning
// `{ ok, ... }`; this file only wires it to its config slice and renders the
// result with the next thing the reader should do. The tier runner and its
// verdict cache live in lib/tiers.mjs.

import { findProjectRoot, loadConfig } from "../lib/config.mjs";
import { runDocPaths } from "../lib/doc-paths.mjs";
import { runPromptInjection } from "../lib/prompt-injection.mjs";
import { runChangelog } from "../lib/changelog.mjs";
import { runRoutes } from "../lib/routes.mjs";
import { runCoverageExclude } from "../lib/coverage-exclude.mjs";
import { runBannedPatterns } from "../lib/banned-patterns.mjs";
import { runAgentContextSize } from "../lib/agent-context-size.mjs";
import { runPermissionsSync } from "../lib/permissions-sync.mjs";
import { runLockfile } from "../lib/lockfile.mjs";
import { runNewDependencies } from "../lib/new-dependencies.mjs";
import { runSpelling } from "../lib/spelling.mjs";
import { runCoverageFloors } from "../lib/coverage-floors.mjs";
import { runMutationFloors } from "../lib/mutation-floors.mjs";
import { runNewFileHasTest } from "../lib/new-file-has-test.mjs";
import { runAssertionDensity } from "../lib/assertion-density.mjs";
import { runChangesets } from "../lib/changesets.mjs";
import { runTier, TierError } from "../lib/tiers.mjs";

// Registry of available gates. Each entry: { run, render }.
//   run(ctx)    → result object with an `ok` boolean.
//   render(r)   → prints human output; returns nothing.
const GATES = {
  "doc-paths": {
    run: ({ root, config }) => runDocPaths({ root, config: config.docPaths ?? {} }),
    render: (r) => {
      if (r.missingDocs.length > 0) {
        console.warn(`note: doc(s) not present (skipped): ${r.missingDocs.join(", ")}`);
      }
      if (r.ok) {
        console.log(`✓ All path references in ${r.targets.join(", ")} resolve.`);
        return;
      }
      console.error(
        `\n✗ ${r.findings.length} path reference(s) in docs point at files that no longer exist:\n`,
      );
      for (const f of r.findings) {
        console.error(`  ${f.doc}: \`${f.token}\` (resolved to ${f.resolved})`);
      }
      console.error(
        "\nEither restore the file, update the doc, or add the token to the docPaths.allowlist in iv.config with a one-line reason.\n",
      );
    },
  },
  "prompt-injection": {
    run: ({ root, config }) =>
      runPromptInjection({ root, config: config.promptInjection ?? {} }),
    render: (r) => {
      if (r.ok) {
        console.log(`prompt-injection: scanned ${r.scanned} files, no matches`);
        return;
      }
      console.error(
        `\nprompt-injection: ${r.findings.length} match(es) found in committed source.\n`,
      );
      for (const f of r.findings) {
        console.error(`  ${f.file}:${f.line}  [${f.pattern}]`);
        console.error(`      ${f.snippet}`);
      }
      console.error(
        "\nThese patterns are tripwires for prompt-injection content arriving through\n" +
          "external review channels. If the match is a real injection attempt, revert it\n" +
          "and notify a human. If it's legitimate prose documenting the attack, move it\n" +
          "under an excluded path or add a narrow allowlist entry in iv.config.\n",
      );
    },
  },
  changelog: {
    run: ({ root, config, flags }) =>
      runChangelog({ root, config: config.changelog ?? {}, sync: flags.includes("--sync") }),
    render: (r) => {
      if (r.mode === "sync") {
        console.log(`changelog: wrote ${r.entries} entries to ${r.out}`);
        return;
      }
      if (r.ok) {
        console.log(`changelog: in sync (${r.entries} entries).`);
        return;
      }
      console.error(
        `\nchangelog: ${r.out} is out of sync with the source changelog.\n` +
          "Run `iv-gate changelog --sync` and commit the result.\n",
      );
    },
  },
  routes: {
    run: ({ root, config, flags }) =>
      runRoutes({ root, config: config.routes ?? {}, sync: flags.includes("--sync") }),
    render: (r) => {
      if (r.mode === "sync") {
        console.log(`routes: wrote ${r.routes} routes to ${r.manifest}`);
        return;
      }
      if (r.ok) {
        console.log(`routes: manifest in sync (${r.routes} routes).`);
        return;
      }
      console.error(
        `\nroutes: ${r.manifest} is out of sync with the app directory.\n` +
          "Run `iv-gate routes --sync` and commit the result.\n",
      );
    },
  },
  "coverage-exclude": {
    run: ({ root, config }) =>
      runCoverageExclude({ root, config: config.coverageExclude ?? {} }),
    render: (r) => {
      if (r.skipped) {
        console.warn(`coverage-exclude: skipped — ${r.reason}`);
        return;
      }
      if (r.ok) {
        console.log(
          r.added.length > 0
            ? `coverage-exclude: ${r.added.length} new exclusion(s); all justified with a TODO comment.`
            : "coverage-exclude: no new exclusions on this branch.",
        );
        return;
      }
      console.error(
        `\ncoverage-exclude: ${r.addedWithoutTodo.length} new exclusion(s) without a TODO comment:\n`,
      );
      for (const t of r.addedWithoutTodo) {
        console.error(`  + ${t}`);
      }
      console.error(
        "\nAdd an inline `// TODO(...): <reason>` comment on the same line, or remove the\n" +
          "exclusion. Excluding source from coverage is policy laundering — if you must do\n" +
          "it, leave the reason in the diff.\n",
      );
    },
  },
  "banned-patterns": {
    run: ({ root, config }) =>
      runBannedPatterns({ root, config: config.bannedPatterns ?? {} }),
    render: (r) => {
      if (r.ok) {
        console.log(`banned-patterns: scanned ${r.scanned} files, no findings`);
        return;
      }
      console.error(`\nbanned-patterns: ${r.findings.length} finding(s):\n`);
      for (const f of r.findings) {
        console.error(`  ${f.file}:${f.line}  ${f.detail}`);
      }
      console.error(
        "\nThese are 'silent compromise' patterns the house rules forbid: empty catch\n" +
          "blocks, error-swallowing returns, sentinel name fallbacks, and TODO markers\n" +
          "without a tracked ref. Fix the file rather than the regex.\n",
      );
    },
  },
  "agent-context-size": {
    run: ({ root, config }) =>
      runAgentContextSize({ root, config: config.agentContextSize ?? {} }),
    render: (r) => {
      if (r.missing.length > 0) {
        console.warn(`note: budgeted file(s) not present (skipped): ${r.missing.join(", ")}`);
      }
      for (const f of r.files) {
        if (f.bytes <= f.maxBytes) {
          console.log(
            `agent-context-size: ${f.file} ${f.bytes}/${f.maxBytes} bytes (~${f.approxTokens} tokens)`,
          );
        }
      }
      if (r.ok) return;
      if (r.symlinkProblem) {
        console.error(`\n✗ ${r.symlinkProblem}\n`);
      }
      for (const u of r.unreadable) {
        console.error(
          `✗ ${u.file}: cannot be read (${u.code}). Check for a broken symlink or a permissions problem before you touch the budget list.`,
        );
      }
      if (r.over.length > 0) {
        console.error("\n✗ Agent-context budget exceeded:\n");
        for (const f of r.over) {
          console.error(
            `  ${f.file}: ${f.bytes} bytes (~${f.approxTokens} tokens), ${f.bytes - f.maxBytes} over the ${f.maxBytes}-byte budget` +
              (f.reason ? `\n    ${f.reason}` : ""),
          );
        }
        console.error(
          "\nEach file above loads whole, and every session or review lens pays for it.\n" +
            "Move reference material into a doc that is read on demand and link it from\n" +
            "the budgeted file. Keep only what every reader needs and no gate can teach\n" +
            "on failure. Raise agentContextSize budgets in iv.config only as a deliberate\n" +
            "decision, not to get past this message.\n",
        );
      }
    },
  },
  "permissions-sync": {
    run: ({ root, config }) =>
      runPermissionsSync({ root, config: config.permissionsSync ?? {} }),
    render: (r) => {
      if (r.skipped) {
        console.warn(`permissions-sync: skipped — ${r.reason}`);
        return;
      }
      if (r.ok) {
        console.log(`permissions-sync: ${r.live} matches ${r.proposal}.`);
        return;
      }
      if (r.error) {
        console.error(`\n✗ permissions-sync: ${r.error}\n`);
        return;
      }
      console.error(`\n✗ ${r.live} differs from ${r.proposal} in ${r.drift.length} place(s):\n`);
      const show = (v) => (v === undefined ? "(absent)" : JSON.stringify(v));
      for (const d of r.drift.slice(0, 40)) {
        console.error(`  - ${d.path}: live has ${show(d.live)}, proposal has ${show(d.proposal)}`);
      }
      if (r.drift.length > 40) console.error(`  … and ${r.drift.length - 40} more`);
      console.error(
        "\nChange the proposal and the live settings together, in one reviewed change.\n" +
          "An agent must not widen its own permissions by editing only one of them.\n",
      );
    },
  },
  lockfile: {
    run: ({ root, config }) => runLockfile({ root, config: config.lockfile ?? {} }),
    render: (r) => {
      if (r.error) {
        console.error(`\n✗ lockfile: ${r.error}\n`);
        return;
      }
      if (r.ok) {
        console.log(
          `lockfile: ${r.packages} packages, all from the allowed registry with integrity hashes; single-copy packages and overrides clean.`,
        );
        return;
      }
      console.error(`\n✗ lockfile: ${r.violations.length} problem(s):\n`);
      for (const v of r.violations) console.error(`  ${v.name}: ${v.reason}`);
      console.error(
        "\nEvery dependency must resolve to the allowed registry with an integrity hash;\n" +
          "a non-registry source is a supply-chain decision to raise in review, not to land\n" +
          "silently. Fix a duplicated single-copy package by aligning versions. Document\n" +
          "every package.json override in the overrides reasons file.\n",
      );
    },
  },
  "new-dependencies": {
    run: ({ root, config }) =>
      runNewDependencies({ root, config: config.newDependencies ?? {} }),
    render: (r) => {
      if (r.skipped) {
        console.warn(`new-dependencies: skipped — ${r.reason}`);
        return;
      }
      if (r.added.length === 0) {
        console.log(`new-dependencies: no dependencies added since ${r.base}.`);
        return;
      }
      for (const n of r.verified) console.log(`  ✓ ${n}`);
      for (const n of r.notLookedUp) console.log(`  - ${n} (not a registry spec; the lockfile gate checks its source)`);
      for (const y of r.young) {
        console.warn(
          `  ⚠ ${y.name} was first published ~${y.ageDays} day(s) ago — confirm the publisher is who you expect.`,
        );
      }
      if (r.ok) {
        console.log(`new-dependencies: ${r.added.length} added dependency(ies) verified.`);
        return;
      }
      if (r.missing.length > 0) {
        console.error(`\n✗ ${r.missing.length} added dependency(ies) do NOT exist on the registry:\n`);
        for (const n of r.missing) console.error(`  + ${n}`);
        console.error(
          "\nA 404 for a newly added name is the signature of a hallucinated or typo'd\n" +
            "package — the slopsquatting vector. Remove it or fix the name.\n",
        );
      }
      if (r.errors.length > 0) {
        console.error(`\n✗ ${r.errors.length} added dependency(ies) could not be verified:\n`);
        for (const e of r.errors) console.error(`  ? ${e.name}: ${e.detail}`);
        console.error("\nThe registry must be reachable to verify a new name. Rerun where it is.\n");
      }
    },
  },
  spelling: {
    run: ({ root, config }) => runSpelling({ root, config: config.spelling ?? {} }),
    render: (r) => {
      for (const s of r.skipped) console.warn(`spelling: skipped ${s.file} (${s.reason})`);
      if (r.error) {
        console.error(`\n✗ spelling: ${r.error}\n`);
        return;
      }
      if (r.ok) {
        console.log(`spelling: scanned ${r.scanned} files, one spelling (${r.variant}) throughout.`);
        return;
      }
      console.error(`\n✗ spelling: ${r.findings.length} word(s) in the other variant. Use ${r.variant} spelling:\n`);
      for (const f of r.findings) {
        console.error(`  ${f.file}:${f.line}:${f.column}  ${f.found} → ${f.suggestion}`);
      }
      console.error(
        "\nReplace each word with the suggested spelling, in identifiers too (rename the\n" +
          "symbol and its callers). If a word is an external name, not your prose, quote it\n" +
          "in Markdown backticks or add a spelling.allowedRuns { text, reason } entry.\n",
      );
    },
  },
  "coverage-floors": {
    run: ({ root, config }) => runCoverageFloors({ root, config: config.coverageFloors ?? {} }),
    render: (r) => renderFloors("coverage-floors", r),
  },
  "mutation-floors": {
    run: ({ root, config }) => runMutationFloors({ root, config: config.mutationFloors ?? {} }),
    render: (r) => renderFloors("mutation-floors", r),
  },
  "new-file-has-test": {
    run: ({ root, config }) => runNewFileHasTest({ root, config: config.newFileHasTest ?? {} }),
    render: (r) => {
      if (r.error) {
        console.error(`\n✗ new-file-has-test: ${r.error}\n`);
        return;
      }
      if (r.skipped) {
        console.warn(`new-file-has-test: skipped — ${r.reason}`);
        return;
      }
      for (const a of r.allowlisted) console.warn(`new-file-has-test: ${a} is allowlisted`);
      if (r.ok) {
        console.log(
          `new-file-has-test: ${r.added.length} new source file(s) since ${r.base}, each reached by a test (${r.tests} test files walked).`,
        );
        return;
      }
      console.error(`\n✗ new-file-has-test: ${r.untested.length} new file(s) no test executes:\n`);
      for (const f of r.untested) console.error(`  + ${f}`);
      console.error(
        "\nAdd a test that imports each file (directly or through a module it imports).\n" +
          "Type-only imports do not count. For a file no unit test can load, add a\n" +
          "newFileHasTest.allowlist { file, reason } entry.\n",
      );
    },
  },
  "assertion-density": {
    run: ({ root, config }) =>
      runAssertionDensity({ root, config: config.assertionDensity ?? {} }),
    render: (r) => {
      if (r.ok) {
        console.log(`assertion-density: scanned ${r.scanned} test file(s), none wide but shallow.`);
        return;
      }
      console.error(`\n✗ assertion-density: ${r.findings.length} test file(s) assert too little:\n`);
      for (const f of r.findings) {
        console.error(
          `  ${f.file}: ${f.density.toFixed(2)} assertions per test (${f.assertions} assertions, ${f.exact} exact counted twice, ${f.tests} tests)`,
        );
      }
      console.error(
        "\nEach test should pin the behavior it exercises. Add assertions on the\n" +
          "observable result (prefer one exact whole-value match), or merge tests that\n" +
          "only differ in setup.\n",
      );
    },
  },
  changesets: {
    run: ({ root, config, flags }) =>
      runChangesets({
        root,
        config: {
          categories: config.changelog?.categories,
          ...(config.changesets ?? {}),
        },
        flags,
      }),
    render: (r) => {
      if (r.mode === "error") {
        for (const e of r.errors) console.error(`changesets: ${e}`);
        return;
      }
      if (r.mode === "add") {
        if (!r.ok) {
          for (const e of r.errors) console.error(`changesets: ${e}`);
          return;
        }
        if (r.warning) console.warn(`changesets: ${r.warning}`);
        console.log(`changesets: wrote ${r.file}`);
        return;
      }
      if (r.mode === "release") {
        if (!r.ok) {
          console.error("\n✗ changesets: nothing folded — fix these first:\n");
          for (const e of r.errors) console.error(`  ${e}`);
          return;
        }
        if (r.already) {
          console.log(`changesets: ${r.version} is already in the changelog — nothing to do.`);
        } else if (r.folded.length === 0) {
          console.log("changesets: no pending changesets — nothing to fold.");
        } else {
          console.log(
            `changesets: folded ${r.folded.length} changeset(s) into ${r.changelog} as ${r.version} (${r.date}) and deleted them. Commit both.`,
          );
          if (r.missingPr.length > 0) {
            console.warn(`  note: folded with no PR link: ${r.missingPr.join(", ")}`);
          }
        }
        return;
      }
      if (r.ok) {
        console.log(
          r.dirExists
            ? `changesets: ${r.count} pending changeset(s) in ${r.dir}, all valid.`
            : `changesets: no ${r.dir} directory — nothing to validate.`,
        );
        if (r.missingPr.length > 0) {
          console.warn(`  note: no "pr:" yet (add it once the PR exists): ${r.missingPr.join(", ")}`);
        }
        return;
      }
      console.error(`\n✗ changesets: ${r.errors.length} malformed changeset(s):\n`);
      for (const e of r.errors) console.error(`  ${e}`);
      console.error(
        '\nEach file needs a "---" frontmatter block with a known `category:` and an optional\n' +
          "`pr:`, then a non-empty description. Create one with\n" +
          '`iv-gate changesets --add <Category> "<text>" --pr <n>`.\n',
      );
    },
  },
};

function renderFloors(name, r) {
  if (r.skipped) {
    console.warn(`${name}: skipped — ${r.reason}`);
    return;
  }
  if (r.ok) {
    console.log(`${name}: no floor in ${r.file} went down since ${r.base} (${r.floors} floors).`);
    return;
  }
  if (r.error) console.error(`\n✗ ${name}: ${r.error}`);
  if (r.findings.length > 0) {
    console.error(`\n✗ ${name}: ${r.findings.length} floor(s) in ${r.file} went down without a reason:\n`);
    for (const f of r.findings) {
      console.error(
        f.kind === "removed"
          ? `  ${f.key}: removed (was ${f.from})`
          : `  ${f.key}: lowered ${f.from} → ${f.to}`,
      );
    }
    console.error(
      "\nFloors only go up. Restore the floor, or — as a deliberate policy exception —\n" +
        `add a new floorNotes entry in ${r.file} keyed by the floor (or its file / "global")\n` +
        "with a reason of at least a few words. A note that already existed at the base\n" +
        "does not count.\n",
    );
  }
}

function usage(stream = console.error) {
  stream(`iv-gate — run an Immaculate Vibes gate or tier

Usage:
  iv-gate <name> [--json] [gate-specific flags]
  iv-gate run <tier> [--no-cache] [--json]   # tiers: fast, heavy, full (config: tiers)
  iv-gate --list

Gate-specific flags:
  iv-gate changelog [--sync]          # --sync rewrites the mirror; default checks it
  iv-gate routes [--sync]
  iv-gate changesets                  # validate .changelog/*.md
  iv-gate changesets --add <Category> "<text>" [--pr <n>]
  iv-gate changesets --release <version> [--date YYYY-MM-DD]

Env:
  BASE_REF=<ref>    base for the diff gates (default origin/main)
  IV_GATE_SKIP=1    \`run\` passes without running anything (loud; never cached)

Available gates:
${Object.keys(GATES)
  .map((n) => `  - ${n}`)
  .join("\n")}`);
}

async function runTierCommand(args) {
  const tier = args[1];
  if (!tier || tier.startsWith("--")) {
    console.error("iv-gate: `run` needs a tier name (fast, heavy, full, or one from config `tiers`)\n");
    usage();
    process.exit(2);
  }
  const asJson = args.includes("--json");
  const root = findProjectRoot();
  const config = await loadConfig(root);
  let result;
  try {
    result = await runTier({
      root,
      config,
      tier,
      gates: GATES,
      useCache: !args.includes("--no-cache"),
      quiet: asJson,
    });
  } catch (err) {
    if (err instanceof TierError) {
      console.error(`iv-gate: ${err.message}`);
      process.exit(2);
    }
    throw err;
  }
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  }
  process.exit(result.ok ? 0 : 1);
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    usage(console.log);
    process.exit(args.length === 0 ? 2 : 0);
  }

  if (args[0] === "--list") {
    for (const name of Object.keys(GATES)) {
      console.log(name);
    }
    process.exit(0);
  }

  if (args[0] === "run") {
    await runTierCommand(args);
    return;
  }

  const name = args[0];
  const asJson = args.includes("--json");
  const gate = GATES[name];

  if (!gate) {
    console.error(`iv-gate: unknown gate "${name}"\n`);
    usage();
    process.exit(2);
  }

  const root = findProjectRoot();
  const config = await loadConfig(root);
  // Pass remaining args (minus the gate name and --json) as flags so gates
  // like `changelog` can read mode switches such as --sync.
  const flags = args.slice(1).filter((a) => a !== "--json");
  const result = await gate.run({ root, config, flags });

  if (asJson) {
    console.log(JSON.stringify({ gate: name, ...result }, null, 2));
  } else {
    gate.render(result);
  }

  if (result.mode === "error") process.exit(2);
  process.exit(result.ok ? 0 : 1);
}

main().catch((err) => {
  console.error(`iv-gate: ${err?.stack ?? err}`);
  process.exit(2);
});
