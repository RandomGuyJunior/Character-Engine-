# Documentation and contribution policy

For readable source formatting, naming and safe behavior-preserving refactors, see
[Code style and maintainability](CODE_STYLE.md). Run `npm run check:style`
before committing source edits.

Documentation is part of the feature, not a follow-up task.

## Required when changing engine behavior

1. Change source and add or update a regression test under `test/`.
2. Update [`API.md`](API.md) whenever a public method, option, input shape, error condition, scheduling rule or persistence contract changes.
3. Update the matching runnable example in `examples/` for user-visible behavior.
4. Update the root [`README.md`](../README.md) if the quick start, architecture, version, commands, or supported features changed.
5. Update [`ROADMAP.md`](../ROADMAP.md) for **current** remaining gaps; add chronological release changes to [`RELEASE_NOTES.md`](../RELEASE_NOTES.md), rather than appending old-version status sections to the roadmap.
6. When the change affects visual composition, update [`COMPOSITION.md`](COMPOSITION.md), [`EDITOR.md`](EDITOR.md), or legacy [`VISUAL.md`](VISUAL.md) as applicable. Keep shape-specific example effects out of the generic architecture.

## Documentation sources of truth

- `src/types.ts`: exact JSON/TypeScript contracts.
- `src/engine.ts`, `src/encounter.ts`, `src/presentation.ts`, `src/library.ts`: gameplay, event, operation and sheet APIs.
- `src/merging.ts`: merge-group and lightweight condition runtime.
- `src/containers.ts`: optional generic hierarchical aggregates and admission policies.
- `src/visual-composition.ts`, `src/visual-dom.ts`, `src/visual-editor.ts`: generic visual composition/renderer/editor contracts.
- `src/visual.ts`: legacy shape-specific visual runtime, not the recommended new authoring architecture.
- `test/`: expected behavior for edge cases.
- `examples/`: copyable integration examples.
- `docs/API.md`: human-facing method catalog and usage guide.
- `README.md`: concise entrypoint, install and links.
- `ROADMAP.md`: **current** limitations and priorities.
- `RELEASE_NOTES.md`: chronological historical changes; old “not yet implemented” entries do not describe current state.
- `PERFORMANCE.md`: measured workloads, environments, complexity and historical benchmark provenance.
- `DESIGN.md`: active architecture and boundaries, distinct from release history.
- `docs/REQUIREMENTS.md`: requirement status and acceptance gates.

If docs and code disagree, fix them in the same change. Do not advertise unimplemented features. Benchmark claims must state workload and environment.

## Before merging a change

```sh
npm install
npm run build
npm test
node scripts/check-docs.mjs
```

The documentation checker verifies the root/docs Markdown inventory, relative links, basic fence/backtick formatting and a selected set of current public method signatures. Do not emit literal backslash-plus-backtick sequences when generating Markdown. It is a **drift detector, not API completeness verification**: it cannot verify that methods perform what the prose promises. The tests and code review must cover those semantics.

## Version maintenance

- Document the current `package.json` version in the README/API current-state documents. Do not rewrite historical release measurements or pin `npm test` descriptions to stale historical counts.
- When the serialized game or encounter format changes, update the persistence section, describe incompatibilities and add round-trip/restore tests.
- When queue behavior changes, test equal Speed/creation order, faster reaction preemption, and resumption at the next handler.
- When response-handler registration changes, verify that operations still do not own character registrations.
- When a new major subsystem is added, add a link to its guide from the root README and add its selected public methods to `scripts/check-docs.mjs`.
- Keep gameplay APIs separate from presentation and browser-native animation. Production claims require evidence against [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md). When the hierarchy container system changes, update `docs/CONTAINERS.md`, `docs/DESIGN_ALIGNMENT.md`, tests and benchmark coverage. Do not document a future container aggregate/constraint facility as implemented just because the property hierarchy exists.

There is no background process that autonomously rewrites documentation. Keeping it up to date requires this check in future changes and reviewing semantics together with the code.

For GM party and Encounter round changes, maintain `src/parties.ts`, `src/rounds.ts`, [Party/round API](PARTIES.md), the GM browser prototype, and the matching engine tests. No real-world-time condition progression should be added without a new explicit game design decision.

Authoritative Engine/Encounter/Library records use ECMAScript runtime-private fields. Do not reopen direct Map write access for UI or compatibility. Add narrowly scoped, read-only lookup APIs where hot-path performance requires it, and test state encapsulation and aggregate benchmarks together. All character edits must use supported Engine transactions.
