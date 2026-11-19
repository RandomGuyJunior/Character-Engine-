# v0.7 status — multi-character targeting implemented

Implemented in this release: separate actor engines joined by a shared Encounter; actor groups; configurable named action target slots with 0..N counts; target validation; source exclusion; sharing policy; optional per-step revalidation; cross-character response routing; reaction preemption and exact cursor resumes; single-action multi-target effects; declarative multi-role child submissions; compact encounter-only sessions; replay validation; a simple target-picker web demo; regression tests and scenario benchmark.

Remaining: robust distributed-atomic cross-character effects under commit-time event failures; action-level simultaneous execution; actor ownership/permissions; geometry/visibility/candidate predicate plugins; process-wide immutable definition catalogs; a full visual encounter editor; huge-scale/real browser workloads; full fuzz/property-based tests; hardened public mutable maps.

For legacy solo Engine operations, use `Engine.submit()`; the new shared queue is invoked through `Encounter.submit()` and does not automatically absorb operations submitted to individual actor engines. Integrating all operation submission through one world-level command dispatcher remains future work.

---

# Production-hardening roadmap and explicit limitations

## Status after v0.6 (current)

**Completed this release:** versioned full game/session JSON snapshot and restore, pending player decisions and operation cursors, event firing counters, setup barriers, handler-plan compatibility validation, typed payload schema validation, expression/effect validation at rule installation, transactional queue revision/cancel recovery, presentation layout editing primitives, and a synthetic 1,109-property / 400-operation scenario. **89 automated tests passed.**

**Still missing or incomplete, ordered by risk:**

1. **Prove complete transaction atomicity** across every combined property, graph, modifier, choice, event and operation mutation (the rollback journal is better but is not formally complete).
2. **Improve incremental math** beyond red-green evaluation: reduce transitive invalidation traversal, benchmark dynamic dependency activation and compiled expressions, and measure typed-array/interned-ID alternatives.
3. **Session integrity and migration:** formal schema validation for every snapshot field, explicit snapshots of multi-actor permissions and ruleset version identities, serialization consistency under concurrent actors, deterministic replay logs.
4. **Complete scheduler policy and UI:** data-defined eligibility filters, recursive operation chain diagnostics, multiple player decisions, robust priorities under concurrent changes; user-editable responsive layouts, virtualization and accessible drag-and-drop.
5. **Browser and mobile end-to-end tests:** our automated Node tests and HTTP/syntax checks pass, but a sandbox browser policy blocks visiting local pages, so interactive browser behavior was not verified here.
6. **Property-based fuzzing and low-end hardware profiling**, with memory and worst-case latency benchmarks; exact production performance remains unproven.

The lists below preserve the historical engineering plan. Earlier comments that session snapshots or rule validation are completely absent are superseded by this v0.6 status; the advanced versions remain future work.

## Status after v0.5

The current release builds on v0.4 with correct rollback for property and subtree deletion in the tested common registration cases; rollback-aware operation and event-handler unregistration; reversible choice registration; per-field dirty index buckets; linear hierarchy ordering; heap cancellation cleanup; and deep cloning of initial formula configurations. The test suite now has **68 tests** including an independently evaluated randomized formula DAG.

**Remaining risks:** the transaction journal has not been exhaustively proven atomic for every combination of structural and event mutations; mutable public maps still allow callers to bypass engine invariants; the full operation/session state cannot yet be saved and resumed across process restarts; dynamic dependency branches are still conservatively indexed; expressions are not precompiled; and large multi-actor/browser workloads need more coverage.

In particular, source field invalidation still walks the transitive reverse graph; the unchanged-value early cutoff saves expression evaluations but not the invalidation traversal. This remains a main next target.

## Status after v0.4

Implemented since v0.3: red-green expression cutoff (not graph-traversal cutoff); subvalue selectors and their UI/ongoing-modifier tracking; nested savepoint rollback for common mutations, event-caused field effects and operation field effects; retryable failed operations; selectable queue ordering; targeted UI index maintenance; and example drag/drop item containers. Automated tests increased to **58**.

Still incomplete: full structural mutation rollback (notably arbitrary removal/re-registration combinations), operation/session persistence, transaction isolation across multiple actors, compiled/validated expressions, dynamic runtime dependency pruning, scheduler eligibility filters, fuzz testing, and production browser test coverage.

The following list is the original roadmap, annotated by this status note. Any text below saying "currently not implemented" may refer to v0.3 and should be read with this update.


The goal is a fast, secure, data-driven character engine. The current prototype proves many core mechanics but does **not** yet fulfill every item to production quality. The gaps are ordered by engineering priority.

## P0 — correctness and reliable state

1. **Full rollback transactions.** `transaction()` presently batches notifications but does *not* roll back mutations when a later operation throws. `choose()` does as much preflight validation as possible, but multiple property/event/operation mutations are not a formally atomic commit. Add a change journal or copy-on-write transaction context that can roll back fields, graph links, index changes, definitions, queued operations and UI-facing notifications together.
2. **Failed structural-edit rollback.** Ambiguous dependency cycles intentionally raise an error, but the partially edited formula/metadata/modifier may need explicit restoration. Formalize candidate-graph validation prior to commit and diagnostic ownership across multi-property edits.
3. **Generic condition-dependent dependency tracking.** Expression dependencies are currently conservative: references in both branches of a conditional may be indexed even if one branch is never evaluated. Add runtime dynamic dependency discovery, safe graph edits and cycle validation when conditions switch branches.
4. **Operation rule validation and typed payload schemas.** Current operation data is JSON-like and expressions are typechecked at runtime. Add validated, compiled schemas and semantic constraints (including declared payload paths and handler effect policies) before execution.
5. **Persistence of an in-flight game.** Character snapshots intentionally omit queued/suspended operations and player decisions. Add separate session snapshots containing queue, wait state, handler plan version/cursor, and safe rehydration of shared rule definitions.
6. **Event causality and recovery.** Propagate structured operation context through field changes where needed, without retaining every completed operation indefinitely. Add user-facing loop diagnostics and per-chain limits distinct from formula cycles.

## P1 — performance and ergonomics

7. **Red-green dependency execution:** aggressively stop propagation past unchanged calculated values, rather than only suppressing unnecessary observer notifications. Experiment with topological/incremental computation and dynamic dependency fingerprints.
8. **Compiled expression ASTs:** validate once, compile to indexable opcodes or preallocated evaluators, benchmark against recursive AST walking. No user-supplied executable JS.
9. **Field ID interning and numeric slots:** test string maps against dense numeric IDs and typed arrays with tombstones/reuse, for memory and latency.
10. **Incremental selector and layout editing:** maintain membership indexes more directly for high-frequency metadata changes and avoid rebuilding every element index during layout edits.
11. **UI virtualization:** mount only visible parts of enormous property lists, with stable keyed identity, selector-driven collections and independent item subscriptions.
12. **Scheduler abstraction:** the current behavior is Ajourney's default Speed-descending, creation-sequence ascending. Extract policy as a validated pluggable strategy, including explicit handling of waiting decisions, nested setup and dynamically changed priorities.
13. **Non-scalar data rules:** typed object/vector expressions, deterministic serialization and comparators for nested JSON state.
14. **Definition-ID + delta storage:** share immutable field formula definitions rather than serializing the entire instance configuration each time; allow per-instance overrides without mutating global definitions.

## P2 — product features and toolchain

15. **A fully interactive character-sheet editor:** drag/drop, keyboard-accessible order changes, palette, component variants, component templates and saved alternative sheets for the same character.
16. **Theme and animation presets:** reusable animation states, reduced-motion preferences, visual tokens, responsive layout presets and CSS sanitization of user-supplied theme values.
17. **Structured schema migration:** versioned character/sheet/rule files and import/export compatibility tests.
18. **Multi-actor game sessions:** characters can operate in one world scheduler with explicit actor references, permissions, cross-character transactions, concurrent decisions and deterministic replay.
19. **Fuzz/property-based tests:** graph mutation sequences, random nested operation trees, queue priority invariants, selector membership consistency, event loops and serialization round trips.
20. **Profiling on target environments:** browser, desktop, mobile and low-powered machines. Monitor allocations, GC pauses, tail latency and memory pressure as carefully as average execution time.

## Safety/resource limits already implemented

- Runtime formula errors produce diagnostics rather than infinite recursion; 2k- and 6k-node chains were exercised.
- Cycles can suppress an attributable source and recover when its problematic edge disappears.
- Recursive event propagation and magnitudes have configurable safety limits.
- Operation `run()` has an explicit step limit and operations remain resumable if the limit is reached.
- Completed operations are released from active storage by default; log capacity is bounded.
- Named action effects are declarative JSON-compatible data; arbitrary scripts are not evaluated by the engine.

## Practical recommendation

Treat v0.4 as **the working reference implementation**, not the last word on speed. Preserve the documented external data contracts and tests, build a deterministic benchmark suite, then implement P0 rollback/validation and P1 graph optimization before migrating a large real Ajourney character sheet.


## v0.8: merging and conditions

Incremental binary Potency merging, independent property/condition source contributions, event-ticked condition expiration, and operation-driven condition application are implemented. Future work: condition-owned arbitrary modifiers, property suppression, operation handlers, configurable duration pausing, structural transaction hardening, and broader merge strategies.


## v0.9 status: condition-owned effects

Implemented: temporary condition-owned modifier contributions, independent suppression reasons, target-owned operation-handler registration, activation/deactivation cleanup, expiration cleanup, snapshot restoration, protected merge outputs, and randomized source-contribution tests. Conditions use lightweight virtual owner IDs by default.

Still missing: arbitrary reapplication policies (refresh, strongest, replace, extend, accumulate), generic condition duration policies, complete multi-actor transactional atomicity, unified world-level operation dispatch, strict encapsulation of all public maps, dynamic graph branch pruning, full UI visual-effects runtime, browser/mobile end-to-end verification and migration across ruleset schema revisions. Earlier historical roadmap entries may be superseded by these implementation notes.


## v0.10 status: coordinated multi-character effect steps

Implemented: `Engine.coordinate()` joins the existing per-engine undo journals for a single logical step. The Encounter executor uses it to stage actor mutations, propagate their events, and only then publish observer changes. If any participating actor fails during a step, all participating actor states are rolled back; tests exercise failure on the actor committed second. Full action-level atomicity across sequential stages/targets, concurrent actor isolation, world-level scheduling and external I/O rollback remain outstanding.


## v0.11 status: unified Encounter operation dispatch and modular filters

Character-originated `Command.operation` events now submit to their attached Encounter scheduler, and local Engine operation execution is disallowed while attached. New `queueWhen` predicates, queue-wide filters and a configurable waiting policy supplement Speed/creation ordering. Ineligible work remains queued; predicate evaluation is repeated as necessary without losing operation cursors. Policies participate in session restore validation. The action handler's entire declarative effect list is a scheduling step; changing priorities mid-effect does not interrupt it. Still outstanding: full multi-stage action atomicity, concurrent decision ownership/permissions, queue-filter indexing for heavily blocked workloads, fully generalized world event scheduling and production replay/invariant verification.


## v0.11 nested-operation ancestry

An Encounter operation now records `parentId` and `depth` for child operations created during an existing operation effect or character event. The configurable `maxOperationDepth` bounds runaway nested creation and is persisted/validated in Encounter session snapshots. This is a recursion guard, not a complete cycle-detection algorithm for arbitrary event loops. A configured scheduler step budget still bounds total execution.


## v0.12 visual runtime and interactive Core demo

Implemented: subscribed renderer-independent VisualRuntime with connector, chains, magic-circle and multi-press unlock effects; visual state persistence and non-replay of committed commands; active-frame membership indexing; one SVG ornament overlay and browser Core demo with cached path geometry, responsive layout and reduced-motion support. Engine rules stay outside the frame loop.

Remaining before production: browser end-to-end interaction and image verification; GPU/low-end-device profiling; full visual timeline composition, optional particles/audio, runtime element removal, tab-aware offscreen virtualization, server-authoritative unlock permissions, and a full visual-layout editor.


## v0.13: general-purpose composition runtime

Implemented: JSON-configurable HTML/SVG node tree, indexed presentation mappings, reusable native-animation tracks, timeline offsets, pointer/keyboard interaction triggers, transactional multi-press commands and visual-only snapshots; browser adapter uses Element.animate() and no JavaScript animation-frame loop. The earlier shape-specific v0.12 runtime remains for compatibility. Outstanding: user-facing authoring tools, asset sandboxing, parameterized reusable components, reactive animation state machines, browser E2E, accessibility validation, GPU profiling and policy enforcement for externally supplied assets.


## v0.14: configurable composition authoring workspace

Implemented: generic composition document model, structural copy-on-write edits, bounded undo and redo, renaming and dependency cleanup, live preview, item tree, JSON inspector, import/export, keyboard undo shortcuts and test coverage. Animation remains browser-native; the document editor does not enter the rule calculation path. Remaining work: direct manipulation in the preview, graphical keyframe editor, reusable parameterized components, remote asset policies, browser end-to-end and GPU profiling, fine-grained incremental preview patching.
