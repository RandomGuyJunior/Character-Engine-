# Source code readability and maintainability

This is the coding standard for the Ajourney Character Engine. **Behavior,
correctness, safety and measured performance take priority over aesthetic
rewrites.** Small, reviewable refactors are preferable to reformatting the
entire application in one commit.

## Expectations for new and modified code

- Use **2-space indentation**, LF newlines, a final newline, and no trailing
  whitespace. Keep control-flow blocks visually separated. Run
  `npm run check:style`; the check enforces baseline hygiene across all
  TypeScript and JavaScript sources.
- Prefer meaningful identifiers for persistent concepts
  (`property`, `definition`, `index`, `source`, `target`).
  Very short identifiers are suitable only for obvious local loops or hot paths.
- Prefer ordinary multi-line branches with early returns over dense nested
  ternaries and multiple semicolon-separated statements. Aim for 100–120
  columns. Complex regular expressions and unavoidable URL strings may be
  longer, but should be named and documented.
- Document **why** a non-obvious invariant exists: what owns state, when
  indexes invalidate, when operations can be interrupted, how rollback works,
  and whether APIs return detached copies. Avoid comments that merely repeat
  the statement below them.
- Name helper functions by their responsibility. Keep parsing, validation,
  state mutation, persistence and DOM authoring independent. A method should
  have one clear purpose; extract meaningful helpers rather than hiding
  complicated control flow in anonymous callbacks.
- Keep Engine and Encounter rule data declarative. Do not add arbitrary
  JavaScript evaluation or game-specific character classes, Origins, damage
  types or weapon rules in the generic kernel.
- **Do not** change a public API, serialized data shape, execution order,
  queue tie-breaking or notification timing as part of a formatting-only
  refactor. Behavior changes need their own tests and explicit documentation.
- Avoid cloning an entire character, queue or UI sheet in hot paths for the
  sake of cleaner syntax. Retain indexed lookups, cached calculations and
  browser-native animation. Benchmark if a refactor adds substantial work.
- Preserve existing external contracts while renaming local variables or
  breaking out private helpers. Tests should cover successful and failed
  operations and boundary cases.

## How to validate a behavior-preserving refactor

1. Inspect the old implementation and note any observable API/error/snapshot
   behavior; do not guess that an unusual branch is redundant.
2. Make one focused change to a module or coherent cluster of helpers.
3. Add a regression for behavior not covered by the existing suite, including
   edge cases and failure paths.
4. Run `npm run check:style`, `npm test`, and
   `node scripts/check-docs.mjs`.
5. For hot-path changes, compare the same representative workload with the
   previous commit using the benchmark scripts.
6. Commit to `main` only after successful CI. Never claim an entire module
   is safe merely because syntax checks pass.

## Initial repository-wide audit (November 2026)

The source inventory includes the TypeScript kernel, examples and tests,
browser JavaScript and presentation modules. It exposes an uneven readability
baseline rather than a single consistent style.

| Area | Maintainability observation | Improvement strategy |
| --- | --- | --- |
| `src/engine.ts` | Large authoritative runtime (~1,200 lines); several dense selector, mutation and graph methods | Clarify individual algorithms; separate private collaborators only with explicit rollback and benchmark evidence |
| `src/encounter.ts` | Shared scheduler (~600 lines), sensitive to order, interruption and transaction boundaries | Isolate distinct responsibilities incrementally; require queue oracle and save/resume tests |
| `web/workspace.mjs` | Large Character Studio controller (~1,580 lines), mixing API, rendering, inspector forms and interactions | Extract cohesive authoring controllers gradually; require real-browser interaction verification |
| `src/library.ts` | Definition indexing/instantiation previously compressed into ~27 lines | Expand data flow, preserve clone and metadata-index semantics |
| `web/formula-language.mjs` | Parser, tokenization, precedence and friendly name resolution compressed into ~95 lines | Name the grammar and make each branch explicit without changing emitted ASTs |
| `src/validate.ts` | Several compact validation branches obscure trust boundaries | Clarify bounded traversal and expression rejection conditions before tackling remaining validators |
| `src/presentation.ts`, `src/visual-composition.ts`, `web/app.mjs` | Some long combined expressions; fewer module boundaries than desirable | Refactor in small groups under rendering and serialization regression tests |
| `src/containers.ts`, `src/rounds.ts`, `src/visual-dom.ts`, `web/composable-parts.mjs` | More consistent separation and manageable line lengths | Maintain current organization; avoid reformatting for its own sake |

This is a **source-level maintainability audit**, not a claim of a full formal
semantic/security review of every execution path. The hygiene script reports
long lines but does not yet reject them globally: imposing a strict global
limit before cleaning existing complex modules would create a large,
high-risk cosmetic diff. Future focused edits should reduce that baseline.

## Module ownership

- `src/engine.ts`: state, incremental dependency graph, rules, transactions.
- `src/encounter.ts`: actor coordination, one shared queue, reactions,
  resumable operations.
- `src/merging.ts` and `src/containers.ts`: optional rule subsystems.
- `src/library.ts`: immutable templates and metadata selection.
- `src/validate.ts`: untrusted declarative input checks.
- `src/presentation.ts` and visual modules: projections and editor models.
- `web/*`: browser inputs, rendering, local service and demos.

When working in one module, preserve the boundaries described in
[DESIGN](../DESIGN.md) and the
[production readiness gates](PRODUCTION_READINESS.md).
