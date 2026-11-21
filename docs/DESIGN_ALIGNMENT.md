# Ajourney Character Engine — design alignment (v0.25)

This is the current implementation-to-design map. The design is based on our character-engine discussions and checked against the repository source and tests. **Do not treat a planned capability as implemented.** Ajourney's game rules are one consumer of a game-agnostic engine, not its hardcoded schema.

## Editor ergonomics and identity (v0.25)

New property and UI element IDs are generated rather than exposed as required creation inputs. A property is given a datatype and a primary value, with optional subvalues. Text suggestions use readable linked-property name aliases while Engine formulas use stable identifiers. Search-and-chip linking improves large character property lists; single-field edits commit on blur/change; owner-backed deletion requires deliberate confirmation and revision verification. The card palette now defaults to bronze and progress bars have a visible track.


## Architectural commitments

| Agreed principle | Current implementation | Status |
| --- | --- | --- |
| A character has one canonical game state, not a separate database/JSON per tab | One `Engine` and independent `Presentation` layouts | Implemented foundation |
| Dynamically create properties, fields, metadata, formulas and relationships | `Engine.add`, `addField`, `setFormula`, `move`, `remove`, library instances and choices | Implemented foundation |
| Store game rules as data, not executable scripts or hardcoded stats | JSON-safe expression AST, commands, effects, action definitions, selectors and payload schemas | Implemented foundation; incomplete hostile-input hardening |
| Incremental calculation with indexes and cached values | Forward/reverse field graph, dirty generations, red-green evaluation, metadata/subfield indexes | Partial: conservative reverse invalidation and no compiled expression kernel |
| Attributes and bonuses come from independently owned contributions | Modifiers, indexed targets, separate merge contributions and condition-owned effects | Partial: only binary Potency merge strategy in merge registry; other modifiers supported separately |
| Potency merging is binary and removes each unique source independently | `MergeRuntime`, source IDs, condition contributions and optional group cap | Implemented for binary strategy |
| Conditions are lightweight and own temporary effects | Condition instances, merge sources, modifiers, suppressions, target handlers, event-ticked expiry | Partial: same-instance reject/refresh/extend/replace supported; strongest and generalized duration/expiry missing |
| An action is a named temporary operation; targets own handlers | Engine operation definitions, target/group registration index, cursors, queued execution | Implemented foundation |
| Speed queue includes reactions, nested operations, setup and waiting decisions | Shared Encounter scheduler for attached actors, priority/eligibility policies, ancestry guard, snapshots | Partial: opt-in no-suspension atomic stages/targets; no durable cross-decision atomicity or multi-user authorization |
| Multi-actor actions share one Encounter queue | Encounter actor IDs, target roles/groups, coordinated effect-step commits | Implemented foundation |
| Game calculations and visuals must be independent | Presentation subscriptions, generic HTML/SVG composition, native browser Web Animations | Implemented foundation; browser E2E/GPU validation pending |
| Visuals are customizable rather than magic-circle/chain types | Generic `CompositionRuntime`, `DOMComposition`, `CompositionEditor`; legacy v0.12 visual demo retained | Implemented foundation; authoring remains basic |
| Containers own direct contents; items do not store full ancestor chains | Existing Engine `parent` index and `children` Set remain synchronized through APIs | Implemented structure; primary public mutation paths protected by snapshots in v0.21 |
| Recursive aggregate load must be cached and optional child contribution excluded | `ContainerRuntime` with generic numeric source fields, cached subtree sums, optional per-node child inclusion | Initial implementation |
| A cart or arbitrary container can reject a proposed move using conditions | Declarative `insert`/`remove`/`state` expressions, proposed aggregate context, guarded Engine add/move/remove | Initial implementation; state violations after a later weight change are reported |
| Performance and correctness take priority over ornamental functionality | Targeted dependency/index maintenance, bounded editor history, no engine work per animation frame, tests/benchmarks | Ongoing; do not claim maximum optimality |

## Party-owned initiative and game-time rounds (v0.20)

The generic [PartyRegistry](PARTIES.md) and [EncounterRounds](PARTIES.md) now support stable party membership, GM-configurable overview fields and mixed ordinary/party-owned initiative positions. Initiative values and ordering are configurable. Once participants complete all turns, an explicit transition advances one named condition event per participating character, transactionally. There are no wall-clock/offline effects. The remaining work is GM authorization, roster persistence coordination, account-level identity and end-to-end browser verification.

## Primary state encapsulation (v0.21)

The generic core's indexed state is now held in private runtime collections. Inspection of a property, registry entry, Library definition or queued operation produces detached data; ordinary edits use validated mutation APIs. This supports character-local ownership without duplicating Engine contexts or recalculating unrelated character properties. Authority and authorization remain the responsibility of a separate service layer.

## Character ownership and editable presentation (v0.22)

The local Character Studio adds stable per-account character IDs, an account-first library, and an editor that changes Engine properties/fields and Presentation elements separately, preserving one Engine per character. Sheet cards support tooltip text, expandable details, configurable values, ordering and a light/dark composer-derived theme. This is a local-only functional prototype, not a security-certified service; the complete rule editor and production multiplayer/account infrastructure remain open.

## Display-only UI links and on-demand features (v0.23)

UI elements do not form part of the mathematical formula dependency graph: they have a list of linked property IDs for display, allow only those properties' subvalue variables in text, and refresh only when an actual linked value changes. New properties require no default subvalue. A UI element starts with no arbitrary tooltip, text-template, HP-bar or detail fields; features are added explicitly in the inspector, with their own configuration. The Visual Composer palette and dark/light UI persist, and creation uses styled dialogs rather than browser-native prompts.

## Component composition, visibility, and focused display (v0.24)

An on-screen UI element can contain multiple independent presentation parts—not mathematical dependency-graph nodes. Each part has its own field references, style, and ordering. There is no mandatory singular text box, and the UI supports per-part optional conditions. Inline expansion and focused popup are mutually exclusive interaction policies; invisible textboxes create no blank box or clickable affordance. Styling and grid placement are independent at card, header and inner-part levels. An item-like sheet component can therefore represent a colored book title and icon, separated Quantity/Weight fields and a long Description area.

## Explicitly not yet complete

The design is broader than the present implementation. The remaining work is recorded here and prioritized in [Roadmap](../ROADMAP.md):

1. **State/transaction correctness:** v0.17 restores revisions and validates events; v0.21 protects principal Engine/Encounter/Library registries. Durable cross-decision atomicity, full state fuzzing, residual mutable runtime exposure, concurrency and permissions remain open.
2. **Computation:** branch-aware dynamic dependencies, compiler/VM evaluation only if benchmarked faster, highly blocked queue wake-up indexing.
3. **Generic aggregation:** custom merge strategies and hierarchy reducers beyond additive sum; incremental source changes under every possible calculated/conditional branch; configurable source ownership policies.
4. **Conditions:** same-instance refresh/extend/replace now implemented; strongest/across-definition reapplication, more expiration policies and consistent multiplayer state remain.
5. **Container policies:** async/multiuser authorization, concurrent moves, arbitrary reducer semantics, and stronger save-format/authorization guarantees. Cached sum and proposed rejection do not imply that all physical inventory rules are implemented.
6. **Visual editor and browser:** parameterized reusable components, real graphical timeline/shape editing, DOM-diff preview, browser E2E, GPU and accessibility profiling.
7. **Persistence:** v0.19 now preflights character/game/session input shape and resource bounds; deeper semantic verification, migrations and deterministic replay remain.

## Design invariants to preserve in future changes

- Every contribution, condition and operation must retain a stable source identity. Removing one source cannot delete another source's contribution.
- A target-owned response group is **not** an operation type. Operations do not own copied handler lists.
- The Encounter is the shared scheduler for its attached actors. An attached actor must not silently run a second queue.
- A property hierarchy and an effect ownership relation are independent. A nested item is not automatically owned by the container as a modifier source.
- A container move must check the **proposed** state and commit membership atomically. A later state violation need not retroactively delete an item.
- No hardcoded Ajourney Potency X, Origin, character class, weapon type, carry unit, magical visual category, or capacity rule in the generic kernel.
- No character formula evaluation triggered by every browser animation frame.
- Test a semantic reference oracle and benchmark a realistic workload before claiming an optimization.

## Source of truth

The current [API](API.md) documents available methods. [Requirements](REQUIREMENTS.md) differentiates implemented and partial support. [Performance](../PERFORMANCE.md) describes measurement boundaries, and [Release notes](../RELEASE_NOTES.md) preserve the historical milestones. The source and tests remain authoritative for exact runtime behavior. Consult [Production readiness](PRODUCTION_READINESS.md) before labeling this foundation ready for untrusted or multi-user deployments.
