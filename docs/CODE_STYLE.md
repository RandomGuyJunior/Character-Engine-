# Code standards and maintainability

Ajourney's Character Engine is designed to be worked on by humans. **Readable,
reviewable code is part of correctness.** The source format, static checks,
module boundaries and review procedure below apply to the entire repository.
They are not optional conventions.

## Automated standards

The repository uses pinned, local development dependencies: Prettier for
formatting, ESLint for structural safety, and TypeScript in strict mode for
type checking. Both standard checks run in GitHub Actions.

```sh
npm ci
npm run format          # apply the project's formatter
npm run format:check    # fail if any supported file differs
npm run lint            # catch unsafe/confusing control flow
npm run check:style     # whitespace, file endings, conflict markers
npm test                # compile and run complete regression suite
node scripts/check-docs.mjs
```

The same formatting is applied to TypeScript source, tests, example code,
browser JavaScript, HTML/CSS, JSON fixtures and workflow YAML. Configuration
lives in [`.prettierrc.json`](../.prettierrc.json). Lines use two-space
indentation, LF endings, semicolons and a 100-column target. Long literals and
complex regexes may exceed the target when splitting would reduce clarity.

ESLint requires explicit braces on control-flow bodies and rejects unsafe
constructs such as `eval`, debugger statements, unreachable branches,
duplicate switch cases, and unsafe `finally` behavior. TypeScript remains
strictly typed. ESLint is not a substitute for type checking or tests.

The existing source hygiene tool remains a useful baseline and reports
remaining long lines without rejecting legitimate long strings. Prettier's
check is the formatting authority.

## Readability rules

- Prefer descriptive names reflecting the domain, such as `sourceProperty`,
  `pendingOperation`, `conditionDefinition`, or `targetField`.
  Short loop indices are fine for local iteration, not for persistent state.
- Prefer explicit, single-purpose functions and small cohesive modules.
  Extract reusable parsing, validation, UI widgets and query logic from large
  stateful classes rather than adding another method to a monolith.
- Add comments about **invariants, ownership, failure behavior and complexity**.
  Avoid repeating self-explanatory statements. Explain why an apparently
  unusual branch, retry, or rollback exists.
- Use early returns, ordinary control blocks and named helpers. Avoid
  multiple state mutations crammed onto one line or deeply nested ternaries.
- Keep exported TypeScript types and function contracts understandable.
  Treat error messages, snapshot formats and ordering rules as observable APIs.
- Keep module state private. Public inspection surfaces should be detached,
  not writable references into the Engine, queue or shared Library catalog.
- Keep the generic engine free of game-specific Ajourney classes, Origins,
  damage types, fixed Potency limits, inventory categories and visual assets.
- Never run untrusted user-written JavaScript for character formulas or rules.
  Preserve the validated declarative expression format.
- Do not perform full-character scans, snapshot cloning or repeated validation
  inside hot paths just to make the code look shorter. Measure both time and
  memory before restructuring performance-sensitive code.

## Responsibility boundaries

| Module | Responsibility |
| --- | --- |
| `src/engine.ts` | Authoritative character state, calculations, transactions, command/event processing |
| `src/engine-utils.ts` | Pure field-path, type and change-trigger helpers |
| `src/encounter.ts` | Shared scheduler, actors, action execution, reaction boundaries and session state |
| `src/encounter-rules.ts` | Pure Encounter action validation and rule fingerprinting |
| `src/merging.ts`, `src/containers.ts` | Optional condition/merge and hierarchy aggregation rules |
| `src/library.ts` | Detached reusable definitions and indexed template selection |
| `src/validate.ts` | Hostile declarative data validation before installation |
| `src/presentation.ts`, visual modules | UI projections, composition models, native browser animation |
| `web/workspace.mjs` | Studio orchestration, account/character state and renderer integration |
| `web/studio-controls.mjs` | DOM control widgets, themed dialogs, autocomplete and transient UI behavior |
| `web/formula-language.mjs` | Author-friendly formula compiler (no arbitrary evaluation) |
| `web/formula-display.mjs` | Read-only, collision-safe formula AST display |
| `test/` and `web/*.test.mjs` | Regression, randomized oracles, rollback and browser-adapter contract tests |

These are logical boundaries. A large authoritative class may remain large
where separating mutable ownership would make transactions less understandable.
Extract *pure or independently-owned components first*, and split stateful
subsystems only when tests cover the interactions.

## Refactoring and verification

1. Determine what each change can affect: public values, errors, event order,
   notifications, transaction rollback, operation priority, persistence,
   dynamic selectors, or UI interactions.
2. Preserve external behavior and make a focused code change. Renaming exported
   identifiers or altering snapshot formats requires explicit compatibility
   work, not an incidental readability commit.
3. Add tests where the old contract was implicit. Use independent behavior
   oracles and realistic negative cases; do not rely exclusively on snapshots.
4. Run the full build, tests, lint, formatting, and documentation checks.
5. For performance-sensitive code, run relevant benchmarks on unchanged
   workloads and compare throughput, p95/p99 and allocations where measured.
6. Commit validated code to `main` only when CI passes. No unused temporary
   workflows, generated `dist/` output or local account data belongs in git.

## Review status

As of November 2026 the initial audit found dense, inconsistent formatting
throughout the repository, especially the large Engine, Encounter and
Character Studio controllers. A repository-wide formatting pass establishes
the common baseline; pure Engine utilities, Encounter rule validation and
Studio controls have been separated from their parent controllers.

**Formatting does not itself prove semantic correctness or ideal modularity.**
Some large stateful orchestrators still require continued human-oriented
design review. The accompanying regression tests establish concrete covered
behavior, not complete formal correctness or real-browser accessibility.
Consult [production readiness](PRODUCTION_READINESS.md) before describing
the project as certified for public deployment.
