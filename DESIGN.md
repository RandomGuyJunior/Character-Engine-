# Ajourney Engine — design decisions and requirement traceability

This document records the system from the design conversation rather than imposing a class-based or traditional character sheet model. Neither `damage` nor `saving_throw` nor RPG origin/stat terms are reserved engine concepts: they are *configuration data*.

## Architecture: five independent layers

1. **Property state:** character-specific data and definitions, typed fields, metadata, ID, optional name, optional parent, and independent owner/source relation.
2. **Calculation graph:** expressions, modifiers, reverse dependency index, cached results, dirty propagation, activation/suppression, cycle diagnostics.
3. **Command and event dispatch:** commands, watched changes, event policies, event-owned triggers and property-assigned ordered actions.
4. **Operation scheduling:** action-specific temporary operation instances, configured target triggers, target-owned ordered registrations, interruptible cursor and re-evaluated Speed queue.
5. **Presentation:** sheet-level UI element IDs, property bindings, indirect bindings, tabs and grid, text, conditions, expandable sections, themes, animations, subscriptions.

A player's character is not a set of independent tab documents; it is one state model that may be represented by multiple independent sheets.

## 1. Persistent properties

- A property has a **stable ID**. Names are editable and NOT identity keys.
- Main value conventionally uses a `value` field, but this is **not required**. Any typed field may be stored or derived.
- Numeric, string, boolean and JSON fields are supported.
- Internal hierarchy (`parent` and `children`) is separate from computational dependencies and from `owner`.
- Source definitions in `Library` are separate from property instances. The library has its own metadata indexes, not the character's indexes.
- `Library.prepare()` supports nested definitions; instance keys are rooted at unique IDs such as `ability-42/effect`.
- `ChoiceSpec` can filter options by library metadata; it supports fixed options, configurable selection count and parent-placement policy. A `choiceProperty`, when present, is suppressed after use.
- Fields and metadata are not fixed to Ajourney's six origins or stats. The application defines those values.

### Activation and suppression

An inactive property remains present and visible; its fields, metadata, children, and last computed field snapshots remain available through `inspect()`. Its **effective** `read()` returns `undefined`. Inactive properties contribute no modifiers and supply no active operation handlers or event-handling commands.

Independent suppression reasons coexist: for example, `anti_magic`, `choice_locked`, or `dependency_cycle`. Removing one reason does not override another. The engine's manual enabled flag is separate.

### Graphs and cycles

For each formula or modifier target, the engine indexes direct referenced fields and reverse dependents. Ordinary value mutation marks affected nodes dirty without rebuilding graph topology. Evaluation uses **explicit DFS frames** to avoid deeply nested JS recursion. The engine caches results and publishes changes only when the observable value actually differs.

The structural cycle checker ignores modifier dependencies whose source property is inactive, and can suppress an identifiable source property with reason `dependency_cycle`. Removing the problematic edge can reactivate it; the previous computed snapshot is kept for inspection. Ambiguous cycles produce an error and diagnostic instead of deactivating a random unrelated property.

**v0.4:** effective result generations now enable red-green *evaluation* cutoff: unchanged intermediate values prevent downstream expression execution. Reverse invalidation still traverses all reachable fields, so demand-driven graph pruning remains unfinished.

## 2. Indexed selectors and resolvers

- Character-side inverted indexes map both metadata and watched arbitrary scalar subvalues to `field → value → property IDs`. Field indexes initialize lazily on first query.
- Selection intersects matching ID sets; no character-wide scan for a multi-condition indexed query.
- Metadata-driven ongoing modifiers maintain target membership. Metadata changes update relevant selector subscriptions rather than rerunning all character formulas.
- Modifier sources and target properties are distinct. Disabling a source removes its *effective* contributions.
- Resolvers: `add`, `replace`, `max`, `min`. Explicit `order`, then stable ID, establishes precedence. An armor Defense 6 and base Defense 5 may use `max`, not +1.
- One-time selector commands (`selectAdd`, `selectSet`) modify the **current** matching properties. Ongoing modifiers track future members as they appear or change metadata.
- `activeOnly` defaults to true. An inactive property can still be included in an explicit inspection query.

## 3. Events and commands

`EventSpec` owns its **stable ID, list of triggers, firing policy and actions**. A property may additionally register an `EventHandlerSpec` assigned to the event, with deterministic order.

Implemented field trigger tests: changed, increased, decreased, becomes value, appears, disappears, crossing above/below numeric thresholds. An event may be fired manually. Policies include every match, every N matches, every N accumulated units of magnitude, and disarm/rearm based on a separate trigger.

Commands can set or add a field, activate/suppress a property, emit an event, instantiate a definition, create a named operation, or target a selector. Changes are published at transaction boundaries with relevant field paths and optional source operation ID.

Event handler registrations are indexed by event ID; field watches are indexed by path. A configurable firing budget protects against unbounded event feedback.

## 4. Named action operations and scheduling

An **action-specific operation** (e.g. `fire_strike`) is not a generic `damage` operation. It has:

- Unique runtime instance ID (`op_1`, `op_2`...), creation sequence, named **definition** (`fire_strike`).
- `source`, `target`, Speed, arbitrary typed payload containing the damage or saving throw parameters required by *that particular action*.
- A definition referencing one or more `OperationTarget` descriptors: `target/group`, `source/group`, fixed target/group, or a **direct property ID**.
- A cursor (`triggerIndex`, `handlerIndex`) and shared, immutable handler-list reference while executing a group.
- An explicit setup phase, ready state, executing state, waiting-for-choice state, suspended state, and completed/cancelled terminal states.

The operation contains no handler list. **The character targeted by a trigger owns the actual registration index**, `target → group → ordered handler IDs`. For targeted saving throws, direct handler ownership lookup uses `target → property ID → ordered handler IDs`.

### Speed queue semantics

A binary max heap holds **only runnable** operations. Its ordered keys are configurable (`queueOrder`), with default scheduling order: **higher Speed first, then earlier creation sequence**. Consecutive handlers execute without unnecessary queue reinsertion. The original operation is requeued with its cursor when scheduling actually needs reconsideration. If it created a faster operation, the new operation executes first. Equal- or lower-Speed operations do NOT interrupt an older higher-priority operation automatically.

The **setup barrier** prevents scheduling while any operation is still in setup, so incomplete payloads do not execute. A player decision suspends the current operation and returns a `waiting` status. The caller chooses a valid option; the decision's data-defined effects run, and the operation is requeued at its preserved position.

An operation's definition supplies its own final `apply` effects after its triggered groups have finished. Those effects may update a field, modify operation payload, submit another named operation, activate properties, cancel the current operation, or request input. This is all declarative JSON-compatible expression data, not executable user scripts.

### Fire Strike flow

```
Fire Strike #1 (Speed 5, Heat 10, Potency 1)
  -> on defender, trigger damage group
    handler 1: Counterattack -> asks player
      yes -> Counter Strike #2 (Speed 8) queued
      scheduler: Counter Strike #2 executes and applies 3 damage to attacker
    Fire Strike resumes at handler 2
    handler 2: Heat Resistance I
       if type == heat AND potency <= self.potency:
         payload.amount = floor(payload.amount / 2) -> 5
    handler 3: other ability (no repeat of handlers 1 or 2)
  -> Fire Strike applies 5 Health damage to defender
```

Saving throws and effects such as blinded are *different named operation definitions* with appropriate payloads; their target-side handlers can change difficulty, duration, Potency, or other fields. The engine hardcodes none of those game concepts.

## 5. UI model and rendering

Property structure and UI structure are separate. **A property does not store its coordinates, theme color, animation or tab**.

`SheetSpec` stores tabs and **UI elements** with their own stable IDs. A UI element can bind:

- a direct property field (e.g. `might.value`);
- a **dynamic reference through a property field** (e.g. `equipment.weapon → the equipped weapon property → damage`);
- several fields with named bindings for resource bars and templated text;
- a selector to display a live dynamic collection.

Other element capabilities: static text; `{name}` substitution from bound fields; named component type; optional icon; style variant; sparse overrides; animation preset; conditional visibility (`all`, `any`, `not`, field comparisons, active state, expanded state); expandable children; ordered tab placement; optional grid coordinates; declarative click commands.

The `Presentation` adapter indexes `dependency field → UI element IDs`. It receives only engine change batches and notifies only affected elements. On changing the equipped property ID, it updates the indirect binding's subscription rather than continuing to watch the old weapon. UI expansion and theme switches do not change engine revisions or formulas.

### Theme precedence

1. Theme token defaults, e.g. `--surface` dark/light.
2. Component-type defaults, e.g. `stat`, `resource`, `text`.
3. Named style/variant, e.g. `primary`.
4. Sparse per-UI-element overrides.

An element without a custom color inherits the shared theme. The same property may be shown as a bar in one tab and a number input in another. A static overview and a combat-only sheet can both bind to one canonical character state.

**There is a working minimal browser renderer** in `web/`. It demonstrates the contract, not a production UI framework or full sheet editor. Animation IDs are interpreted by the renderer; the engine itself never ticks animation frames.

## Persistence boundaries

`Engine.exportCharacter()` returns a JSON-compatible snapshot of properties, modifiers, events, event handlers, operation group handlers, and choices. `Engine.fromCharacter()` rebuilds runtime indexes and activation. **Ongoing/suspended operations do not belong to the ordinary character snapshot** and are currently not restored.

`Presentation.exportLayout()` saves tabs, UI elements, expansion state, and bindings independently. Themes and reusable operation definitions can be shared through separate files. This preserves a canonical character state regardless of how many tabs or sheet layouts exist.

## Correctness and performance boundaries

- Stable IDs are strings for now, indexed through `Map`/`Set`. Numeric handles or typed-array slots should be introduced **only after benchmark-driven evidence** favors them.
- Heap scheduling: O(log n) insert/pop (n = runnable operations); no sorting of full operation history at each handler.
- Indexed metadata intersection: proportional to the narrowest matching set and required comparisons.
- Field mutation: work proportional to reachable dependency nodes plus observed changed nodes, not all properties unless the dependency graph itself is broad.
- Theme toggle and expansion: zero character computation updates.
- Shared immutable registration arrays are replaced only when a target group membership changes, never copied into every operation.

See `PERFORMANCE.md` for concrete measurements and `ROADMAP.md` for intentionally unfinished work.

## v0.4 implementation notes (2026-11-18)

**Correctness:** `transaction` now has nested undo savepoints, and operation execution catches errors and returns an inspectable, retryable failed state. Value/activation/metadata/formula changes and many ordinary additions register inverse actions. This is not a fully ACID transaction implementation for every possible structural mutation, nor a persistent multi-character database.

**Red-green evaluation:** each field records a generation when its effective value changes, plus the generation of its last calculation. An invalidated descendant calculates only if forced dirty, never cached, or one of its direct dependencies changed after the last calculation. A 2,000-node test with an unchanged `floor` result reduced expression calls from 6,004 (v0.3) to 4 (v0.4); invalidation and commit bookkeeping still take time proportional to the affected graph.

**Field queries:** `Selector.fields` works alongside metadata `Selector.where`. Dynamic selector modifiers refresh membership after changes to watched fields, and presentation collections subscribe to those changes. Null is indexed; JSON objects/arrays are not inverted-index keys.

**Generic inventory UI:** separate `handContainer` and `backpackContainer` visual elements query `item.container`. Drag/drop in the demo commits ordinary field writes, including `equipped`. No new game-specific property type was added.

**Queue ordering:** new JSON-compatible `queueOrder` rules can sort by Speed, creation sequence, or a declared operation payload field. The default order is Speed descending and sequence ascending. Custom eligibility filters and queued-state mutation policy are not complete.

**Self-references:** `{self:'potency'}` and similar expression nodes now register graph edges to the owning property field for formulas and modifiers. This was previously a dependency-tracking gap.


## v0.5 engineering decisions

Index dirty fields by field name; do not scan unrelated field updates during narrow selectors. Batch imported parent/child properties using a linear topological hierarchy order, independent of the computational dependency graph. Roll back removed property registration state in reverse journal order: restore the property node before undoing removals of its owned modifiers/handlers. Keep immutable sorted target group arrays and restore original handler registration sequence. Remove cancelled operations from the heap on rare cancellation paths, without adding per-entry overhead to ordinary queue operations. These are implementation details: the character UI stays an independent presentation model, and equipment and inventory remain ordinary user-defined subvalues.


## v0.6: resumable session and validation boundary

**Persisted game bundle:** `exportGame()` includes character fields, modifiers, event handlers, operation handlers, reusable library definitions, named operation definitions, and `SessionSnapshot`. Presentation layout is deliberately excluded and remains separately exportable. `Engine.fromGame()` reconstructs registration indexes before restoring pending work.

**Session snapshot (version 1):** stores operation creation-sequence counter, active (not completed) operations, Speed-queue policy, event policy counters and complete waiting decision data. The queue is reconstructed from operations marked `ready` or `suspended`; `setup` operations preserve the setup barrier, while `failed` and `waiting` operations remain inspectable/decidable. The suspended operation stores its handler *cursor and a frozen copy of the target's current registration IDs*, not handler implementations. Restore refuses mismatched registrations to prevent incorrect resumption; it does not attempt to migrate them.

**Data validation:** Formula and modifier expression ASTs are checked for supported opcodes and arity when installed. Operation effect lists, decision branches and optional `OperationDefinition.payloadSchema` are checked before execution. The setup phase permits incomplete payloads and validates required typed fields when sealed. There is no `eval`, `Function`, arbitrary script execution or game-specific damage math in the engine.

**Queue revision:** `reviseOperation` repairs the ready heap when Speed or fields used by custom queue ordering change; callers must use it rather than directly altering a queued operation's public `payload` or `speed` properties. Setup operations can be filled before sealing. Common cancel/rollback cases now restore queue entries.

**Independent UI editing:** `Presentation.addElement/moveElement/removeElement` and `subscribeLayout` permit layout editing without changing character state. Layout coordinates, tabs, fixed text, dynamic references, conditional display and inventory containers continue to belong to the presentation layer.

**Scope limitation:** These changes do not implement dynamic dependency pruning, compile expression ASTs into opcodes, guarantee every combination of structural rollback, or provide a production browser designer. In-flight snapshot compatibility across changed handler/rule definitions is intentionally conservative: reject mismatches rather than guessing.


## v0.7: Multi-character encounter and action-owned target slots

- **Identity:** a character ID identifies one independently loaded `Engine`; a UI sheet ID identifies its presentation; an encounter ID identifies a group of actors and one operation queue. No character properties are copied into an encounter.
- **Candidate indexing:** each character-group `Set` stores actor IDs. `eligible(action, slot, source)` resolves the action's optional group restriction without scanning character properties. Groups such as `allies` or `enemies` are user data, not reserved categories.
- **Action-owned targeting:** `EncounterAction.targets` contains named roles, min/max cardinalities, optional group constraints and source exclusion. The same action may require one victim and one recipient (or a range of several targets in any slot). `allowSharedTargets` controls whether an actor may fill two slots.
- **Action operation:** a single `EncounterOperation` contains `targets: Record<slotId, characterId[]>`. It does not create separate operations for each selected target. Its cursor tracks stage, target within the stage, and handler within the actor-owned response plan.
- **Handler routing:** each target actor's *own Engine* stores response registrations (e.g. `@character` / `damage`); a stage's `group` is independent of the candidate `group` on a target slot.
- **Shared Speed queue:** nested cross-character reactions queue against the same encounter. Higher Speed preempts; a slower/equal child does not automatically preempt the parent. The original action resumes at the next handler, next target, or next stage.
- **Effects:** existing declarative expression AST is reused; `source: 'stats.hp'` reads the source actor's Engine, `target: 'stats.hp'` reads the current target actor's Engine, and `{selection:{slot:'recipient'}}` resolves a selected actor ID. `submitTargets` can spawn a multi-role child action.
- **Snapshots:** the encounter session stores only references and unfinished execution data; the individual character engines remain separately saved. Rule and handler-plan identity checks reject unsafe resume.
- **Limits:** the current encounter evaluator has one current target at a time, so stages resolve sequentially by explicit action configuration. Whole-action simultaneity, large-area geometry checks, full distributed ACID commits, actor permissions, and automated visual editor remain future work.


## v0.10 multi-actor commit semantics

Each Encounter stage's **single effect list** is coordinated across its current target and source character Engines. All actors process their event changes before any view subscriber is notified. A failure on any actor rolls back the other participants' journaled mutations for the step. This is not a general distributed transaction across multiple stages/targets or external services. The original operation cursor and queue remain independently managed by Encounter.


## v0.11 scheduling ownership and queue policies

Attaching a character Engine to Encounter binds character-originated operation commands to the shared Encounter queue. The source of a character event operation is the actor ID, and single-target command submission requires a single mandatory actor target slot; multi-role actions still submit through Encounter. A local Engine cannot run or start a private operation while attached. The shared heap can additionally filter operations through action-defined `queueWhen` expressions and queue-wide filter definitions; blocked operations are retained and reconsidered. The default waiting policy halts global resolution at input; `continue` optionally resolves unrelated work. A handler effect list remains the atomic scheduling boundary, and operation cursors survive priority changes.
