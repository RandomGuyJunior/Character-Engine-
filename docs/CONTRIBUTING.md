# Documentation and contribution policy

Documentation is part of the feature, not a follow-up task.

## Required when changing engine behavior

1. Change source and add or update a regression test under `test/`.
2. Update [`API.md`](API.md) whenever a public method, option, input shape, error condition, scheduling rule or persistence contract changes.
3. Update the matching runnable example in `examples/` for user-visible behavior.
4. Update the root [`README.md`](../README.md) if the quick start, architecture, version, commands, or supported features changed.
5. Add a short compatibility note in `ROADMAP.md` when a change is not backward compatible, incomplete, or requires migrations.

## Documentation sources of truth

- `src/types.ts`: exact JSON/TypeScript contracts.
- `src/engine.ts`, `src/encounter.ts`, `src/presentation.ts`, `src/library.ts`: actual executable APIs.
- `test/`: expected behavior for edge cases.
- `examples/`: copyable integration examples.
- `docs/API.md`: human-facing method catalog and usage guide.
- `README.md`: concise entrypoint, install and links.
- `ROADMAP.md`: explicit limitations and risks.

If docs and code disagree, fix them in the same change. Do not advertise unimplemented features. Benchmark claims must state workload and environment.

## Before merging a change

```sh
npm install
npm run build
npm test
node scripts/check-docs.mjs
```

The documentation checker verifies files, relative Markdown links and a core set of public method signatures. It is a **drift detector, not API completeness verification**: it cannot verify that methods perform what the prose promises. The tests and code review must cover those semantics.

## Version maintenance

- Document the current `package.json` version.
- When the serialized game or encounter format changes, update the persistence section, describe incompatibilities and add round-trip/restore tests.
- When queue behavior changes, test equal Speed/creation order, faster reaction preemption, and resumption at the next handler.
- When response-handler registration changes, verify that operations still do not own character registrations.
- When a new major subsystem is added, add a link to its guide from the root README.

There is no background process that autonomously rewrites documentation. Keeping it up to date requires this check in future changes and reviewing semantics together with the code.
