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
