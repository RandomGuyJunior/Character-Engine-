# v0.5 release notes — correctness, hierarchy imports, indexing and queue cleanup

**Release scope:** targeted changes to v0.4, preserving the existing JSON-compatible property/operation/presentation concepts and external API. No hardcoded equipment, inventory, damage or saving throw rules were introduced.

### Changes

- Restorable property deletions and subtree rollbacks in the tested cases, including event handlers, target-owned operation handlers and modifier relationships.
- Undo for event-handler removals, handler removals and newly added character choices; tied-priority operation handlers restore their original registration order.
- Field-specific dirty index buckets for fast indexed selector queries on unrelated changing fields.
- Linear-time topological sorting of a property hierarchy supplied in any order; cyclic parent declarations are rejected before mutation.
- Immediate removal of cancelled and rolled-back queued operations, avoiding retained heap tombstones.
- Deep-copy initial property field schemas and formulas to protect runtime graph structure from accidental external mutation.
- Ten new regression tests, including a deterministic independently evaluated mathematical DAG; the total test count is **68**.
- Two new standalone, bounded benchmark commands, documented in `PERFORMANCE.md`.

### Limitations

The calculation graph still propagates invalidations across reachable dependents even when red-green evaluation later avoids their recalculation. Expression compilation, full session snapshot/rehydration, schema migration, all-structure transaction fuzzing, cross-character transaction isolation, and browser e2e tests remain unimplemented. See `ROADMAP.md`.

---

# Ajourney Character Engine v0.4 — release notes

**Status:** tested reference implementation, not production-certified.

## New since v0.3

- Red-green math early cutoff: unchanged computed values stop downstream expression *evaluation*. Reverse graph traversal remains.
- Generalized indexed selectors: `where` searches metadata; `fields` searches ordinary scalar subvalues, including booleans such as `equipped` and nulls. Calculated scalar fields are indexed on demand.
- Dynamic ongoing modifiers can attach/detach when watched subvalues change.
- `self` expression references now create correct graph edges in formulas and modifier amounts.
- Nested transaction savepoints and undo journaling for field writes and many structural changes. Field effects triggered by failed operations and events roll back.
- Failed operations return an explicit error state, remain inspectable, and may be retried after correction.
- Resumable operation scheduler avoids unnecessary heap reinsertion between consecutive handlers. Queue sorting is configurable through `queueOrder`.
- Presentation subscriptions avoid rebuilding fixed-binding indexes after routine value changes. Layout updates only rebuild the relevant element bindings and propagate nested visibility.
- Browser demo includes a drag/drop inventory tab. It represents containers and equipped state as normal property subvalues; there is no engine-level equipment subsystem.

## Verification in this environment

- `npm test`: **58 passed, 0 failed**.
- `npm run demo`: Fire Strike + player reaction + higher-Speed Counter Strike + Heat Resistance = attacker Health 27, defender Health 25. The original operation resumes at its next handler.
- `npm run benchmark`: 4,000 independent properties, 1,000 indexed queries, 1,000 isolated updates, 500 UI element subscriptions.
- `npm run benchmark:math`: 2,000-property chain; unchanged intermediate math result requires **4** expression calls in v0.4 versus **6,004** in v0.3 under the comparison method.
- `node --check web/app.mjs`: passed. Local demo server returned HTTP 200 for HTML and compiled JavaScript. Full headless browser test **not completed** because this environment blocked local browser navigation.

## Limitations

- Full rollback is not guaranteed for every structural removal and registration edge case.
- Current invalidation traverses the reverse graph even when the change eventually stops at an unchanged intermediate result.
- Dynamic operation eligibility filters, complete operation/session serialization, expression compiler, typed payload schema validation, fuzz/property-based testing, responsive UI virtualization, and production-grade cross-actor coordination remain unfinished.
- Queue `payload` ordering assumes queued ordering fields are not mutated externally while waiting in the heap. Mutations during an operation are applied before it is requeued.
- Benchmarks are single-environment observations, not guarantees for production hardware.

See `README.md`, `DESIGN.md`, `PERFORMANCE.md` and `ROADMAP.md` for details.
