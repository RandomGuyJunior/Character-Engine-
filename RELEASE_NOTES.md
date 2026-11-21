# Ajourney Character Engine — release history

This is the **historical changelog**, not the current roadmap. Statements such as “not implemented,” “current limitations,” and historical test counts apply **at the time of that release**. For the present v0.22 state, see [README](README.md), [API](docs/API.md), [Requirements](docs/REQUIREMENTS.md) and [Roadmap](ROADMAP.md).

## v0.25 — streamlined character editor, typed properties and character deletion

- New properties and UI elements receive opaque generated IDs rather than user-entered identifiers.
- Property creation chooses Number, Text, Boolean or JSON and creates a typed primary `value`; additional subvalues remain optional.
- UI text references can resolve unique linked-property names, such as `{{Mana}}` and `{{Mana.current}}`, with name-based typing suggestions.
- Replace linked-property checkbox lists with searchable results and removable selected chips.
- Inspector field changes save on change/blur rather than requiring each field's Save button.
- Replace the default light-green headers with warm bronze, remove the empty display placeholder on expandable-only cards, and make progress bars visibly thicker with configurable fill.
- Provide owner-only character deletion with explicit typed confirmation and revision checks. This local deletion has no recovery mechanism.
- Add character ownership/deletion and property-alias regression tests; full public-server authentication and visual browser testing remain open.


## v0.24 — composable cards, rich focus and conditional textboxes

- Character sidebar now displays only names, without player-visible type/revision metadata. Notifications automatically disappear after a short interval.
- Adds per-tab 1/2/3-column layouts with configurable card width and start column, including left+middle and middle+right spans.
- Cards have independently configurable colored headers, icons, background/text/border colors and nested ordered parts. Parts may repeat and each has its own placement and styling.
- Textbox authoring supports visible, expanded, focused-rich and conditionally hidden variants; a hidden textbox can occupy any of those three locations. Conditions use linked character subvalues.
- Card interaction is mutually exclusive inline expansion or a focused popup. The entire card is clickable; it displays a concise indicator only when eligible expanded/focused content exists, so no empty interactions are shown.
- A progress bar part selects current and maximum numeric subvalues, with optional caption and per-part styling; rich text supports safe bold/italic/bullet formatting.
- Adds server-side validation of composable parts and layout colors, pure visibility tests, a small DOM renderer test, and owner-backed save/retrieve verification. **262/262 tests pass** on the implementation branch.
- Older flat feature-based cards remain supported and may be explicitly converted.
- Production identity/database and full browser E2E/accessibility remain **unverified**.

## v0.23 — linked-property UI elements and on-demand display features

- UI elements now link to one or many character property IDs, with a saved selection and visible subvalue variable list.
- Added `{{property.field}}` autocomplete, scoped to the linked property list for text, tooltip, expanded details and bar captions.
- New elements have no unused display options; add and reorder Text, Progress bar, Tooltip, Expandable information and Button independently.
- Removed automatic `value:0` on new properties. Optional subvalues use a styled add-field dialog and support any validated Engine field type.
- Replaced browser prompts/confirmations for the primary authoring workflow with consistent composer-themed dialogs; added contextual help tooltips for unfamiliar labels.
- Browser updates only linked displayed cards upon *actual* field-value transitions. The Engine's calculation graph remains independent of UI display references.
- Added pure and persistence integration tests. Existing legacy bindings remain supported; public server authentication and browser accessibility certification remain open.

## v0.22 — account-first Character Studio and configurable Edit Mode

- Root URL now opens a character-library application with localhost-only username registration/login and individually owned character records.
- Added a development API for salted scrypt hashes, opaque HttpOnly cookies, owner-scoped character read/edit, revision conflict checks, bounded inputs, local storage and safe file serving. **Not production authentication or persistence.**
- A unified Edit Mode adds/removes/edits character properties, typed fields/subvalues, expressions and metadata; authors UI elements, selectable field/max bindings, customizable labels, tooltips, expandable details, position and tabs.
- New workspace matches the Visual Composer's palette and typography, with a light/dark theme toggle. Existing combat, GM and composer demos remain.
- Added Presentation tab authoring APIs and account/character isolation integration tests.
- Outstanding: production identity/database/recovery, GM permissions, real browser E2E/accessibility, sophisticated rule authoring, load testing.

## v0.21 — protected character and Encounter state boundaries

- Converted the principal Engine and Encounter state/registration Maps to runtime-private collections with detached public inspection copies. Direct write-through mutation of those maps is no longer a supported API.
- `Engine.require()` now returns a detached Property. Added `getPropertyName()`, `getHandler()` and `propertyCount` for targeted reads without whole-registry copies on normal calculation/Encounter paths.
- Protected Library definition records from out-of-band mutation while preserving indexed definition preparation.
- Added validated `Encounter.replaceAction()` for idle rule updates and retained `Engine.reviseOperation()` for controlled payload/Speed changes.
- Protected object-valued `read`/`eval` results and per-subscriber notification objects against mutation of live caches.
- Added narrow safe hierarchy accessors to keep container moves O(depth) and avoid whole-character snapshots on the hot path.
- Added corruption regression cases and migrated former direct-mutating tests to supported APIs. Verified suite: **247/247 tests**. State encapsulation is improved; account authorization, distributed transactions, production persistence and safe browser assets remain open release blockers.

## v0.20 — GM party management and configurable Encounter rounds

- Added `PartyRegistry`: persistent party identity, member references, GM overview field selection and configurable ownership of initiative positions.
- Added `EncounterRounds`: attach multiple parties, register `party:<id>` target groups, calculate initiative from provided rolls or character fields, customize high/low ordering and tie-breakers, and support both ordinary and party-owned initiative slots.
- Ajourney group initiative uses each character's original initiative score to determine slot positions, then allows the party to choose which unused member takes each slot **each round**.
- Explicit `nextRound()` calls emit one configurable condition event per participant through coordinated transactions. No wall-clock or offline condition processing.
- Added browser GM party/round workspace and regression tests; baseline expanded from 225 to **237 passing tests** on the implementation branch.
- Remaining work: authoritative access control, unified save coordination, more intricate skipped/forced turn semantics, cross-browser E2E.

## v0.19 — bounded save and session input validation

- Added iterative snapshot validation before character, game, local Engine session and Encounter session restoration.
- Rejects cycles/repeated references, unsafe object keys, non-plain prototypes, non-finite numbers, oversized strings and excessively nested/large data.
- Preserves support for exported direct snapshots containing undefined optional fields; validation does not run in gameplay hot paths.
- Added seven hostile-input and valid-roundtrip tests; **225/225 tests passed** on the first verified CI run.
- Does not yet provide schema migrations, hostile visual-asset sanitization, deterministic replay, or comprehensive semantic signature verification.

## v0.18 — bounded atomic Encounter action execution

- Added opt-in `transaction:'atomic'` for Encounter actions, coordinating all selected target/handler/stage effects in one cross-Engine transaction. Existing sequential scheduling is the default and retains reactions and player decisions.
- Atomic actions reject direct decision, submit/submitTargets and cancel effects. Added a configurable `maxAtomicWork` guard and session policy compatibility check.
- Added multi-actor/multi-stage rollback, event failure, handler, malformed cursor, policy and work-bound regression tests.
- **Not** full durable atomicity across player input, reactions, arbitrary concurrent users or out-of-band public state mutation.

## v0.17 — transactional savepoint and declarative input hardening

- Aborted transactions now restore their public Engine revision after undo, including nested savepoints and failed event propagation.
- Duplicate explicitly supplied operation IDs no longer consume Engine or Encounter scheduling sequence numbers.
- Registered events and event handlers validate triggers, thresholds, policies, command lists and selectors at installation, rejecting malformed data before indexing it.
- Added independent randomized rollback comparisons, nested container-cache and queue sequence tests, and hostile event-definition tests. First verified CI suite: **208 tests passed**.
- New [Production Readiness](docs/PRODUCTION_READINESS.md) gate defines open blockers instead of treating a green test count as production certification.
- Open risks include whole-action atomicity, mutable public Maps, schema migrations and concurrency/security.

## v0.16 — source-safe condition reapplication

- Introduced per-definition duplicate-instance policies: `reject` (default), `refresh`, `extend`, and `replace`.
- Timed renewal changes only duration with rollback journaling; no duplicate contribution/handler registrations. Different instance IDs still stack independently.
- Replacement removes and reinstalls the existing instance within one Engine transaction; source changes are explicit and failed replacement rolls back.
- Added 9 focused lifecycle, suppression, rollback, save/restore and operation-effect tests. Verified CI: **195/195 tests**, documentation checks passed. One Node 22 benchmark run measured 12,000 duration renewals in ~20.23 ms without duplicating instances or changing the character revision.
- Strongest-of-distinct-definitions, advanced condition clocks and action-wide atomicity remain future work.

## v0.15 — generic hierarchy aggregation and placement policies

- Added `ContainerRuntime` over the existing Engine parent/children hierarchy, with additive numeric metrics, per-container child exclusion and cached incremental totals.
- Added data-defined insert, remove and state constraints evaluated against proposed totals before ordinary property moves or additions; an existing overload is reported rather than automatically ejecting contents.
- Added hierarchy guard hooks for ordinary `Engine.add`, `Engine.move` and leaf `Engine.remove`; randomized reference-oracle and rollback tests.
- Exported generic composition/editor modules and the container module from `src/index.ts`.
- The first v0.15 verified suite passed **186/186 tests**. The Node 22 CI microbenchmark measured ~7.94–11.63 ms for 1,000 moves in a 5,000-item shallow hierarchy (two CI runs), excluding character calculation and browser UI.
- This is an initial generic implementation, not full inventory authorization, arbitrary hierarchy reducers, or full public-map encapsulation.

## v0.14 — generic visual composition editor

- Added `CompositionEditor` with copy-on-write document edits, bounded undo/redo, safe reference-aware rename/move/remove and JSON import/export.
- Added the authoring workspace (`web/editor.html`) with inspector, live preview, HTML node positioning and separate interaction-testing mode.
- Added a 3,000-node/4,000-edit benchmark and editor regression tests; the corresponding CI run passed **171 tests**. Browser E2E and GPU benchmarking remain future validation.

## v0.13 — generic browser-native visual composition

- Added `CompositionRuntime` and `DOMComposition`: generic HTML/SVG nodes, property bindings, native Web Animations tracks, timelines and UI triggers.
- Visual effects are **configurations**, not hardcoded magic-circle/chain types. The v0.12 shape-specific runtime remains for compatibility.
- CI verification at this milestone passed **165 tests**.

## v0.12 — original visual prototype

- Introduced shape-specific `VisualRuntime` and SVG demo, interaction state snapshots, non-replayed unlock commands and focused animation tests.
- This path is **legacy** relative to v0.13+ generic composition. Historical CI verification passed **159 tests**.

## v0.11 — Encounter queue integration

- Attached actor event commands route to the shared Encounter queue; setup barriers, Speed preemption and resumable cursors remain.
- Introduced action-specific `queueWhen`, queue-wide eligibility filters, configurable waiting policies, causal ancestry and depth limits.
- Historical verified suite: **150 tests**.

## v0.10 — coordinated actor effect steps

- Added `Engine.coordinate()` to commit one cross-character effect list with rollback on participant failure and delayed notifications.
- This is **effect-step**, not complete multi-stage action, atomicity. Historical verified suite: **134 tests**.

## v0.9 — condition-owned effects

- Lightweight conditions gained temporary modifiers, property suppression and handler registrations, with source-aware cleanup and restore.
- Historical verified suite: **132 tests**.

## v0.8 — binary Potency merging

- Added separately owned contributions, incremental binary Potency aggregation, optional per-group caps and condition tick/expiration support.
- The merge registry supports **binary** strategy, not arbitrary aggregate policies.

---

## Earlier release records (v0.7 and before)

The following entries are preserved as historical evidence. Their “remaining work” and test counts **must not** be interpreted as current v0.14 claims.

##### v0.7 release — action-owned targeting and shared encounters

- One shared encounter scheduler routes a single action to several **independent character Engines**.
- Named slots (`victim`, `recipient`, or anything else) specify group eligibility, min/max targets, source exclusion, target sharing and validation policy.
- Character candidate groups and property response-handler groups remain completely distinct.
- Target-owned reactions (legacy Engine registrations) interrupt the encounter using Speed and resume exactly at the next handler.
- Expressions can reference source or selected target fields, as well as a selected character ID. Effects can submit additional multi-target operations.
- Save and restore encounter-only execution state without duplicating character sheets or definitions; small rule fingerprints and handler-plan integrity checks protect resume.
- A sample Life Siphon encounter, a web target picker, regression tests, and a 200-character/1,600-operation benchmark are included.
- Compatibility: the existing single-Engine scheduler, character layout, and tests remain intact.

**Not yet guaranteed:** distributed-atomic effects after independent actors start emitting commit-time events; simultaneous effects across multiple roles; cross-encounter authorization; complete browser end-to-end automation.

---

##### v0.6 release notes — resumable game saves, rule validation and independent UI editing

- Added versioned `exportSession`, `restoreSession`, `exportGame` and `Engine.fromGame`. Saves preserve queued/suspended/setup/waiting/failed operations, their cursors, player choices, Speed order and event firing counters separately from the character sheet layout.
- Rehydration validates operation IDs, sequence counters, event registrations and saved handler-group ordering before changing a fresh engine. Incompatible handler plans are **rejected** rather than guessed.
- Added static, declarative `validateExpr`, `validateEffects`, `validatePayload` and JSON field validation. Named operation definitions can opt into typed payload fields, enforced at the end of setup.
- Safe `submit` cleanup if sealing fails; `reviseOperation` adjusts queued priority with heap repair and rollback; cancellation now participates in the transaction journal.
- Added `Presentation.addElement`, `moveElement`, `removeElement`, `subscribeLayout`, with unchanged character state. Browser demo adds simple up/down editing controls, a game snapshot viewer, keyboard inventory selection and reduced-motion styling.
- Removed temporary operand arrays in the expression interpreter; benchmark changes are small and not yet statistically validated.
- Added the original, deterministic synthetic RPG stress scenario with 1,109 properties, 900 inventory items, 200 derived abilities and 400 operations, including mid-queue save/restore.
- Added GitHub Actions CI with a pinned TypeScript development compiler. **89 Node.js automated tests passing locally.** Browser script syntax and local HTTP responses verified; Chromium local navigation was blocked by the environment, so no browser E2E claim.

**Remaining:** complete ACID-style rollback across arbitrary structural edits, dynamic graph pruning, compiled expressions, full scheduling eligibility/filter policy, multi-actor session consistency, and a production visual character-sheet editor. Current release remains a tested reference implementation, not a fully production-ready engine.

---

##### v0.5 release notes — correctness, hierarchy imports, indexing and queue cleanup

**Release scope:** targeted changes to v0.4, preserving the existing JSON-compatible property/operation/presentation concepts and external API. No hardcoded equipment, inventory, damage or saving throw rules were introduced.

##### Changes

- Restorable property deletions and subtree rollbacks in the tested cases, including event handlers, target-owned operation handlers and modifier relationships.
- Undo for event-handler removals, handler removals and newly added character choices; tied-priority operation handlers restore their original registration order.
- Field-specific dirty index buckets for fast indexed selector queries on unrelated changing fields.
- Linear-time topological sorting of a property hierarchy supplied in any order; cyclic parent declarations are rejected before mutation.
- Immediate removal of cancelled and rolled-back queued operations, avoiding retained heap tombstones.
- Deep-copy initial property field schemas and formulas to protect runtime graph structure from accidental external mutation.
- Ten new regression tests, including a deterministic independently evaluated mathematical DAG; the total test count is **68**.
- Two new standalone, bounded benchmark commands, documented in `PERFORMANCE.md`.

##### Limitations

The calculation graph still propagates invalidations across reachable dependents even when red-green evaluation later avoids their recalculation. Expression compilation, full session snapshot/rehydration, schema migration, all-structure transaction fuzzing, cross-character transaction isolation, and browser e2e tests remain unimplemented. See `ROADMAP.md`.

---

##### Ajourney Character Engine v0.4 — release notes

**Status:** tested reference implementation, not production-certified.

#### New since v0.3

- Red-green math early cutoff: unchanged computed values stop downstream expression *evaluation*. Reverse graph traversal remains.
- Generalized indexed selectors: `where` searches metadata; `fields` searches ordinary scalar subvalues, including booleans such as `equipped` and nulls. Calculated scalar fields are indexed on demand.
- Dynamic ongoing modifiers can attach/detach when watched subvalues change.
- `self` expression references now create correct graph edges in formulas and modifier amounts.
- Nested transaction savepoints and undo journaling for field writes and many structural changes. Field effects triggered by failed operations and events roll back.
- Failed operations return an explicit error state, remain inspectable, and may be retried after correction.
- Resumable operation scheduler avoids unnecessary heap reinsertion between consecutive handlers. Queue sorting is configurable through `queueOrder`.
- Presentation subscriptions avoid rebuilding fixed-binding indexes after routine value changes. Layout updates only rebuild the relevant element bindings and propagate nested visibility.
- Browser demo includes a drag/drop inventory tab. It represents containers and equipped state as normal property subvalues; there is no engine-level equipment subsystem.

#### Verification in this environment

- `npm test`: **58 passed, 0 failed**.
- `npm run demo`: Fire Strike + player reaction + higher-Speed Counter Strike + Heat Resistance = attacker Health 27, defender Health 25. The original operation resumes at its next handler.
- `npm run benchmark`: 4,000 independent properties, 1,000 indexed queries, 1,000 isolated updates, 500 UI element subscriptions.
- `npm run benchmark:math`: 2,000-property chain; unchanged intermediate math result requires **4** expression calls in v0.4 versus **6,004** in v0.3 under the comparison method.
- `node --check web/app.mjs`: passed. Local demo server returned HTTP 200 for HTML and compiled JavaScript. Full headless browser test **not completed** because this environment blocked local browser navigation.

#### Limitations

- Full rollback is not guaranteed for every structural removal and registration edge case.
- Current invalidation traverses the reverse graph even when the change eventually stops at an unchanged intermediate result.
- Dynamic operation eligibility filters, complete operation/session serialization, expression compiler, typed payload schema validation, fuzz/property-based testing, responsive UI virtualization, and production-grade cross-actor coordination remain unfinished.
- Queue `payload` ordering assumes queued ordering fields are not mutated externally while waiting in the heap. Mutations during an operation are applied before it is requeued.
- Benchmarks are single-environment observations, not guarantees for production hardware.

See `README.md`, `DESIGN.md`, `PERFORMANCE.md` and `ROADMAP.md` for details.
