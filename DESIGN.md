# Ajourney Character Engine — design principles (v0.25)

This document describes **current architectural responsibilities**, not a chronological changelog. The [Requirements matrix](docs/REQUIREMENTS.md) distinguishes implemented, partial and unimplemented behavior. Historical design milestones live in [Release notes](RELEASE_NOTES.md).

## Primary values and display aliases (v0.25)

A property can have a typed primary value and arbitrary additional named subvalues. The first is stored in the existing Engine field `value`, while the view layer exposes `Mana` and `Mana.current` for a uniquely named linked property. Display names are not authoritative identifiers or Engine dependency paths: stored IDs remain stable, character ownership remains isolated, and duplicate names must be resolved via ID. UI-component rendering reacts only to real value changes.


## Core objective

Build a flexible, incremental, configurable RPG character engine. An ability named `fire_strike` is an operation definition; a `damage` group is merely an identifier chosen by the game. The kernel does not define RPG classes, Origins, damage types, Potency caps, equipment or inventory types.

## Separation of responsibilities

1. **Character state:** unique property IDs, typed stored or derived fields, metadata, optional parent/children hierarchy, and a separate effect/rule `owner` relation.
2. **Calculation graph:** formula dependencies, cached values, dirty propagation, indexes and modifiers. Expressions are declarative data—not executable scripts.
3. **Events and conditions:** watched changes, firing policies, bounded recursion, condition-owned registrations and lifetime management.
4. **Operation scheduling:** named temporary action instances, target-owned handler registrations, resumable cursor, priority rules, setup barrier and decision processing.
5. **Encounter:** actor IDs (different from property and UI IDs), target slots and groups, one queue for attached actors, source/target routing and per-effect-step coordinated commits.
6. **Presentation:** independent elements, tabs, bindings and themes, one or more views of a canonical character.
7. **Visual authoring and rendering:** configurable HTML/SVG node graph, indexed mappings, native animation tracks, timelines, interactions, editor revisions and browser adapters.

These are **logical responsibilities**, not necessarily separate runtime processes or storage systems.

## Properties, hierarchy and ownership

- Stable property ID is the identity. Name is for display.
- The main field need not be called `value`. Stored and formula fields can be `number`, `string`, `boolean`, or `json`.
- In the current Engine, an optional `parent` pointer and direct `children` Set represent the same property hierarchy. Neither stores a redundant full ancestor chain.
- `owner` is **not** the same as hierarchy parent: effects can be owned by an unrelated property or a temporary condition source.
- An inactive property remains inspectable. Independent suppression reasons coexist; effective reads exclude inactive properties and inactive sources contribute no effective modifiers/handlers.
- Reusable definitions and choices are managed through `Library` and the corresponding Engine APIs; definitions and instances must not be mutated through the library's exposed storage.

**Inventory policy is optional and generic.** The Engine maintains direct `children` and reverse `parent` membership. The opt-in `ContainerRuntime` derives cached recursive numeric sums and validates insert/remove/state constraints before changes. A cart's 300 kg limit or an excluded child contribution is configuration, never a reserved game type. Only additive numeric aggregation exists so far; the container cache is not the same as the effect-owner relation. See [Containers](docs/CONTAINERS.md).

## Protected state and controlled mutations (v0.21)

Engine-owned state and indexes are runtime-private. `require(id)` and inspection maps provide detached snapshots, not live writable objects. Use Engine/Encounter mutation methods for changes so transactional journals, incremental invalidation and observer notifications remain coherent. Shared Library definitions are immutable from a consumer's perspective. Runtime isolation does not itself establish user permissions, persistence consistency or hostile-code safety.

## Calculation and selection

- Formula references and modifier dependencies are tracked through forward and reverse indexes. Evaluation uses explicit stack frames and caches calculated results.
- An update invalidates affected reachable dependents, not every independent property. Red-green evaluation avoids recomputing unchanged downstream expressions, but invalidation still traverses conservatively.
- Character selectors index metadata and watched scalar fields; dynamic modifier membership can track relevant field/metadata changes.
- Modifiers support ordered `add`, `replace`, `min` and `max` resolution. These are separate from the configurable merge registry, which **currently supports binary Potency strategy only**.
- Potency binary aggregation preserves the distinct contributions of each source and condition. A group may opt into a maximum Potency, but the core engine has no hardcoded Potency X.

## Events and temporary conditions

Events have stable IDs, watched change triggers, firing policies, commands and optional property-owned handlers. v0.17 rejects malformed event triggers, policies, and declarative commands at registration. Recursion and operation-depth bounds mitigate runaway dispatch but are not formal proof against every event loop.

Conditions are lightweight instances, not synthetic property subtrees. A condition can own merge contributions, temporary modifiers, suppressions and response handlers; those registrations are installed/removed with the condition. Duration currently advances by explicit named event ticks. Same-instance reapplication now supports configured `reject`, `refresh`, `extend` and `replace` behavior, with source-safe renewal and transaction rollback. Independent instances still stack by unique IDs. Strongest-of-varying-definitions, more sophisticated precedence and advanced timing/expiry semantics remain unimplemented.

## Party membership and initiative positions

`PartyRegistry` stores stable member IDs, GM overview definitions and optional party-owned initiative policy, never copies of calculated character fields. `EncounterRounds` attaches multiple parties to the same Encounter and grants initiative positions either to their original character or to a party, which assigns one unused member to each position every round. Custom score sources, directions and tiebreak fields are data, not game-specific mechanics. The explicit end-of-round transition emits a configurable event for each participant and uses coordinated rollback. No wall-clock clocks are used.

## Operations and Encounter

- An operation is a **temporary instance of a named action**, with an ID, Speed, creation sequence, payload, setup/execution state and resumable cursor.
- Targeted characters own their indexed handler registrations; the operation does not copy executable handler implementations.
- Speed descending, then creation sequence ascending, is the default scheduler order. Eligibility filters, ordering configuration and waiting policy can be supplied as data.
- A newly submitted higher-priority operation can preempt at a **handler boundary**. A handler's complete declarative effect list remains an atomic scheduling step.
- Setup is a global queue barrier, preventing incomplete operations from executing. Player decisions preserve waiting operation state.
- Encounter owns the shared queue for attached actors. Character-generated operation commands route into that queue; attached Engines cannot run independent local operations.
- `Engine.coordinate()` defers notifications until all participating Engine commits succeed. Default Encounter actions use it per effect step; opt-in `transaction:'atomic'` actions coordinate **all stages and targets** together, subject to a work budget. Atomic actions reject direct submit, cancel, or decision effects: actions spanning player input/reactions remain sequential or require future compensation semantics.
- Actor groups (`enemies`) are selection sets; response groups (`damage`) are handler registrations. They must never be conflated.

See [Operations](docs/OPERATIONS.md) and [API](docs/API.md) for executable examples.

## UI and native browser composition

A property never stores sheet coordinates, animation frames or theme tokens. The `Presentation` model defines independent UI elements, bindings, tabs and themes. Multiple sheets can observe the same property state.

For new visual work, use **`CompositionRuntime` and `DOMComposition`**, not a hardcoded magic-circle, chains or connector effect type. The composition data model defines HTML/SVG nodes, property-to-view mappings, native Web Animations keyframes, timelines and interaction triggers. Browser animation playback must not run character formulas per frame.

`CompositionEditor` edits these documents with bounded undo/redo and copy-on-write history. The v0.12 shape-specific `VisualRuntime` remains present **only as a legacy compatibility path**.

Browser rendering, visual security, accessibility and low-end GPU performance are **not** comprehensively verified by passing Node tests.

## Character identity and application editing

The application, not the calculation kernel, owns stable character IDs and account ownership. Each active character has one Engine; its UI sheets use separate Presentation configurations. The v0.22 local Character Studio illustrates account selection, a character library and a combined property/sheet Edit Mode. Property changes go through validated Engine commands, visual edits through Presentation commands, and both use per-character revision checks.

The local credential and JSON service does **not** define the production trust boundary or persistence scaling strategy. Shared rules remain immutable definitions; no account data or game-specific account model belongs inside a character's calculation graph.

## UI elements are projections, not computation graph nodes

A UI element owns no calculated character state. It links to zero or more character properties and renders their subvalues. A property can have no fields. Only an actual value change to a linked property should refresh an affected UI card; computations and cached reads alone do not cause visual updates. UI features (text, bar, tooltip, expand, button) are attached separately and can be reordered, so unused fields do not clutter editing or character snapshots. This is independent of Engine formula dependencies, transactional mutations and Encounter operations.

## Composable UI hierarchy and independent conditional parts

Display components can be hierarchical even when character properties have separate calculation and ownership graphs. A card contains an optional header and an ordered list of presentation parts, each with its own text/icons/bars/buttons, location, style and optional visibility condition. Display text is always on the sheet, inline-expanded text appears below it, and focused rich text appears inside a dedicated modal. A conditional part can occupy any of these places, but when false it vanishes and does not create an empty expansion or focus action. A card's active details interaction is a single choice between expansion, focus or none. Game calculation remains purely Engine-owned.

## Persistence and performance boundaries

`Engine.exportCharacter()` represents character state without its local queued operations; `Engine.exportGame()` includes a game/session bundle. Encounter sessions are saved separately from actor Engines. Presentation layouts and visual interaction state have separate serialization contracts. Restore validates compatible handler plans/policies. v0.19 also performs bounded iterative snapshot validation before modifying state; no general cross-version migration or deterministic replay system exists.

Use `Map`/`Set` indexes and cached values until representative benchmarks justify alternative storage. Avoid arbitrary numeric slot/typed-array rewrites or reimplementing browser animation. Prefer precise invalidation, O(1) clean reads, affected-path update work, and explicit resource limits. See [Performance](PERFORMANCE.md).

**Source of truth:** the code and tests determine implemented behavior; this document explains the intended boundaries. Consult [Current roadmap](ROADMAP.md) before assuming an unfinished feature exists.
