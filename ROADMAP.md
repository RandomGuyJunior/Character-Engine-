# Ajourney Character Engine — current roadmap (v0.25)

This is the **current-state** planning document. For what earlier releases added or lacked, see [Release notes](RELEASE_NOTES.md). For a requirement-by-requirement status, see [Requirements matrix](docs/REQUIREMENTS.md). Design history must not be mistaken for today's implementation state.

**Status:** a tested configurable engine and presentation baseline, **not** production-certified. Follow the explicit [production release gate](docs/PRODUCTION_READINESS.md) before declaring production readiness. No benchmark or test count alone establishes general correctness, security, latency or browser compatibility.

## Character library and property authoring refinements (v0.25)

The local character library now has a deliberately confirmed delete action, typed root property values, generated property/UI IDs and search-based property linking. UI templates suggest unique human property names (e.g. Mana) and subvalues (e.g. Mana.current). Inspector fields commit on blur/change, and progress bars render visibly with configurable fill.

**Next gates:** browser E2E and accessibility verification, visual editing without nested JSON, safe deletion recovery/backup, account migration and production identity/database/authorization. The existing localhost service is **NOT** a public deployment backend.


## Completion delivery plan (in progress)

The [staged completion and verification plan](docs/COMPLETION_PLAN.md) tracks independent correctness oracles, explicit performance budgets, missing kernel semantics, persistence and separate deployment/browser gates. Work begins with deterministic graph-rewrite and rollback testing; this does **not** close the production-readiness gate.

## Implemented foundations

- Character properties with typed subfields, parent/child hierarchy, independent `owner`, metadata indexes, indexed selectors, formulas, modifiers and multiple suppression reasons. Optional `ContainerRuntime` supports cached numeric subtree sums, child-contribution exclusion and declarative insert/remove/state admission rules.
- Bounded event processing, named operations, target-owned handler groups, priority queue ordered by Speed and creation sequence, setup barriers, player choices and resumable handler cursors.
- An Encounter-owned queue for attached actors, including character-event-originated operations, configurable eligibility and waiting policies, nested-operation ancestry and depth limits.
- Coordinated rollback and delayed observer notifications **within one cross-character effect step** (not an entire action containing multiple steps).
- Lightweight conditions with independent Potency contributions, temporary modifiers, suppression and response handlers; event-ticked expiry, snapshot restoration and per-definition `reject`/`refresh`/`extend`/`replace` same-instance reapplication.
- Character/game and Encounter-session snapshots with compatibility checks for registered handlers, rule signatures and queue policies.
- Separate Presentation bindings, generic configurable HTML/SVG composition and native browser animations; copy-on-write composition editor with bounded history, undo/redo and live preview.

## Parties and round-based combat (v0.20)

The first generic party/initiative layer is implemented: party ID/member registry; configurable GM overview projections; multiple parties attached to an Encounter; fixed individual or party-owned turn slots; customizable score inputs, sorting and tiebreaks; explicit end-of-round condition ticks. No real-time timers or offline effects exist.

Remaining: authoritative GM/player permissions, full character identity service, turn-start/end clocks when explicitly designed, forced/skipped turn semantics, safe persistence of round/Encounter/characters as one server save unit, and real browser E2E checks. See [Parties](docs/PARTIES.md).

## Authoritative state isolation (v0.21)

The primary property, formula-index, modifier, event, handler and operation maps are now runtime-private. Public inspection returns detached snapshots; Engine and Encounter mutation must use validated APIs, with safe action replacement and revision-aware operation payload editing. Library definitions are isolated from metadata indexes. Internal calculation uses direct private lookup, not expensive clones. See [API](docs/API.md) and [Production Readiness](docs/PRODUCTION_READINESS.md).

Open work: auditing the remaining public mutable runtime objects and subscription/callback aliases, implementing account-level permissions and persistent atomic service transactions, and proving performance on representative loaded-character workloads.

## Account-first user workflow and editing (v0.22)

The default local entry point is now a character library after account sign-in. A localhost-only account API supports username/password registration (salted scrypt), opaque HttpOnly sessions, character ownership, revision checks and saved Engine/sheet records in a gitignored local JSON store. Users can create characters and use one Edit Mode to author properties, values, subvalues, formulas, metadata, display cards, tooltips, expansion and tabs. The original Visual Composer supplies the visual design system; light and dark palettes are available.

**This is not public-hosting infrastructure.** Before production replace the development credential/session/JSON persistence implementation with a reviewed identity provider, transactional database, authorization controls (including GM/party permissions), backup/recovery, audit and load/browsers security testing. Avoid rehydrating whole Engines on every edit in the production active-character cache. Continue with [Character Studio guide](docs/CHARACTER_STUDIO.md).

## Display-oriented character sheet authoring (v0.23)

Character UI elements now link to any number of properties and show their linked subvalues through `{{id.field}}` completion. This does not create computational dependencies, and actual-value notifications redraw only affected UI cards. Features like Text, bar, Tooltip, Expand and Button are opt-in and reordered directly. Properties start without a forced `value` subfield. Creation uses themed dialogs and inspectors have explanatory labels. Old ElementSpec bindings remain available. See [Character Studio](docs/CHARACTER_STUDIO.md).

Remaining: richer visual feature authoring, undo/redo, arbitrary value formatting, rule-event and operation authoring without JSON, browser accessibility and E2E verification. Production account/database integration remains a separate gate.

## Composable card authoring and display controls (v0.24)

The default Character Studio supports separate colored title headers, independent body components, conditional textboxes in three presentation slots, mutually exclusive focus versus inline expansion, optional per-part borders and colors, and start/width placement in a three-column layout. Empty conditional content produces no inert popup affordance. The sidebar no longer exposes character revisions, and notifications dismiss automatically. Existing v0.23 cards can be upgraded explicitly. Rendering uses DOM nodes and safe limited rich text.

Remaining editor work: drag-and-drop layout, robust rich-text WYSIWYG authoring, detailed styling presets, more component types and command editors, comprehensive keyboard/screen-reader/browser regression tests. Production identity and persistence remain separate open blockers.

## Priority 0 — correctness and safety

1. **Multi-stage atomicity:** opt-in synchronous `transaction:'atomic'` now coordinates all selected targets/stages with a bounded work budget. Default `sequential` retains reactions and player waits. Still missing: a durable, explicit saga/compensation design for actions spanning decisions/reactions, and stronger failure injection for dynamically registered handlers/event-created children.
2. **Rollback coverage:** v0.17 restores public revision across failed savepoints and adds a randomized state oracle, but more is required: faults at every graph, event, condition, Encounter queue and cross-actor step, including full observer/cache invariants.
3. **Encapsulation and safe input:** v0.21 protects principal Engine, Encounter and Library maps through runtime-private storage and cloned read APIs. Remaining: other public runtime objects/callback aliases, hostile rules/assets, browser CSS/SVG/URL sanitization and server-side authorization. The visual DOM adapter is **not** a complete sanitizer.
4. **Persistence and migrations:** v0.19 adds iterative hostile-snapshot shape/size/prototype preflight on character, game, Engine session and Encounter session restoration. Still required: schema-version migration policies, cross-version tests, deterministic replay traces and deeper semantic verification; incompatible snapshots are rejected rather than migrated.
5. **Condition behavior:** implemented same-instance `reject`, `refresh`, `extend` and `replace`, while separate IDs accumulate independently. Remaining: strongest/across-definition precedence, pause-on-suppression options, richer expiry policies, source-specific refreshing rules and reference-oracle coverage of complex lifetimes.
6. **Concurrency and permissions:** multiple users acting on one Encounter, decision ownership, authorization, synchronization, and external side-effect boundaries remain outside the current test guarantees.

## Priority 1 — calculation and scheduling performance

1. **Dynamic dependency tracking:** formula references in inactive conditional branches can still conservatively invalidate downstream fields. Benchmark and implement branch-aware dependency pruning only with reference-oracle correctness tests.
2. **Expression execution:** compare compiled/validated expression representations against the existing AST interpreter. Do not introduce executable user JavaScript.
3. **Selector and editor incremental maintenance:** reduce work on frequently edited large hierarchies; consider numeric handles/typed-array layouts only when real profiles show worthwhile end-to-end gains.
4. **Scheduling scalability:** blocked-operation eligibility checks can scan many queued items. Explore indexed wake-up dependencies and benchmark sustained queues, nested reactions and priority changes.
5. **General aggregation:** the merge registry currently supports binary Potency stacking. The hierarchy aggregate runtime supports additive numeric sums; max/min/custom reducers, complex source updates and broader conditional aggregation are still missing.

## Priority 2 — configurable game structures and presentation

1. **Container model (initial implementation):** cached numeric sums, optional child exclusion and data-defined insert/remove/state rules are implemented over the **existing** parent/children hierarchy. Next: custom hierarchical reducers, dynamic constraint editing, field/formula edge cases, concurrent authorization and hardened public-map mutation boundaries. [Implementation guide](docs/CONTAINERS.md).
2. **Visual composition authoring:** graphical keyframe/timeline controls, direct SVG control-point editing, reusable parameterized components, accessible reorder and interaction editing. The current v0.14 editor has a generic JSON inspector and basic HTML drag positioning.
3. **Rendering:** offscreen/tab virtualization, browser accessibility and end-to-end interaction tests, low-end/mobile/GPU profiling, visual regression screenshots and safe external asset policy.
4. **Non-scalar data:** richer typed JSON/object operations, well-defined serialization/comparison and permission-aware validation.

## Verification gates

[Production-readiness gate matrix](docs/PRODUCTION_READINESS.md) is the release acceptance checklist. No passing test count alone closes it.

- **Functional gate:** independent oracles for formulas, selectors, aggregation, scheduling and all source-lifetime events.
- **Transaction gate:** failing at every operation step leaves the defined observable state unchanged; multi-actor effect-step and bounded, no-suspension atomic actions are tested, but durable cross-decision atomicity is not guaranteed.
- **Persistence gate:** pause/save/restore at every supported execution state yields the same result and trace as uninterrupted execution under compatible rules.
- **Performance gate:** compare p50/p95/p99 latency, memory, allocations and GC for identical realistic workloads. Record Node/browser/device versions and run conditions.
- **Presentation gate:** verify real browser interaction, keyboard/accessibility, reduced motion, editor history, absence of character recalculation during native animation, and GPU/frame costs.

## How to reproduce existing checks

```sh
npm install
npm test
node scripts/check-docs.mjs
npm run benchmark
npm run benchmark:math
npm run benchmark:index
npm run benchmark:hierarchy
npm run benchmark:scenario
npm run benchmark:encounter
npm run benchmark:editor
npm run benchmark:containers
npm run benchmark:conditions
```

Benchmarks are synthetic, **not guarantees**. See [Design alignment](docs/DESIGN_ALIGNMENT.md), [Performance](PERFORMANCE.md), [Design](DESIGN.md), and the maintained [API](docs/API.md). Historical milestones belong in [Release notes](RELEASE_NOTES.md).
