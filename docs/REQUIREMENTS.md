# Design requirements and acceptance matrix (v0.14)

Source of truth: our Ajourney character-engine design decisions, plus the actual current code. **Implemented** does not mean formally verified; verification status is tracked separately. The prior verified v0.11 scheduler suite passed **150 of 150 tests**. v0.12 visual-runtime verification is tracked separately; passing tests establish specific behavior, not formal proof.

Status definitions: **Implemented** = code exists for the agreed central behavior; **Partial** = works but important designed variants are missing; **Not implemented** = still requires a subsystem. Tests named below establish limited properties, not universal proof.

| Requirement | Status | Implementation / remaining gap | Critical acceptance test |
|---|---|---|---|
| Stable property identity, arbitrary fields and subvalues | Implemented | \`src/engine.ts\`, \`src/types.ts\` | Random CRUD matches reference model |
| Hierarchy separate from dependency/ownership/UI | Implemented | Parent/children, owner, UI tabs distinct | Reparent without changing formulas or layout |
| Cached incremental formulas and cycle safety | Partial | Red/green evaluation; transitive invalidation still traverses | Compare random dynamic graphs against full recomputation |
| Activation with multiple suppression reasons | Implemented | Inactive preserves inspect snapshot | Nested suppress/release permutations |
| Indexed metadata and field selectors | Partial | Per-field indexes and dynamic membership, broad-query fallback | Compare random indexes vs brute-force scan |
| Ordered additive/replacement/min/max modifiers | Implemented | Generic modes; no universal custom reducer protocol | Random resolver reference oracle |
| Events with configurable triggers and firing policies | Partial | Every-N/magnitude/rearm/threshold; causal payload not complete | Nested events, partial failure, rearm invariants |
| Immutable shared library definitions and instantiated subtrees | Partial | Library still exposes mutable map; persistence not delta-compressed | Repeated instantiation with randomized choices |
| Data-defined choices with parent placement | Partial | Metadata eligibility, selection count, placement | Dynamic prerequisites and source lifecycle |
| Named action-specific operations | Implemented | No hardcoded \`damage\` operation; custom payload, triggers | Fire Strike + save + counterattack |
| Target-owned group handlers and direct property targets | Implemented | Operation has cursor, not source-owned handler list | Group edits during interruption |
| Speed-descending, creation-order queue | Implemented | Binary heap, queue-wide filters, action-specific eligibility, blocked state, configurable waiting policy | Independent stable-sorting oracle and blocked-operation reactivation tests |
| Setup barriers, pauses, reactions and resumption | Partial | Global setup barrier, preserved cursor, optional waiting-policy continuation; multi-user coordination pending | Nested waiting, cancellation, concurrent choices |
| Multi-actor Encounter roles and target validation | Implemented | Multi-target stages and shared scheduler | Randomized actor selection and priority |
| Atomic changes across actors in one effect step | Implemented | \`Engine.coordinate\` defers notifications and rolls back all actor journals; v0.10 | Late failure on second actor leaves both unchanged |
| Atomicity across an entire multi-stage action | Not implemented | Each stage/target is still a commit boundary | Failure in last stage restores *all* prior stages |
| One shared Encounter queue including attached character events | Implemented | Actor `Command.operation` routes through Encounter; standalone Engine remains available only when unattached | Event-triggered reaction preempts parent and rollback cancels child |
| Condition instances separate from Properties | Implemented | Virtual condition-source IDs, no synthetic property per condition | Apply/remove thousands without orphan registrations |
| Condition-owned temporary modifiers/suppressions/handlers | Implemented | Registration lifetime tied to condition instance | Two independent suppressions, expiry, rollback, restore |
| Condition duration | Partial | Named-event tick counters only | Duration from operation completion, save result, clock policy |
| Condition reapplication/stacking policies | Not implemented | Independent instances available; no refresh, extend, strongest, etc. | Repeated applications per source and precedence |
| Binary Potency aggregation | Implemented | Independent contributions; safe integer then BigInt internally | Random add/remove/activate oracle |
| Other generic merge strategies | Partial | Modifier modes exist; merge registry supports binary only | Sum/max/min/custom aggregate reference tests |
| Comprehensive condition/source lifecycle | Partial | Owned effects clean up on expiry; more source linking needed | Delete/equip/unequip/redefine while operations suspended |
| Character and operation save/load | Partial | JSON snapshots, cursors, plans, timers; no general migrations | Save at every runtime state and deterministic replay |
| Strong API encapsulation/untrusted data validation | Partial | AST/payload validation; many public mutable Maps remain | Reject malformed/cyclic/oversized snapshots and direct writes |
| UI tabs, bindings, selectors, layouts, themes | Implemented | \`Presentation\`; minimal web renderer | Browser E2E bind/unbind and moving UI elements |
| Configurable visual effects and interactive unlocks | Partial | Generic composition nodes, bindings, tracks, timelines and triggers use native browser animation; a basic creator-facing authoring workspace now exists. E2E and GPU profiling remain | Native keyframes, arbitrary SVG, transactional unlock, browser E2E and frame budgets |
| Measured optimization and leak freedom | Partial | Synthetic benchmarks and bounded log/queue | p50/p95/p99, GC, low-end devices; reference parity |
| Deterministic randomized CI and replay seeds | Partial | Seeded merger and queue tests introduced | All subsystems property-based fuzzed and shrunk |
| Cross-version schema migrations | Not implemented | Snapshot version 1, rejects incompatible plans | Upgrade old saves without changing game meaning |

## Current verified milestones

- **v0.9**: Condition-owned modifiers, suppressions and target-side handlers; virtual condition sources; persistence; protected merge outputs; seeded binary aggregation oracle. GitHub Actions: **132/132 tests passed**.
- **v0.10**: Coordinated actor transaction per effect step; no partial notifications when a later actor fails. GitHub Actions: **134/134 tests passed**. Both documentation workflows passed.

## v0.11 scheduler implementation

- Character operation commands route into Encounter and cannot use separate actor-local queues while attached.
- Action-owned `queueWhen` expressions and queue-wide declarative filters allow eligibility changes independent from Speed.
- Previously blocked high-Speed operations may preempt lower-Speed work when they become eligible at a handler boundary.
- Waiting policy can halt or continue independent work; policies are persisted and validated.
- Operations created during execution retain their parent ID and ancestry depth. A configurable depth bound stops unbounded nested reaction chains.
- See [OPERATIONS.md](OPERATIONS.md) for operational contracts and the three new scheduler test suites.

## v0.12 visual runtime

- Existing visual runtime extended with committed-command non-replay, separate versioned interaction snapshots, fine-grained animated-effect tracking, and validation.
- Browser Core demo renders glowing engraved paths, chained seals, circles, and repeated-click unlocks with a single SVG ornament layer.
- Browser renderer caches path samples at layout/resize; core-engine fields are never read per animation frame.
- Added visual state, persistence and 500-effect no-engine-read tests. Actual browser/GPU performance and accessible UI testing remain outstanding.
- See [VISUAL.md](VISUAL.md) for design boundaries and renderer guidance.

## v0.13 configurable composition

The v0.12 special-case effects have been retained for compatibility and replaced as the recommended architecture by generic `CompositionRuntime` and `DOMComposition`. Creators define HTML/SVG nodes, value mappings, animation tracks, timelines and interaction rules in structured data. Keyframe animation uses native Web Animations, not character calculation. See [COMPOSITION.md](COMPOSITION.md).

## v0.14 visual authoring

The new `CompositionEditor` adds copy-on-write document edits, bounded undo/redo, reference-safe node/track renames, conservative deletions and JSON export/import. `web/editor.html` provides a browser workspace with live preview and a generic configuration inspector. Structural preview updates are coalesced; native animations remain outside the character engine. See [EDITOR.md](EDITOR.md).

## Priority and delivery gates

**Gate A — correctness:** Complete action-level atomicity, safe property mutation boundaries, comprehensive rollback invariants, and strict snapshot validation. Requires randomized stateful models, not only examples.

**Gate B — game functionality:** Universal operation submission; full condition stacking/expiration; configurable merge strategies; source ownership and dynamic choice eligibility. Requires end-to-end multi-actor/condition/reference tests.

**Gate C — calculation speed:** Conditional dependency pruning; expression compilation; index changes; benchmarked dense and sparse workloads. No optimization ships unless reference-result equality is preserved.

**Gate D — presentation:** Visual decorators/connectors, interactive unlock timelines and renderer integration, reduced motion, browser/mobile testing. Must never cause game-formula recalculation on animation frames.

**Gate E — production hardening:** Persistent game schema versions and migrations, deterministic replay/fuzz seeds, permissions and multiplayer concurrency isolation, long-running resource profiling.

The README should link to this matrix; each implemented feature should update its status and tests in the same commit. A passing test run is evidence for tested scenarios, **not proof of every possible rule combination**.
