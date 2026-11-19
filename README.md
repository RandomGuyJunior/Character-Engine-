# Ajourney Character Engine — v0.14

An executable, framework-independent TypeScript foundation for a configurable, incremental RPG character engine and an **independent presentation layer**. It implements the architecture developed through the Ajourney character-engine design conversation.

**Status:** functional architecture prototype / engineering baseline. It is NOT yet a production-complete, formally verified, maximally optimized engine. See `ROADMAP.md` for important gaps and risks.


## Documentation

**Creator-facing visual editor:** [Visual Composition Editor](docs/EDITOR.md) — a generic document explorer, structured inspector, reference-safe editing, bounded undo/redo, live browser preview, and JSON import/export.


**Recommended visual architecture:** [Configurable Visual Compositions](docs/COMPOSITION.md) — generic HTML/SVG nodes, value bindings, native animation keyframes, timelines, interaction triggers, and browser performance constraints.


**Interactive presentation effects:** [Visual Runtime and Core Demo](docs/VISUAL.md) — animated engravings, condition-controlled chains, progressive magic circles, multi-press unlock sequences, reduced motion, and separate visual state persistence.


**Operation queue and scheduling:** [Named Actions and Shared Operation Scheduler](docs/OPERATIONS.md) — Speed ordering, counterattack preemption, setup barriers, event-generated operations, configurable eligibility filters, player decisions and save/resume.

**Design coverage and outstanding work:** [Requirements and acceptance matrix](docs/REQUIREMENTS.md) — per-subsystem implementation status, evidence, and tests still required.

**New:** [Merging and Conditions](docs/MERGING.md) — source-preserving binary Potency stacking, temporary condition instances, expiration, and operation effects.

**Start here:** [Developer API reference](docs/API.md) — setup, method-by-method API catalog, typed properties, formulas, selectors, modifiers, events, definitions, choices, named operations, interrupts, multi-character Encounters, UI bindings, saving and troubleshooting.

**For contributors:** [Documentation maintenance checklist](docs/CONTRIBUTING.md) — update examples, tests, and docs in the same change. A CI docs check catches broken relative links and missing core method signatures.

The API reference tracks the **current v0.14 GitHub codebase**. The older standalone v0.3 ZIP is not the source of truth for this repository.

## NEW in v0.14: configurable visual composer

The new `CompositionEditor` provides copy-on-write edits to generic visual composition documents. Its browser workspace at [`web/editor.html`](web/editor.html) lets creators author HTML/SVG nodes, bindings, native animations, timelines and triggers without changing the game engine.

- Safe reference updates on renaming and conservative removal with explicit cascade.
- Immutable returned snapshots, bounded undo/redo, and document revision notifications.
- Native `DOMComposition` preview isolated from the character-rules engine.
- Item inspector, layer explorer, JSON import/export, and responsive layout.
- Tests cover 5,000 edits, history and structural integrity. Browser E2E and GPU profiling remain outstanding.

See [Editor design](docs/EDITOR.md).

## NEW in v0.13: fully configurable visual compositions

The `src/visual-composition.ts` runtime defines **nodes, bindings, animation tracks, timelines and interaction triggers** without special-case magic-circle, chain, or skill-tree types. `src/visual-dom.ts` renders to native HTML/SVG and delegates playback to the Web Animations API.

- No character calculations during animation frames and no custom animation loop.
- Indexed Presentation subscriptions patch only changed DOM bindings.
- Data-defined multi-press interactions, transactional game commands, reusable keyframes and offset timelines.
- Declarative SVG paths, classes and styles, validated references, snapshotable interaction counters and reduced-motion playback.
- [Configurable browser example](web/composition.html) and [design/API guide](docs/COMPOSITION.md).
- The v0.12 `VisualRuntime` remains available as a compatibility layer; new creators should use CompositionRuntime.

Next steps include configurable visual editing, custom components, more interactions, and browser performance profiling.

## NEW in v0.12: performance-first interactive Core presentation

- Retains the existing renderer-independent `VisualRuntime` and adds a real [interactive browser Core demo](web/visual.html) using an SVG ornament overlay.
- Progress-bound engraving paths fill with orange light; chains and magic circles react to character state; a press-to-break seal commits game commands transactionally.
- Visual frame scheduling tracks only animated/ambient effects and does not re-read character fields during animation.
- Unlock interaction state has a separate validated snapshot, and completed commands cannot be replayed by a visual reset.
- Browser geometry is sampled at layout/resize time, not on animation frames. Reduced-motion preferences are honored.
- Added semantic and performance-oriented tests; details and limits are in [VISUAL.md](docs/VISUAL.md).

**Outstanding:** general timeline choreography, richer particles, browser E2E and actual GPU/device profiling. The demo is a prototype renderer, not the final editor.

## NEW in v0.11: shared operation dispatch and modular scheduling

- Character-originated `Command.operation` events now submit through their attached **Encounter's one shared operation queue**.
- Attached characters cannot quietly initiate a separate local operation runner. Removing the character safely unbinds the dispatcher.
- Both action-specific `queueWhen` expressions and **queue-wide, data-defined eligibility filters** control when an operation may run. Blocked work remains queued.
- The scheduler reconsiders newly eligible higher-Speed operations at a safe handler boundary, preserving the parent operation cursor.
- Optional `waitingPolicy:'continue'` allows unrelated operations to resolve while a particular reaction awaits player input. `'halt'` is the default.
- Queue filter definitions and waiting policy are recorded in session snapshots, with mismatch detection on restoration.
- New integration tests cover queue routing, rollback, setup barriers, filtering, priority reevaluation and pause/resume.
- Nested operations now retain causal parent IDs and depth, with a configurable recursion bound and save/restore validation.

See [Operations guide](docs/OPERATIONS.md). This is not yet fully production-hard: action-level transaction atomicity, arbitrary concurrent players, and priority-aware suspension inside individual handler effect lists remain future work.

## NEW in v0.10: coordinated Encounter effect commits

`Engine.coordinate(participants, action)` coordinates one logical transaction across
multiple character engines. A single Encounter effect step now applies to all relevant
characters, completes their event propagation, then publishes changes **only if every
participant succeeds**. If a late actor fails, earlier actors roll back too.

- Added regression tests for commit-time event failures on the second actor, ensuring
  Health values and notifications roll back on both actors.
- Confirmed **134 automated tests passed** in GitHub Actions.
- **Scope:** the guarantee is for one multi-character effect step, not necessarily an
  entire action consisting of multiple stages/targets. Full session-level atomicity,
  scheduler-wide operation rollback, and concurrency isolation remain future work.

Read [the API reference](docs/API.md) and [the current roadmap](ROADMAP.md).

## NEW in v0.9: condition-owned effects and stronger lifecycle integrity

- Lightweight condition instances now own temporary **modifiers, property suppressions, and target-owned operation handlers**, in addition to merged contributions. No full property is allocated for each instance.
- Conditions can be deactivated, reactivated or expired: registrations are installed/removed by unique condition-source IDs and cleanup is performed within an engine transaction.
- Save/load restores condition-owned registrations once from the shared condition definitions, without duplicating them in the permanent modifier/handler lists.
- Merge output fields reject direct writes, formula replacement and modifier targeting; removal of a property referenced by active conditions cleans up affected conditions.
- Added deterministic condition lifecycle and randomized contribution tests (see `test/condition-effects.test.ts`).

Read [Merging and Conditions](docs/MERGING.md) and [API Reference](docs/API.md).
**Not yet complete:** multi-actor distributed-atomic commits, all condition reapplication/stacking policies, arbitrary duration policies, and the new interactive visual-effects UI. Treat this as a verified engineering milestone only after CI passes.

## NEW in v0.8: source-preserving binary merging and lightweight conditions

Properties and temporary conditions contribute to the same indexed merge groups.
Two Potency II contributions merge into an effective Potency III; II+II+III becomes IV.
Removing a ring or expiring one condition removes **only that source**.
Outputs are ordinary number fields available to formulas, UI bindings, and target-owned operation handlers.
Numeric aggregation uses safe integers by default and promotes to BigInt internally if required.
Condition instances can expire on configurable event ticks, and operations can apply/tick conditions.

Read [Merging and Conditions](docs/MERGING.md) for usage, API, limitations, and examples.
Regressions are in `test/merging.test.ts`.

## NEW in v0.7: one action, multiple character targets

`Encounter` is a separate, shared Speed scheduler built *around* existing `Engine` instances.
A character ID is **not** a sheet ID or property ID. Encounter groups store only character IDs;
actor properties, modifiers, and UI bindings stay in their individual `Engine` and `Presentation` objects.

```ts
const encounter = new Encounter('ruins');
encounter.addCharacter('mage', mageEngine);
encounter.addCharacter('goblin', goblinEngine);
encounter.addCharacter('knight', knightEngine);
encounter.join('enemies', 'goblin');
encounter.join('allies', 'mage');
encounter.join('allies', 'knight');

encounter.registerAction({
  id: 'life_siphon',
  targets: [
    {id: 'victim', group: 'enemies', min: 1, max: 1},
    {id: 'recipient', group: 'allies', min: 1, max: 1}
  ],
  stages: [
    {slot: 'victim', group: 'damage', effects: [
      {kind: 'fieldAdd', path: {const: 'stats.hp'}, value: {op: 'neg', args: [{payload: 'amount'}]}}
    ]},
    {slot: 'recipient', group: 'healing', effects: [
      {kind: 'fieldAdd', path: {const: 'stats.hp'}, value: {payload: 'amount'}}
    ]}
  ]
});

const op = encounter.submit({
  definition: 'life_siphon', source: 'mage', speed: 5,
  targets: {victim: ['goblin'], recipient: ['knight']},
  payload: {amount: 10}
});
encounter.run();
```

An action defines **named target slots**, their `min`/`max` counts, optional character-group
restrictions, and ordered effects. Multiple selections may be made in the same slot. Target
availability is validated by the runtime, not just a UI. `allowSharedTargets` explicitly opts
into selecting one character in more than one role. `targetValidation: 'per-step'`
rechecks eligibility while resolving; the default validates at submission.

The **character group** named `enemies` is entirely different from a **response-handler group**
named `damage`. To register a target-owned response in an actor's own engine:

```ts
goblinEngine.registerHandler({
  id: 'resistance', owner: 'resistance_property',
  target: '@character', group: 'damage', order: 20,
  effects: [{kind: 'payloadSet', key: 'amount', value: {const: 5}}]
});
```

The shared scheduler resumes at the saved handler/target/step after any faster reaction.
Per-character `Engine` operations from older releases remain supported independently; to
participate in the multi-character shared Speed queue, **submit through `Encounter`**.

Run the new example: `npm run demo:encounter`. Run the benchmark: `npm run benchmark:encounter`.
The browser demo is at `http://localhost:4173/web/encounter.html` after `npm run web`.

**Saving:** `encounter.exportSession()` saves only the roster, group references, compact rule
fingerprints, operation target IDs, payloads, queue order, and unfinished cursors/decisions.
Each actor's `engine.exportGame()` is stored separately by the application. To restore, load
actor engines and their handlers, attach them to an Encounter, register the same actions and
groups, then call `encounter.restoreSession(snapshot)`.

**Current limits:** stage effects resolve in declared order, not atomically for an entire
multicharacter action. Per-handler effects use actor-level savepoints, but commit-time event
errors are not yet guaranteed distributed-atomic across actors. No full-screen responsive
character-sheet/encounter editor has been built; the browser example is illustrative.

## Quick start

Requirements: **Node.js 20+** (tested with Node 22). Run `npm install` to install the pinned TypeScript 5.8.3 development compiler.

```bash
npm install        # install the pinned TypeScript compiler
npm test           # compile and run 89 automated tests
npm run demo       # Fire Strike / Counter Strike / Heat Resistance example
npm run benchmark  # bounded property/index/UI benchmark
npm run benchmark:math # red-green formula propagation benchmark
npm run benchmark:index # incremental per-field selector index benchmark
npm run benchmark:hierarchy # reverse-ordered 4,000-node hierarchy import
npm run benchmark:scenario # 1,109 properties, equipment, 400 operations and save/resume
npm run web        # browser demo at http://localhost:4173
```

`npm run web` binds only to **127.0.0.1**. The browser demo uses no external services and makes no network requests to external systems.

The **GitHub repository intentionally excludes generated `dist/` artifacts**. Run `npm run build` before launching the compiled demo directly using `node web/serve.mjs`. The optional downloadable ZIP includes compiled artifacts.

## Changes in v0.7

- **Portable game snapshot:** `engine.exportGame()` and `Engine.fromGame(snapshot)` now serialize and restore character data, shared library/operation definitions, event counters and unfinished operations. The independent UI sheet still uses `presentation.exportLayout()`. Save files can be round-tripped with ordinary `JSON.stringify` / `JSON.parse`.
- **Safe interruption restore:** the operation state includes player decisions, cursor position, pending children, immutable target-handler plan, Speed/creation sequence and setup barriers. Restoring a snapshot against different handler registrations is rejected rather than silently resuming the wrong ability.
- **Validated declarative rules:** new `src/validate.ts` checks expression operators, arity, finite JSON data, operation effects and optional payload types on registration. During setup, a payload can be built incrementally; its schema is enforced before sealing.
- **Runtime queue changes:** `engine.reviseOperation(id,{speed,payload})` repairs the priority heap, validates values and supports transaction rollback. Cancelled queued operations are restored when a surrounding transaction fails.
- **Presentation editor primitives:** `addElement`, `moveElement`, `removeElement`, `subscribeLayout`. Tabs and visual elements change without changing character properties. Browser demo has Edit Layout reorder controls, exports complete game JSON as well as layout JSON, and a keyboard-accessible inventory selection fallback.
- **Expression hot path:** ordinary arithmetic no longer allocates a temporary operand array on every evaluation. A focused microbenchmark shows potential savings, but the dependency invalidation graph remains the major unresolved cost.
- **Regression coverage:** 89 passing tests plus synthetic 1,109-property scenario with 400 operations, event counts, and mid-execution restore.

This is still an engineering prototype, **not a production-certified game engine**. Full rollback of all structural/event interactions, graph-pruning, a compiled expression representation, comprehensive session migration, an actual visual sheet designer and multi-actor isolation are not complete. See `ROADMAP.md`.

## Core design in one sentence

The **character engine** owns game state; **actions** create named, temporary operations; **characters** own indexed operation-handler groups; the **configurable priority scheduler** chooses which resumable operation continues; **UI elements** independently bind to properties through a presentation model and shared themes.

## Files

| Path | Purpose |
| --- | --- |
| `src/types.ts` | JSON-compatible expression, property, event, operation, and presentation contracts |
| `src/engine.ts` | Incremental graph, property CRUD, indexed selectors, modifiers, events, operations |
| `src/heap.ts` | Binary priority heap for runnable operations |
| `src/library.ts` | Indexed library definitions, subtree preparation, per-character instantiation |
| `src/presentation.ts` | Independent sheet layout, reactive bindings, visibility, expansion, styles, actions |
| `examples/fire-strike.ts` | Fully data-defined Fire Strike and Counter Strike with user decision |
| `examples/benchmark.ts` | Reproducible, bounded microbenchmark |
| `examples/data/` | Separate example JSON for character, layout, themes, and operation definitions |
| `web/` | Plain JavaScript/CSS browser UI to exercise the presentation system |
| `test/` | Automated regression tests, including long dependency chains |
| `DESIGN.md` | Architectural decisions and full requirement coverage |
| `PERFORMANCE.md` | Complexity, measured performance and caveats |
| `ROADMAP.md` | Unfinished requirements, correctness/security risks and next steps |

## Core usage

```ts
import {Engine,C,R,E} from './src/engine.js';
const engine = new Engine();
engine.add({id:'might',fields:{value:{type:'number',value:14}}});
engine.add({id:'mightModifier',fields:{value:{type:'number',formula:
  E('floor',E('div',E('sub',R('might.value'),C(10)),C(2)))
}}});
console.log(engine.read('mightModifier.value')); // 2
engine.set('might.value',16);
console.log(engine.read('mightModifier.value')); // 3
```

The engine supports field names, stat definitions and metadata defined by the game designer. It does **not** embed Ajourney's specific damage types, attributes or origins in the calculation kernel.

## Named operations vs. target-owned groups

The example deliberately uses **`fire_strike`** as the operation definition. **`damage`** is only a target group identifier.

```ts
engine.registerOperationDefinition({
  id:'fire_strike',
  triggers:[{on:'target',group:'damage'}],
  apply:[{kind:'fieldAdd',path:{payload:'hpPath'},
          value:{op:'neg',args:[{payload:'amount'}]}}]
});
```

A defender owns the registrations to be activated by its `damage` group. The operation contains **no embedded handler list**. On execution, the engine gets that group's *immutable shared list* and remembers its cursor. By default the binary heap sorts by Speed descending and creation order ascending; `queueOrder` can override the policy.

If a handler submits a faster operation, the new one executes first; the original continues from the **next** handler. An explicit setup state blocks scheduling until setup is sealed. The demo asks the player whether to Counter Strike at Speed 8 before Fire Strike Speed 5 resumes at Heat Resistance I.

## Separate UI elements

A sheet element is a visual object, not a property. Multiple elements can show the same property, and the element can be independent of the engine's parent-child hierarchy.

```json
{
  "id":"equippedWeaponDamage",
  "type":"stat",
  "bind":{
    "via":{"property":"equipment","field":"weapon"},
    "field":"damage"
  },
  "visibleWhen":{
    "kind":"field",
    "bind":{"property":"defender","field":"hp"},
    "op":"gt","value":0
  }
}
```

The `equipment.weapon` field holds a property ID. The binding follows that ID dynamically and changes subscriptions when the equipped property changes. Moving that weapon to a different property parent does not affect this UI element.

The **Inventory** tab now demonstrates moving an item between two UI containers. Item placement is a configurable `container` subvalue; equipping is an ordinary `equipped` boolean, not an engine subsystem. Drag/drop writes those fields once on drop. The demo retains an optional `equipment.weapon` property-ID reference for the overview UI, but it is not required by the engine.

The UI also supports `text`, `textTemplate`, expand/collapse, conditional visibility, tabs, a fixed order, optional grid positions, shared light/dark themes, icons and animation preset IDs. Theme/interaction changes never cause character formula recalculation.

## Save and resume a live game

```ts
// Save independently of the UI sheet:
const save = JSON.stringify(engine.exportGame());
const layout = JSON.stringify(presentation.exportLayout());

// Later, including after a player was asked to respond to a reaction:
const restored = Engine.fromGame(JSON.parse(save));
// The restored queue preserves Speed and handler cursor ordering.
const result = restored.run();
if (result.status === 'waiting' && result.operation) {
  restored.decide(result.operation.id, 'yes');
  restored.run();
}
```

`exportGame()` is only called while the engine is not running or committing. The target registrations must match the frozen handler plan saved with an interrupted operation. `restoreSession` validates all pending operations before changing an empty engine's execution state.

To maintain custom queue ordering, use `Engine.fromGame()`; `Engine.fromCharacter()` alone only restores the persistent character and its rules, not pending operations.

## Editing a presentation layout

```ts
presentation.addElement({id:'spellbook_label',type:'text',text:'My Spells'},'overview');
presentation.moveElement('spellbook_label','combat',0);
presentation.removeElement('spellbook_label');
// Only presentation data changed; no character computations were triggered.
```

For the browser demonstration choose **Edit layout**, then use the arrow buttons to reorder cards. Export layout and game state separately from the sidebar.

## Example result

Fire Strike deals 10 Heat damage of Potency I. Its target's first registered damage handler offers a reaction. Accepting queues Counter Strike at Speed 8. That deals 3 Health damage to the attacker; Fire Strike resumes at the next handler, Heat Resistance I, which halves 10 to 5; Fire Strike then deals 5 to the defender.

```text
Initial HP: Attacker 30, Defender 30
Queued fire_strike op_1 speed 5
op_1 waiting: Use Counter Strike?
Queued counter_strike op_2 speed 8
Completed counter_strike op_2
Completed fire_strike op_1
Final HP: Attacker 27, Defender 25
```

## Working with JSON

- **`character.json`**: persistent property state, modifiers, events, handler registration and choices.
- **`sheet-layout.json`**: UI element IDs, property bindings, positions, tabs, conditions, expansion state.
- **`light-theme.json` / `dark-theme.json`**: shared design tokens and component defaults.
- **`operation-definitions.json`**: action-specific operation behavior; reusable definitions can be shared across characters.

Load the character using `Engine.fromCharacter(snapshot)`, then register/import shared definitions and presentation data as needed. In-flight operations are intentionally transient and **not** part of ordinary character snapshots.

## Testing and safety

- TypeScript strict mode.
- No arbitrary expression-evaluation code (`eval`, `new Function`, dynamic JS) in game rules.
- Numeric type checks, cycle diagnostics, event firing limit, operation step limit and setup barrier.
- Default completed-operation pruning and bounded logs to avoid unbounded history growth.
- Indexes are maintained in runtime memory; no repeated parsing of JSON per render.

The project has **no external runtime npm dependencies**. This makes it easier to profile and replace subsystems independently.

For any production deployment, review `ROADMAP.md` first. In particular, **transactions currently batch notifications but do not provide general rollback on exceptions**, and deep inactive-branch/conditional dependency optimization, concurrency, permissions and virtualized large-sheet rendering remain future work.

## v0.4 improvements

- **Red-green cached mathematics:** track effective value generations; if an intermediate formula result remains unchanged, downstream nodes reuse their cached values without rerunning their expressions. Reverse invalidation traversal still occurs; this is not fully demand-driven propagation.
- **Indexed arbitrary scalar subvalues:** `select({where:{category:'item'},fields:{equipped:true}})` works and responds to changes, including calculated scalar fields that have been materialized for indexing. `null` values are supported.
- **Transaction savepoints with undo journals:** field writes, activation, metadata changes, formula edits, many structural additions, and operation effects can roll back after failures. Subscribers are notified after event processing succeeds. Full structural/session atomicity is still a roadmap item.
- **Safer operations:** a failed step reports `{status:'error'}`, marks its operation `failed`, leaves it inspectable, and permits a corrected operation to be retried with `retryOperation(id)`. A failed step does not leave prior field mutations or child operations in effect.
- **Less scheduler heap work:** the current operation continues across adjacent handlers without being reinserted into the heap unless a new operation, decision, or other scheduling boundary requires it.
- **Modular queue ordering:** `new Engine({queueOrder:[{key:'sequence',direction:'asc'}]})` selects FIFO; order rules can also refer to `speed` or an operation payload field. Full eligibility filters remain future work.
- **UI update improvements:** direct bindings don't rebuild their dependency indexes on each value change. Indirect bindings re-index only when their pointer source changes. Editing a visual element doesn't rebuild unrelated indexes, and visibility changes propagate to nested elements.
- **Dependency correctness:** both formula and modifier `self` references now create proper graph edges.

### Generic inventory example

```ts
engine.add({id:'sword',metadata:{category:'item'},fields:{
  equipped:{type:'boolean',value:false},
  container:{type:'string',value:'backpack'},
  damage:{type:'number',value:6}
}});

// UI queries: no built-in inventory or equipment subsystem.
engine.select({where:{category:'item'},fields:{container:'backpack'}});
engine.transaction(()=>{
  engine.set('sword.container','hand');
  engine.set('sword.equipped',true);
});
```

**Important:** the supplied code is a reference implementation, not a validated high-load production service. See `PERFORMANCE.md` and `ROADMAP.md` for measured regressions and unfinished robustness work.

## Continuous integration

`.github/workflows/test.yml` runs the TypeScript build, Node regression tests, and synthetic RPG scenario on GitHub pushes and pull requests. This workflow is newly added; its first GitHub-hosted run has not yet been observed and should not be assumed successful until the Actions page reports it.
