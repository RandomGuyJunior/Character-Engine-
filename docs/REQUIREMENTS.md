# Design requirements and acceptance matrix (v0.25)

Source of truth: [Design alignment](DESIGN_ALIGNMENT.md), the actual current code, and executable tests. **Implemented** does not mean formally verified. The v0.25 CI suite passed **263 of 263 tests** on GitHub Actions, including randomized hierarchy aggregation tests. Passing tests establish verified scenarios, not universal correctness or browser/GPU performance.

For release acceptance, see [Production-readiness gates](PRODUCTION_READINESS.md). The matrix distinguishes implemented behavior from test coverage and outstanding risks.

Status definitions: **Implemented** = code exists for the agreed central behavior; **Partial** = works but important designed variants are missing; **Not implemented** = still requires a subsystem. Tests named below establish limited properties, not universal proof.

| Requirement | Status | Implementation / remaining gap | Critical acceptance test |
|---|---|---|---|
| Mixed formula rewrites and stored values under rollback | Initial oracle coverage | `test/completion-formula-oracle.test.ts`: 26-node acyclic graph, 300 seeded mutation batches including injected failures; checks every derived value, public revision and subscriber silence | Extend to structural CRUD, cycles, source activation, selector/modifier graph, import/resume and failure injection |\n| Stable property identity, arbitrary fields and subvalues | Implemented | `src/engine.ts`, `src/types.ts` | Random CRUD matches reference model |
| Hierarchy separate from dependency/ownership/UI | Implemented | Parent/children, owner, UI tabs distinct | Reparent without changing formulas or layout |
| Cached incremental formulas and cycle safety | Partial | Red/green evaluation; transitive invalidation still traverses | Compare random dynamic graphs against full recomputation |
| Activation with multiple suppression reasons | Implemented | Inactive preserves inspect snapshot | Nested suppress/release permutations |
| Indexed metadata and field selectors | Partial | Per-field indexes and dynamic membership, broad-query fallback | Compare random indexes vs brute-force scan |
| Ordered additive/replacement/min/max modifiers | Implemented | Generic modes; no universal custom reducer protocol | Random resolver reference oracle |
| Events with configurable triggers and firing policies | Partial | Every-N/magnitude/rearm/threshold; causal payload not complete | Nested events, partial failure, rearm invariants |
| Immutable shared library definitions and instantiated subtrees | Partial | Library still exposes mutable map; persistence not delta-compressed | Repeated instantiation with randomized choices |
| Data-defined choices with parent placement | Partial | Metadata eligibility, selection count, placement | Dynamic prerequisites and source lifecycle |
| Named action-specific operations | Implemented | No hardcoded `damage` operation; custom payload, triggers | Fire Strike + save + counterattack |
| Target-owned group handlers and direct property targets | Implemented | Operation has cursor, not source-owned handler list | Group edits during interruption |
| Speed-descending, creation-order queue | Implemented | Binary heap, queue-wide filters, action-specific eligibility, blocked state, configurable waiting policy | Independent stable-sorting oracle and blocked-operation reactivation tests |
| Setup barriers, pauses, reactions and resumption | Partial | Global setup barrier, preserved cursor, optional waiting-policy continuation; multi-user coordination pending | Nested waiting, cancellation, concurrent choices |
| Multi-actor Encounter roles and target validation | Implemented | Multi-target stages and shared scheduler | Randomized actor selection and priority |
| Atomic changes across actors in one effect step | Implemented | `Engine.coordinate` defers notifications and rolls back all actor journals; v0.10 | Late failure on second actor leaves both unchanged |
| Atomicity across an entire multi-stage action | Partial | `transaction:'atomic'` coordinates all stages/targets in one synchronous transaction. Decisions and direct scheduler controls are disallowed; sequential is the default | Failure in later stage restores all earlier stages/targets; unsupported controls rejected and work bounded |
| One shared Encounter queue including attached character events | Implemented | Actor `Command.operation` routes through Encounter; standalone Engine remains available only when unattached | Event-triggered reaction preempts parent and rollback cancels child |
| Condition instances separate from Properties | Implemented | Virtual condition-source IDs, no synthetic property per condition | Apply/remove thousands without orphan registrations |
| Condition-owned temporary modifiers/suppressions/handlers | Implemented | Registration lifetime tied to condition instance | Two independent suppressions, expiry, rollback, restore |
| Condition duration | Partial | Named-event tick counters only | Duration from operation completion, save result, clock policy |
| Condition reapplication/stacking policies | Partial | Same-instance reject/refresh/extend/replace and independent accumulation by distinct IDs implemented; strongest/across-definition precedence not implemented | Refresh/extend/suppress/replace/rollback/save-restore oracle |
| Binary Potency aggregation | Implemented | Independent contributions; safe integer then BigInt internally | Random add/remove/activate oracle |
| Cached hierarchy sums and admission constraints | Partial | Opt-in `ContainerRuntime` over existing hierarchy with sum metrics, per-node child inclusion, insert/remove/state validation; custom reducers/concurrency missing | Randomized aggregate oracle, direct Engine.add/move/remove rejection and rollback tests |\n| Other generic merge strategies | Partial | Modifier modes exist; merge registry supports binary only | Sum/max/min/custom aggregate reference tests |
| Comprehensive condition/source lifecycle | Partial | Owned effects clean up on expiry; more source linking needed | Delete/equip/unequip/redefine while operations suspended |
| Character and operation save/load | Partial | JSON snapshots, cursors, plans, timers; no general migrations | Save at every runtime state and deterministic replay |
| Strong API encapsulation/untrusted data validation | Partial | AST/payload validation; many public mutable Maps remain | Reject malformed/cyclic/oversized snapshots and direct writes |
| UI tabs, bindings, selectors, layouts, themes | Implemented | `Presentation`; minimal web renderer | Browser E2E bind/unbind and moving UI elements |
| Configurable visual effects and interactive unlocks | Partial | Generic composition nodes, bindings, tracks, timelines and triggers use native browser animation; a basic creator-facing authoring workspace now exists. E2E and GPU profiling remain | Native keyframes, arbitrary SVG, transactional unlock, browser E2E and frame budgets |
| Measured optimization and leak freedom | Partial | Synthetic benchmarks and bounded log/queue | p50/p95/p99, GC, low-end devices; reference parity |
| Deterministic randomized CI and replay seeds | Partial | Seeded merger and queue tests introduced | All subsystems property-based fuzzed and shrunk |
| Cross-version schema migrations | Not implemented | Snapshot version 1, rejects incompatible plans | Upgrade old saves without changing game meaning |

## Character Studio feedback acceptance (v0.25)

| Requirement | Implementation | Open validation |
| --- | --- | --- |
| No green defaults | New UI card and picker defaults use warm bronze tones | Browser light/dark contrast review |
| Delete characters safely | Owner-only DELETE with revision and explicit confirmation; UI requires typing DELETE | Backups, undo/recovery for production |
| No phantom empty display area | Composed cards omit the edit-only placeholder when no display parts exist | Cross-browser rendering |
| Actual HP bar | Clearly visible progress track, numeric linked current/max, configurable fill | Live browser visual QA |
| Generated identity | Random property and UI IDs; character ownership remains independent | Migration, import collision policy |
| Efficient linking | Filtered search, selected chips and individually removable links | Keyboard screen-reader audit |
| Natural typed property values | Typed primary `value`, `{{Mana}}` and `{{Mana.current}}` display aliases, autosave on field change | Duplicate-name authoring UX, browser E2E |


## Composable UI controls (v0.24)

| Requirement | Initial implementation | Remaining verification |
| --- | --- | --- |
| Clean character library | Only character names displayed; revision remains internal to optimistic concurrency | Browser E2E |
| Transient notifications | Success/error notices auto-dismiss with longer error visibility | Browser timing test |
| Flexible sheet grid | 1–3 per-tab columns and card span/start support left+middle or middle+right | Responsive layout E2E |
| Rich card composition | Colored header + independently colored/bordered text, icon, bar and button components | WYSIWYG, advanced formatting, browser visual regression |
| Four textbox authoring types | Display, expanded, focused, and conditionally hidden targeting any selected slot | Rule authoring usability/accessibility |
| Exclusive popup/expansion | `none|expand|focus`, conditional content-gated affordance, safe DOM modal | Full keyboard/focus-trap browser test |
| Existing sheet preservation | Legacy cards render unchanged, explicit non-destructive migration | Migration UX E2E |

## Modular UI editing requirements (v0.23)

| Requirement | Verified first implementation | Open work |
| --- | --- | --- |
| Property/UI graph separation | UI links are display-only; actual value-change notifications trigger indexed card refresh | Browser-level performance/interaction tests |
| Multiple linked properties per UI element | `props.linkedProperties` with Save, scoped field tokens and autocomplete `{{id.field}}` | Visual per-property binding pickers for more complex components |
| No implicit subvalue | New property has empty fields; typed subvalues added on demand | Rich type editing and safe field renames |
| Opt-in display functionality | Reorderable Text, bar, Tooltip, Expandable details, Button | Advanced visual feature library and non-JSON rule/action authoring |
| Styled creation flow and help | Themed dialogs for new tab/property/UI element/subvalue and label help icons | Browser E2E, keyboard/screen-reader audit |

## Character Studio acceptance (v0.22)

| Requirement | Current implementation | Open production gap |
| --- | --- | --- |
| User entry point and character overview | Local registration/sign-in, character list, character creation | Production identity, account recovery, database, per-device sessions |
| Unique character ownership | Stable random IDs, owner-scoped read/edit and revision conflicts | Server identity/audit, GM access grants, concurrent write isolation |
| Combined UI and property Edit Mode | Property tree, fields/subvalues, formulas, metadata, UI cards, tabs and advanced layout JSON | Rules/event authoring, library templating, undo/redo, browser E2E |
| Tooltips, expandable cards, ordering | Configurable element props, maximum binding, grid width and order | Advanced visual composer interoperability and UI accessibility testing |
| Light/dark mode | Visual Composer palette extended to full workspace | Browser contrast testing, persistent per-account preferences |
| Credential handling | Salted scrypt, HttpOnly local sessions, rate limits, localhost-only routing | Security-reviewed hosted auth, transport security, durable store, recovery and monitoring |

## State encapsulation (v0.21)

| Requirement | Status | Evidence / remaining work |
| --- | --- | --- |
| Prevent bypassing property indexes through public Maps | Implemented for main Engine stores | Private authoritative registries, cloned read APIs, direct mutable internal lookup; mutation regression tests |
| Prevent bypassing Encounter roster/queue indexes | Implemented for main Encounter stores | Detached inspection views and validated action replacement |
| Prevent mutating shared Library definitions behind metadata index | Implemented | Private definition catalog; returned values detached |
| Keep hot-path calculation indexed and local | Preserved in architecture | Private direct lookup, targeted handler and property-name APIs; full performance distributions still needed |
| Server accounts, permissions and cross-user write isolation | Not implemented | Require authenticated authoritative service and write access decisions |
| All runtime internals and listener callbacks safe against hostile clients | Partial | Other public APIs/runtime objects, subscription boundaries and third-party asset handling need audit |

## Party/round requirements (v0.20)

| Requirement | Status | Evidence/limitation |
| --- | --- | --- |
| Parties with stable member IDs | Initial implementation | `PartyRegistry` and membership indexes; no global user account authorization |
| GM-selected overview properties | Initial implementation | Configurable field path/maximum projected from one authoritative Engine per character |
| Several parties per Encounter | Implemented in wrapper | Registers party members and `party:<id>` target groups, rejects duplicate ownership |
| Configurable initiative order and tie breakers | Initial implementation | Provided rolls or numeric fields, highest/lowest, optional secondary fields |
| Ajourney-style party-owned initiative spots | Initial implementation | Original rolls determine spots; party assigns unused member each round |
| Explicit round clock for conditions | Initial implementation | Once-per-round coordinated named event; no real-time/offline ticking |
| GM multiplayer controls and service save unit | Not implemented | Web prototype has no authentication, multi-browser sync or unified persistence |

## Version history and verification

See [Release notes](../RELEASE_NOTES.md) for version-by-version changes and the test count at each milestone. Earlier implementation summaries are no longer repeated here, because their missing-feature lists quickly become obsolete.

The current generic visual pipeline is [CompositionRuntime](COMPOSITION.md) with the [v0.14 editor](EDITOR.md). [VisualRuntime](VISUAL.md) is a legacy shape-specific compatibility interface.

## Container aggregation and constraints — initial implementation

**Initially implemented:** numeric recursive aggregate caching, child exclusion, and declarative insert/remove/state rules on the existing parent/children hierarchy. No second item registry is stored. **Still missing:** arbitrary reducers, multiplayer transfer authorization, fully encapsulated public hierarchy/maps, and UI/editor integration. See [Containers](CONTAINERS.md) and [Roadmap](../ROADMAP.md).

## Priority and delivery gates

**Gate A — correctness:** Complete action-level atomicity, safe property mutation boundaries, comprehensive rollback invariants, and strict snapshot validation. Requires randomized stateful models, not only examples.

**Gate B — game functionality:** advanced condition precedence and expiration policies, configurable merge strategies beyond binary Potency and sum, arbitrary container policies, source ownership and dynamic choice eligibility. Encounter-attached operation submissions already share its queue. Requires end-to-end multi-actor/condition/reference tests.

**Gate C — calculation speed:** Conditional dependency pruning; expression compilation; index changes; benchmarked dense and sparse workloads. No optimization ships unless reference-result equality is preserved.

**Gate D — presentation:** generic compositions/editor exist; validate native animation timing, graphical keyframe authoring, reduced motion, browser/mobile E2E and GPU profiling. Must never cause game-formula recalculation on animation frames.

**Gate E — production hardening:** Persistent game schema versions and migrations, deterministic replay/fuzz seeds, permissions and multiplayer concurrency isolation, long-running resource profiling.

The README should link to this matrix; each implemented feature should update its status and tests in the same commit. A passing test run is evidence for tested scenarios, **not proof of every possible rule combination**.
