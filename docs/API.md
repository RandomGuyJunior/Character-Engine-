# Developer API reference (v0.25)

This guide documents the **current repository source**, not the older v0.3 release ZIP. The character, hierarchy and Encounter APIs live in `src/engine.ts`, `src/containers.ts`, `src/encounter.ts`, `src/presentation.ts`, and `src/library.ts`. The generic composition/editor APIs live in `src/visual-composition.ts`, `src/visual-dom.ts`, and `src/visual-editor.ts`. Core game contracts are in [`src/types.ts`](../src/types.ts); visual contracts are defined in their respective visual modules. Generic composition, DOM and editor modules are also re-exported by `src/index.ts`; the legacy shape-specific `VisualRuntime` remains importable by its own module path.

> Status: engineering prototype. See [`ROADMAP.md`](../ROADMAP.md) for known limitations. Prefer documented methods over mutating public Maps: direct mutation can bypass indexes, transactions, and event propagation.

## Character identity, variable aliases and deletion (v0.25)

The browser generates opaque IDs for new character properties and UI elements. Their IDs remain stable and property-local within the character Engine; the character ID scopes ownership. Newly created properties have an optional `parent` and a typed primary field named `value` (Number defaults to 0, Text to empty text, Boolean to false, JSON to an empty object). Any optional subvalue can be added using `property.field.add`.

The **UI template language** resolves `{{Mana}}` to the `value` field of a uniquely named linked property and `{{Mana.current}}` to its named subvalue. Internally, Engine references still use stable `propertyId.field` paths. If linked properties have duplicate display names, only the unambiguous ID form resolves. UI-only variable resolution never adds Engine calculation dependencies.

`DELETE /api/characters/:id` requires a logged-in owner, a JSON body containing `{revision,confirm:true}`, and current revision match. Incorrect owner returns 404; stale revision 409; missing explicit confirmation 400. The local JSON record is deleted; there is no trash/recovery system. Client confirmation requires typing DELETE. See [Character Studio](CHARACTER_STUDIO.md).


## Install and run

Requirements: Node.js 20+.

```sh
npm install
npm test
npm run demo
npm run demo:encounter
npm run web
```

The package is private and is not an npm-published dependency. Import from source in your TypeScript project, or run `npm run build` and import the compiled files from `dist/`.

```ts
import {Engine,C,R,E} from './src/engine.js';
const e = new Engine();
e.add({id:'might',fields:{value:{type:'number',value:14}}});
e.add({id:'modifier',fields:{value:{type:'number',formula:
  E('floor', E('div',E('sub',R('might.value'),C(10)),C(2)))
}}});
console.log(e.read('modifier.value')); // 2
e.set('might.value',16);
console.log(e.read('modifier.value')); // 3
```

## 1. Engine: properties and calculation

| Method | Purpose |
| --- | --- |
| `new Engine(options?)` | Create a character engine. Options include bounded event/log limits, completed-op retention and queue ordering. |
| `add(spec)` / `addMany(specs)` | Create one or many properties (the latter supports loading a hierarchy). |
| `require(id)` | Get an existing property or throw. **Do not directly mutate** the returned record. |
| `read('id.field')` | Return the effective calculated value; inactive or missing data returns `undefined`. |
| `inspect('id.field')` | Inspect visibility, last value and suppression reasons, including inactive state. |
| `set('id.field', value, source?)` | Update a stored value and propagate dependent changes. |
| `addField(id, field, spec)` / `removeField(id, field)` | Change schema dynamically. |
| `setFormula('id.field', expr?)` | Replace or remove a formula. |
| `rename(id, name)` / `move(id, parent?)` | Rename or reparent. |
| `remove(id)` / `removeSubtree(id)` | Remove one leaf / an entire hierarchy. |
| `setMetadata(id, key, value)` | Update indexed metadata. |
| `select(selector)` | Indexed selection by metadata and optional fields. |
| `active(id)` / `activate(id, enabled, reason?)` | Check effective activation; toggle manually or add/remove a suppression reason. |
| `transaction(() => { ... })` | Batch writes with savepoint/rollback handling for supported mutations. |
| `subscribeChanges(callback)` | Observe committed changes. Returns an unsubscribe function. |

`FieldSpec` supports `number`, `string`, `boolean`, and `json`, plus a stored `value` or formula AST. Property names, metadata, hierarchy and fields are application-defined, not Ajourney-hardcoded. The current hierarchy keeps both `parent` and direct `children` references; neither implies inventory capacity rules. The `owner` relation is independent of `parent`. The optional `ContainerRuntime` adds cached numeric subtree sums and declarative insert/remove/state rules without modifying the definition of a Property. See [Containers](CONTAINERS.md).

Example of a selector:

```ts
e.add({id:'armor1',fields:{defense:{type:'number',value:5}},metadata:{category:'armor'}});
const armorIds = e.select({where:{category:'armor'}});
```

An inactive property remains inspectable but is absent from effective calculations. Never use `engine.properties.get(id).fields.x.value = ...` to update state; use `set`.

### Expression helpers

`C(value)` creates a constant, `R('id.field')` references a property field, `P('key')` accesses an operation payload field, `S('field')` references the current property field, and `E(op, ...args)` creates an operation expression. The AST is JSON-safe and is *not* JavaScript code.

Supported expression operations (from `src/types.ts`): `add`, `sub`, `mul`, `div`, `floor`, `ceil`, `min`, `max`, `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `and`, `or`, `not`, `if`, `coalesce`, `abs`, `neg`, `concat`. Full expression shapes also allow actor and target references.

## 2. Modifiers, events and choices

| Method | Purpose |
| --- | --- |
| `addModifier(mod)` / `removeModifier(id)` | Add/remove additive, replacement, minimum or maximum contributions. |
| `registerEvent(spec)` / `fireEvent(id, change?)` | Configure and fire events. |
| `registerEventHandler(spec)` / `unregisterEventHandler(id)` | Connect persistent property-owned event actions. |
| `command(action)` | Execute a declarative command. |
| `engine.library.add(def)` / `engine.library.select(selector)` / `engine.library.get(id)` / `engine.library.prepare(definition, instance, parent?)` | Reusable definition library, indexed selection, and preparation of a subtree as property specs. Normally use `engine.instantiate` rather than inserting prepared specs manually. |
| `instantiate(definition, instance, parent?)` | Materialize a library definition's tree. |
| `registerChoice(choice)` / `optionsForChoice(id)` / `choose(choiceId, definitions, instanceIds, sourceParent?, chosenParent?)` | Data-defined selectable definition pools and instance creation. |

**Indexed content tags:** A reusable `LibraryDefinition` can include optional
`name`, `icon`, `description` and `tags: string[]` alongside its property
tree. `library.idsByTags(['arcane','fire'])` intersects cached tag buckets and
returns matching definition IDs without traversing definition subtrees.
`library.searchByTags(tags, limit?)` returns detached compact previews
(`id`, `name`, `icon`, `description`, normalized `tags`). Updating tags
with `library.update(definition)` or removing content with
`library.remove(id)` incrementally maintains indexes; `library.add` continues
to reject duplicate IDs.

A `ChoiceSpec` may include `tags: ['arcane','fire']`, `count` (how many
entries the player chooses), and `offerCount` (how many eligible entries
are presented). For example, `count:1, offerCount:3` implements one of
three eligible abilities. `optionsForChoice` uses the indexed candidates; `choose`
validates the selected IDs and instantiates matching property definitions.
An explicit `options` list retains its authored ordering and is intersected
with the tag and metadata eligibility filters. The existing
`engine.exportGame()` and `Engine.fromGame()` preserve tags and choices.

The local account prototype now layers a **user-owned game library**
around this generic Engine catalog. Game libraries separate a cloned starting
character template from searchable reusable content and UI bundles, expose
one-of-N choices and declarative manual/condition/action triggers, and enforce
private/public/link-only library visibility and friend Look/Play access at the
server. See [Game Libraries and Character Sharing](COMMUNITY.md). It is a
localhost development prototype, not a production public hosting service.

`Selector` is `{where:{...metadata}, fields?:{...values}, activeOnly?:boolean}`. Modifiers target either a direct `property.field` or a selector plus a field. Event triggers support field change/direction/threshold and manual firing; policies include every, every-N, magnitude, and rearming. See `src/types.ts` for the exact discriminated unions and `test/` for behavior.

## 2a. Merging and temporary conditions

The merge runtime incrementally combines separately owned contributions from persistent
properties and temporary conditions. Binary Potency stacking uses 2^(P−1) weights and
preserves every original source. See [Merging and Conditions](MERGING.md).

| Engine method | Purpose |
| --- | --- |
| `registerMergeGroup(definition)` | Link a merge group to an existing stored numeric field initialized to 0. |
| `addMergeContribution(input)` / `removeMergeContribution(id)` | Add or remove one property-owned contribution. |
| `registerCondition(def)` | Register a reusable condition definition with merge contributions and optional event-based duration. |
| `applyCondition(input)` / `removeCondition(id)` | Create/remove one lightweight temporary instance and its contributions. |
| `setConditionActive(id, active)` | Temporarily suppress/restore an instance without losing its timer. |
| `advanceConditions(event)` | Tick only conditions indexed to the named event. |
| `engine.merging.value(groupId)` | Read cached effective rank. |

Declarative operation effects support `{kind:'applyCondition',definition,id,source?,actor?}`
and `{kind:'tickConditions',event,actor?}`. Both Engine and Encounter handle them.
Condition definitions now support optional temporary `effects`: `modifier`, `suppress`, and `handler`, installed and removed atomically by condition ID. See [Merging and Conditions](MERGING.md).

### Condition reapplication policy (v0.16)

A `ConditionDefinition` may declare `reapply?: 'reject'|'refresh'|'extend'|'replace'`, which applies **only when the same condition instance ID is applied again with the same definition**. Default `reject` preserves the existing duplicate-ID error.

- `refresh`: reset remaining ticks to the supplied `remaining` or definition duration. Same `source` is required. No contributions or handlers are re-registered.
- `extend`: add supplied or default ticks to remaining duration, requiring the same `source` and positive safe-integer result.
- `replace`: atomically uninstall the prior instance and install a new one with the same ID/definition, potentially from a different source; a failed replacement rolls back.
- To **stack independent copies**, apply the definition with different instance IDs, just as before. Reapplication does not hardcode a strongest-wins mechanic.

Only timed definitions support `refresh` or `extend`. Suppressed instances retain their activation state during renewal and continue to tick. `replace` creates a fresh active instance. No per-turn scanning has been added. See [Merging and Conditions](MERGING.md).

## 3. Named operations on one character engine

**Operations represent actions** (e.g. `fire_strike`)—**not** generic damage operations. The operation definition specifies target-owned groups, such as `damage`. Handlers are registered on the target's Engine; operations contain only identifiers, payload, cursor and scheduling state.

| Method | Purpose |
| --- | --- |
| `registerOperationDefinition(def)` | Define action triggers, final effects and optional payload schema. |
| `registerHandler(spec)` / `unregisterHandler(id)` | Maintain target-owned, ordered response registrations. |
| `handlerPlan(target, trigger)` | Read the handler plan for a target group or direct property. |
| `beginOperation(input)` | Start setup; not yet runnable. |
| `sealOperation(opId)` | Validate/finish setup and make eligible for queue ordering. |
| `submit(input)` | Convenience: begin + seal. |
| `reviseOperation(id,{speed?,payload?})` | Reprioritize or update a pending operation, including heap repair. |
| `run(maxSteps?)` | Execute until idle, setup barrier, waiting decision, error or step limit. |
| `decide(opId, choice)` | Resolve a waiting decision, then call `run` again. |
| `retryOperation(id)` / `cancelOperation(id)` | Retry a failed operation or cancel an unfinished one. |

```ts
e.add({id:'defender', fields:{hp:{type:'number',value:30}}});
e.registerOperationDefinition({
  id:'fire_strike',
  triggers:[{on:'target',group:'damage'}],
  apply:[{kind:'fieldAdd',path:P('hpPath'),value:E('neg',P('amount'))}]
});
e.submit({
  definition:'fire_strike',source:'attacker',target:'defender',speed:5,
  payload:{amount:10,hpPath:'defender.hp',type:'heat',potency:1}
});
e.run();
console.log(e.read('defender.hp')); // 20, if no response handler modifies damage
```

A handler uses `{id,owner,target,group,order,when?,effects}`. Its owner must be an existing property. Its target is the property whose group is activated (or `'@character'` for character-wide handlers). A reaction can submit another named operation, which enters the same Speed-ordered queue. When a faster child completes, the parent continues at its saved handler cursor. During setup, the scheduler cannot execute that incomplete operation.

**Important:** in the single-Engine example, the `source` string need not be a separate actor Engine, but multi-character scheduling should be done through `Encounter` below.

The complete interruption example is in [`examples/fire-strike.ts`](../examples/fire-strike.ts).

## 3a. Coordinated multi-character transactions (v0.10)

`Engine.coordinate([firstEngine, secondEngine], () => { ... })` is the transaction
coordinator for one logical step crossing actor engines. It defers both actors'
observer notifications until both event-propagation commits succeed; when a later
participant fails, the others roll back their logged mutations.

The `Encounter` executor invokes it automatically for each effect list, including
effects that target both the source and the current target.

```ts
Engine.coordinate([attacker, defender], () => {
  defender.set('stats.hp', 28);
  attacker.set('stats.hp', 29);
});
```

Call the coordinator only when the participating engines are idle and not already in
transactions. For `Encounter`, use `submit` and `run` normally; do not manually wrap
those calls. **Not guaranteed:** action-wide all-or-nothing resolution over multiple
stages, distributed sessions, parallel writers, or externally submitted operations.

## 3b. Attached character operation commands and queue scheduling (v0.11)

See [Named Actions and Shared Operation Scheduler](OPERATIONS.md) for the full execution semantics.

An actor added with `encounter.addCharacter(actorId, engine)` sends any character-event `{kind:'operation',input}` command to the Encounter queue. The input's `source` must match the actor ID and `target` identifies another actor; single-target commands require exactly one mandatory target slot.

Direct `Engine.submit()`, `Engine.beginOperation()` and `Engine.run()` are disallowed while attached, avoiding accidentally independent Speed queues. `Engine.attachOperationQueue(dispatcher)` is the low-level adapter used by Encounter, not normally called by user code. `Encounter.submitFromCharacter(actorId,input)` provides the explicit routing method.

**Queue scheduling policies:** `queueOrder` (priority), `EncounterAction.queueWhen` (per-action eligibility), `queueFilters` (queue-wide eligibility), and `waitingPolicy` (`halt` or `continue` while waiting for player input). `Encounter.registerQueueFilter(spec)`, `unregisterQueueFilter(id)`, and `listQueueFilters()` allow runtime editing of declarative queue filters outside scheduler execution. If no queued operation is currently eligible, `run()` returns `blocked`.

The session snapshot saves and validates these policies; altered rules are rejected on restore. Nested operations carry `parentId` and `depth`; `EncounterOptions.maxOperationDepth` (default 64) bounds reaction recursion independently of the scheduler step budget. Queued records are not transferred into character Engine snapshots.

### Opt-in whole-action atomic execution (v0.18)

An `EncounterAction` can specify `transaction:'atomic'` to resolve **every selected target and stage** inside one `Engine.coordinate()` transaction. The default, `transaction:'sequential'`, preserves handler-by-handler reaction preemption, decisions and individual commit boundaries.

```ts
encounter.registerAction({
  id:'area_effect',
  transaction:'atomic',
  targets:[{id:'affected',min:1,max:3}],
  stages:[{slot:'affected',effects:[
    {kind:'fieldAdd',path:C('stats.hp'),value:C(-2)}
  ]}]
});
```

Atomic actions prohibit `decision`, `submit`, `submitTargets` and `cancel` effects (including registered response handlers). A failure in a later stage or target rolls back earlier character changes and defers subscriber notifications. They do **not** span asynchronous input, Speed reactions or concurrent remote operations. `EncounterOptions.maxAtomicWork` defaults to 10,000 and bounds the work in one atomic action; session snapshots validate that policy.

## 4. Encounter: multi-character shared Speed scheduler

Each actor owns its own Engine. `Encounter` coordinates temporary operations across them without combining their character state.

| Method | Purpose |
| --- | --- |
| `new Encounter(id, options?)` | Create shared queue with configurable ordering, logs and pending bound. |
| `addCharacter(actorId, engine)` / `removeCharacter(actorId)` | Attach/detach actor engines. |
| `join(group, actorId)` / `leave(group, actorId)` / `members(group)` | Manage encounter-side target-selection groups. |
| `actor(id)` | Get an actor's Engine. |
| `registerAction(action)` | Register an action with target slots and ordered stages. |
| `eligible(actionId, slotId, sourceId)` | Determine legal target actor IDs. |
| `begin(input)` / `seal(opId)` / `submit(input)` | Prepare and enqueue a multi-actor action. |
| `run(maxSteps?)` / `decide(opId, choice)` / `retry(id)` | Execute, resume a decision or retry failure. |
| `revise(id,{speed?,payload?})` / `cancel(id)` | Reprioritize, modify or cancel. |
| `exportSession()` / `restoreSession(snapshot)` | Save and resume the encounter queue. |

```ts
import {Encounter} from './src/encounter.js';
const encounter = new Encounter('ruins');
encounter.addCharacter('mage',mageEngine);
encounter.addCharacter('goblin',goblinEngine);
encounter.join('enemies','goblin');
encounter.registerAction({
  id:'strike',targets:[{id:'victim',group:'enemies',min:1,max:1}],
  stages:[{slot:'victim',group:'damage',effects:[
    {kind:'fieldAdd',path:C('stats.hp'),value:E('neg',P('amount'))}
  ]}]
});
encounter.submit({definition:'strike',source:'mage',targets:{victim:['goblin']},
  speed:5,payload:{amount:10}});
encounter.run();
```

This example assumes `goblinEngine` already contains a `stats.hp` field. Character *selection* groups such as `enemies` are distinct from actor-owned *response* groups such as `damage`. For a complete example see [`examples/encounter-life-siphon.ts`](../examples/encounter-life-siphon.ts).

## 5. Presentation layer

The independent `Presentation` binds UI elements to engine properties; UI parentage is unrelated to property hierarchy.

| Method | Purpose |
| --- | --- |
| `new Presentation(engine, sheetSpec, theme)` | Construct a sheet view model. |
| `view(elementId)` | Get the current render-ready view. |
| `expanded(id)` / `setExpanded(id, enabled)` | Read/set expansion state. |
| `addElement(element, tabId, index?)` | Add a visual element. |
| `updateElement(element)` / `moveElement(id, tabId, index)` / `removeElement(id)` | Edit sheet layout independently. |
| `dispatch(id, action)` | Invoke an element action. |
| `takeDirty()` | Retrieve dirty view IDs for selective redraws. |
| `setTheme(theme)` | Change theme without recomputing character formulas. |
| `exportLayout()` | Serialize the sheet layout. |
| `dispose()` | Release subscriptions and resources. |

See [`src/presentation.ts`](../src/presentation.ts) for the subscription callbacks, element unions and theme contracts. Run `npm run web` to interact with the demo sheet.

## 6. Saving, restoring and lifecycle

| Method | Data |
| --- | --- |
| `engine.exportCharacter()` / `Engine.fromCharacter(snapshot)` | Character state/rules without the live queue. |
| `engine.exportSession()` / `engine.restoreSession(snapshot)` | Queue/session state; restore after matching definitions and handlers. |
| `engine.exportGame()` / `Engine.fromGame(snapshot)` | Combined character and current game state. |
| `presentation.exportLayout()` | Independent visual layout. |
| `encounter.exportSession()` / `encounter.restoreSession(snapshot)` | Multi-actor queue state; attach the actors and matching rules first. |

```ts
const saved = JSON.stringify(e.exportGame());
const restored = Engine.fromGame(JSON.parse(saved));
const status = restored.run();
if(status.status==='waiting' && status.operation) {
  // Present status.operation.waiting to the player, then:
  // restored.decide(status.operation.id, playerChoice);
  // restored.run();
}
```

A suspended operation must resume against compatible handler registrations. The restore API checks plan compatibility; it is not a general save-file migration facility. Only load saves from trusted sources until untrusted-input validation is hardened.

## 7. Common errors and safe usage

- **Inactive property evaluates as missing:** use `inspect` for display; effective `read` intentionally excludes suppressed properties.
- **Operation never runs:** ensure its definition exists, setup is sealed and a matching target/group registration exists (if responses are expected).
- **Reaction waits:** inspect `run().status`; call `decide(opId, choice)` then `run()`.
- **Wrong queue ordering:** default is Speed descending, creation sequence ascending. Use declarative `queueOrder` when constructing Engine/Encounter.
- **Changes invisible:** use API mutation methods; direct changes to exposed Maps bypass indexes/notifications.
- **Saving fails during execution:** export only between scheduler runs, not inside an executing handler.
- **Multi-actor action does not share Speed queue:** use `Encounter`, not independent `Engine.run()` calls.
- **Unexpected rollback limits:** review [`ROADMAP.md`](../ROADMAP.md) for transaction/structural limitations.

## 8. Hierarchy aggregates and generic container constraints (v0.15)

`new ContainerRuntime(engine, {version:1,aggregates,constraints})` attaches an optional cached aggregation and admission policy over the Engine's **existing** property hierarchy. It does not create a second item-to-container database.

- `HierarchyAggregate`: `{id,sourceField,includeChildren?:boolean|{field,default?}}` sums a named numeric subfield and optionally its descendants.
- `ContainerConstraint`: `{id,container,phase:'insert'|'remove'|'state',allowWhen:Expr,message?}`. Expression references may include `proposed.<metric>`, `current.<metric>`, `incoming.<metric>`, `container.<field>`, `item.<field>` and `item.metadata.<key>`.
- Methods: `total(propertyId,aggregateId)`, `canMove(id,parent?)`, `move(id,parent?)`, `canRemove(id)`, `violations(containerId)`, `rebuild()`, `exportConfiguration()`, `dispose()`.
- Ordinary `Engine.add`, `Engine.move` and leaf `Engine.remove` are checked while the runtime is attached through `Engine.registerHierarchyGuard()`. A failed placement does not mutate membership.
- If an existing item's field changes and violates a state limit, the runtime reports the violation; it does not retroactively eject items or execute a game-specific breaking effect.

The current implementation supports **numeric sum aggregation** only, and saves the policy configuration separately from Engine game snapshots. Public Map mutation, concurrent authorization, and custom hierarchical reducers are not production-complete. See [Containers and admission constraints](CONTAINERS.md).

## 9. Legacy visual runtime: shape-specific effects (v0.12 compatibility)

The **legacy** rendering-independent `VisualRuntime` reads subscribed `Presentation` views, not character rules during animation frames. It supports `connector`, `chains`, `circle` and `unlock` effect definitions. For new authoring, use the generic [composition model](COMPOSITION.md) and [editor](EDITOR.md) below; shapes are not hardcoded concepts in that architecture.

Key API: `new VisualRuntime(presentation, sheet)`, `sync(now)`, `view(id,now)`, `animated(now)`, `takeDirty()`, `press(id,now)`, `reset(id,now)`, `snapshot()`, `restore(snapshot,now)`, and `dispose()`. Visual snapshots are separate from character and sheet-layout snapshots. A visual reset cannot replay an already-committed unlock command. See [Visual Runtime and Core Demo](VISUAL.md).


## 10. Configurable visual compositions (introduced v0.13)

`new CompositionRuntime(presentation, spec, host)` provides renderer-independent JSON-defined visual nodes, Presentation bindings, keyframe tracks, reusable timelines and UI triggers. Methods: `dispatch(node,event,key?)`, `snapshot()`, `restore(snapshot)`, `dispose()`. The host implements `patch`, `play` and `control`. `new DOMComposition(presentation, rootElement, spec)` supplies a browser adapter using native DOM, SVG and Web Animations API; it exposes `runtime`, `play`, `control` and `dispose`. No character Engine reads occur during native animation frames. See [Configurable Visual Compositions](COMPOSITION.md).


## 11. Generic visual composition editor (v0.14)

`CompositionEditor` from `src/visual-editor.ts` edits a `CompositionSpec` without touching the character engine or running animations. Core methods: `items(collection)`, `count(collection)`, `get(collection,id)`, `insert(collection,item,index?)`, `update(collection,id,patch)`, `replaceItem(collection,id,item)`, `move(nodeId,parentId?,index?)`, `rename(collection,oldId,newId)`, `remove(collection,id,cascade?)`, `replace(spec)`, `undo()`, `redo()`, `subscribe(listener)`, `exportJSON()` and `snapshot`. History is bounded and snapshots are cloned on retrieval; referential renames update dependent records. Full documentation: [Editor](EDITOR.md).

## v0.17 foundation hardening: transaction revisions and event validation

- When a nested or outer `Engine.transaction()` aborts, the public `engine.revision` is restored to the savepoint's prior value after undo callbacks finish. No partial observer notifications are published for failed transactions.
- Duplicate explicit IDs rejected by `Engine.beginOperation()` or `Encounter.begin()` no longer consume scheduling sequence numbers.
- `registerEvent()` and `registerEventHandler()` validate triggers, thresholds, firing policies, command lists, selector comparisons and operation-command payloads *before* registration. This is one-time validation; event firing does not repeat it.
- `validateEventSpec()`, `validateEventHandlerSpec()`, `validateCommands()`, and `validateSelector()` are available from `src/validate.ts`.
- Important remaining boundaries: public mutable Maps, durable cross-decision action atomicity, hostile snapshot migrations and concurrent user authorization are not production-certified. See [Production readiness](PRODUCTION_READINESS.md).

### Snapshot input hardening (v0.19)

`Engine.fromCharacter`, `Engine.fromGame`, `Engine.restoreSession` and `Encounter.restoreSession` now preflight incoming data with `validateSnapshotInput()`: iterative node/depth limits, safe object prototypes and keys, finite numbers, bounded strings, and rejection of cyclic/repeated object graphs. Exported direct snapshots may contain `undefined` optional fields; these remain supported.

This is a defensive **shape and resource-boundary validation**, not a signature, cryptographic integrity check, schema migration, hostile SVG sanitizer or proof of deterministic replay. Use trusted ownership and application-level authorization when loading remote saves.

## Party registry and initiative rounds (v0.20)

`PartyRegistry` maintains persistent party IDs, names, member IDs, initiative ownership mode (`party` or `individual`), and GM overview fields. Its `overview(id,resolve)` projects only configured fields from the relevant character Engines and returns live computed values. `export()` and `PartyRegistry.restore()` save membership/configuration separately.

`EncounterRounds` wraps an `Encounter`: `attachParty(party,resolve)`, `attachCharacter(actor,engine)`, `start(rule,scores?)`, `turns()`, `currentTurn()`, `assign(actor)`, `completeTurn()`, `nextRound()`, `snapshot()` and `restore(snapshot)`.

Initiative score sources support supplied roll totals or a numeric character field; order is highest/lowest and tie-break fields are configurable. Party-owned initiative slots are reassigned among unused party members each round; individual slots remain fixed. `nextRound()` is the **only automatic round boundary** and invokes the named condition event once for each attached participant via `Engine.coordinate()`. Encounter action Speed ordering remains independent of turn initiative. There are **no real-world-time or offline timers**. See [Party and round guide](PARTIES.md).

## Safe inspection and mutation boundary (v0.21)

Engine `read(key)` and `eval(expr)` clone object-valued results (numbers, strings and booleans are returned directly); change subscription payloads are isolated per listener, so callbacks cannot alter character caches or one another's event data.

Engine inspection collections (`properties`, `indexes`, `fieldIndexes`, `modifiers`, `events`, `eventHandlers`, `handlers`, `operations`, `definitions`, `choices`, `groups`, `diagnostics`, `log`) now return detached copies; `Engine.require(id)` clones the requested property. `hasProperty(id)`, `rootPropertyIds()`, `parentOf(id)`, `childrenOf(id)`, `fieldSpec(id,field)` and `metadataValue(id,key)` give narrow safe hierarchy access without cloning full records; `ContainerRuntime` uses these for its hot path. Edits to these copies **do not change authoritative state**. They are not live write-through references.

Use public, validated Engine mutation methods. For queued operation setup/payload changes use `reviseOperation(id,{payload,speed})`, not `engine.operations.get(id).payload...`. `Engine.getPropertyName(id)` and `Engine.getHandler(id)` provide targeted O(1) lookups plus a single-record copy where needed; `propertyCount` avoids materializing the property map.

Encounter's `characters`, `groups`, `actions`, `operations` and `log` are detached inspection views. `Encounter.replaceAction(input)` validates a replacement and refuses updates while the scheduler runs or unfinished operations depend on that action; `hasCharacter(id)`, `participantCount`, and `hasUnfinishedOperations()` avoid cloning large inspection maps in routine membership checks.

`Library.get(id)`, `Library.definitions` and `Library.exportDefinitions()` are detached snapshots. Definition instantiation uses the private catalog directly. These runtime stores use JavaScript `#private` fields rather than TypeScript-only access restrictions.

**Compatibility note:** direct mutation of inspection maps or `require()` output, formerly possible but unsafe, is deliberately no longer supported. The changes protect invariant consistency, not network security: Engine references still expose intentionally supported mutation methods and must remain behind application-level authorization.

## Local account-first Character Studio and editable tabs (v0.22)

`npm run web` serves `/` as the Character Studio. The development API is implemented in `web/account-api.mjs`; details and limitations are in [Character Studio](CHARACTER_STUDIO.md). Authentication uses locally stored password hashes and opaque HttpOnly session cookies (not browser localStorage). `GET /api/session` identifies the signed-in user; `GET/POST /api/characters` provides owned character listings/creation; `GET/PATCH /api/characters/:id` requires owner access and optimistic `revision` on modifications.

The server accepts bounded declarative mutation commands, including `property.add`, `property.rename`, `property.move`, `property.remove`, `property.field.add`, `property.field.remove`, `property.value.set`, `property.formula.set`, `property.metadata.set`, `element.add`, `element.update`, `element.remove`, `element.move`, `tab.add`, `tab.rename` and `tab.remove`. Changes are revalidated by Engine/Presentation APIs before a new revision is saved.

The Presentation runtime now implements `addTab({id,title,elements:[]})`, `renameTab(id,title)` and `removeTab(id)` (only empty tabs; at least one remains) alongside existing element authoring. The browser editor can author arbitrary field names/subvalues, typed JSON values and formula ASTs; element properties include optional tooltips and expanded details. Untrusted raw HTML/CSS/SVG and arbitrary code are not accepted by this editor.

**Do not deploy the local login/data service publicly.** Missing: hardened production identity integration, a transactional database, backup/recovery, distributed sessions/concurrency, browser E2E and accessibility certification. The local workflow is a functionality preview.

## Linked UI projections and modular display features (v0.23)

The account Character Studio stores a `props.linkedProperties:string[]` list on new presentation elements. A UI element can link zero, one or many *property IDs*; this is a display-only reference mechanism, not a formula dependency. The optional `props.features` list determines which controls are shown and in which order: `text`, `bar`, `tooltip`, `expand`, `button`.

`web/sheet-features.mjs` provides `linkedProperties`, `elementFeatures`, `fieldSuggestions`, `interpolate`, `valueForLinkedPath`, `addFeature`, `removeFeature` and `isChangedValue`. It resolves `{{propertyId.fieldId}}` **only if the property ID is linked**; otherwise it displays an unavailable marker. Progress bars require two explicitly chosen linked numeric fields. Tooltips, expanded information, text and buttons are configured independently and are absent until added.

The browser builds a reverse index of linked property IDs for visible cards. On Engine notifications it filters for `kind==='value'` and a different `old` and `value`; it then refreshes only the affected cards. `Presentation.engineChanged` likewise skips unchanged value notifications. **No UI element enters the Engine's computational dependency graph.** Adding/removing a UI element and changing the layout does not alter a character's formulas or property ownership.

Properties created in the v0.23 editor have `fields:{}`; subvalues are added through `Engine.addField`. The creation, rename and confirmation dialogs collect related inputs together without relying on `prompt()` or `confirm()` for the new workflow. Existing legacy `ElementSpec.bind` and `bindings` remain supported.

## Composable sheet component schema (v0.24)

Newly created Character Studio elements use `props.parts` rather than the v0.23 flat `features` array. Parts form an **ordered array** of independently configurable structures: `id`, `kind` (`text|bar|icon|button`), `slot` (`display|expanded|focus`), `title`, `text`, `column`, `span`, `foreground`, `background`, `border`, `borderColor`, and optional text formatting. They may repeat; no part requires any other part. A text part with `condition:{path,op,value?}` is the conditional/hidden variant. All condition paths must reference subvalues on properties in `props.linkedProperties`.

For example, a book card has `text` title and icon in its **independent header**, two `display` parts for Quantity and Weight, and an `expanded` or `focus` rich-text part for its detailed Description. `props.appearance` sets card background/border and header background/foreground independently. `props.detailMode` is `none|expand|focus` (one mode only). `effectiveDetailMode` checks runtime visibility so a conditionally absent expanded/focused part offers no empty affordance. No UI part is an Engine formula node.

The `TabSpec.columns?:1|2|3` setting is edited using the validated `Presentation.setTabColumns(id,columns)` API and saved through `tab.columns.set`. A UI element's `grid.span` and `grid.column` determine its span and start; e.g. `span:2,column:1` is left+middle, while `span:2,column:2` is middle+right. Parts have their own independent three-column placement inside a card.

The browser module `web/composable-parts.mjs` implements bounded validation, visibility rules, migration and presentation-only logic; `web/composable-renderer.mjs` safely renders headers, the card and an optional focused dialog using DOM creation and limited emphasis/bullet text formatting (never unsanitized `innerHTML`). The account API validates incoming composable element payloads before saving. Old `props.features` elements are not automatically rewritten; owners can explicitly migrate via `upgradeLegacyElement`.

See [Character Studio](CHARACTER_STUDIO.md) for the workflow and [Production Readiness](PRODUCTION_READINESS.md) for remaining release gates.

## Documentation maintenance

When a public API or behavior changes, update this reference, a runnable example, and a regression test **in the same commit**. Also update the README and [`docs/CONTRIBUTING.md`](CONTRIBUTING.md) as needed. The repository's documentation check verifies relative links, basic Markdown formatting, and selected public method signatures. It does not prove prose semantics, browser behavior or API completeness; source inspection and tests remain authoritative.


