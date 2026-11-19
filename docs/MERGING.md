# Merging and Conditions (current v0.16)

Binary stacking and temporary conditions share one **source-preserving contribution registry**. They are independent of character-property hierarchy and do not duplicate property objects per condition.

## Binary stacking

Each source contributes weight `2 ** (potency - 1)`. Two equal Potencies combine into one of the next Potency. For example:

- II + II = III
- II + II + III = IV
- Four independent II sources = IV

The effective Potency is the highest resulting tier. Original sources **never disappear**—removing a ring removes only its own contribution. A group can have an optional `maxPotency`, but there is **no hardcoded maximum**. The aggregate uses a normal safe integer and promotes to `BigInt` only when necessary; BigInt values stay internal and snapshots remain JSON-serializable.

```ts
import {Engine} from '../src/engine.js';

const engine = new Engine();
engine.add({id:'heat',fields:{potency:{type:'number',value:0}}});
engine.add({id:'ring',fields:{value:{type:'boolean',value:true}}});
engine.add({id:'armor',fields:{value:{type:'boolean',value:true}}});

engine.registerMergeGroup({
  id:'heat_resistance',
  output:'heat.potency',       // a writable number field initialized to zero
  strategy:'binary'
  // maxPotency: 10           // optional, NOT a global engine cap
});

engine.addMergeContribution({id:'from_ring',source:'ring',group:'heat_resistance',potency:2});
engine.addMergeContribution({id:'from_armor',source:'armor',group:'heat_resistance',potency:2});
console.log(engine.read('heat.potency')); // 3

engine.activate('ring',false);            // disables only ring contribution
console.log(engine.read('heat.potency')); // 2
engine.activate('ring',true);             // restores it
engine.removeMergeContribution('from_ring');
console.log(engine.read('heat.potency')); // 2
```

Because the merged value is a normal engine field, existing formulas, UI bindings, and operation handlers may reference `heat.potency`. The registry publishes only when the effective Potency changes, so redundant source changes do not notify dependents.

## Lightweight conditions

Condition instances are not full property subtrees. They reference a reusable definition and own their contribution IDs. Duration advances only when the application explicitly signals a matching event.

```ts
engine.registerCondition({
  id:'temporary_heat_ward',
  contributions:[{group:'heat_resistance',potency:2}],
  duration:{event:'turn_end',ticks:3}
});
engine.applyCondition({
  id:'ward_001',definition:'temporary_heat_ward',source:'spell_operation_42'
});
engine.advanceConditions('turn_end'); // 2 remaining
engine.setConditionActive('ward_001',false); // suppressed; duration keeps advancing
engine.setConditionActive('ward_001',true);
engine.removeCondition('ward_001'); // cleans up its contribution
```

A condition can have multiple contributions to different merge groups. Each instance expires independently, even when it merges into a stronger effective result. Duration `event` names are game-defined, e.g. `turn_end`, `round`, or `long_rest`. No automatic clock is hardcoded into the engine.

### Reapplying existing condition instances (v0.16)

A definition can configure what happens when the **same instance ID and definition** are applied again:

| `reapply` value | Behavior |
| --- | --- |
| `reject` (default) | Existing duplicate-ID error; original instance untouched |
| `refresh` | Reset remaining ticks to the definition duration or explicit `remaining` |
| `extend` | Add the supplied/default duration to the existing remaining ticks |
| `replace` | Transactionally remove and recreate this instance with its new source and duration |

Example:

```ts
engine.registerCondition({
  id:'slow',
  contributions:[],
  duration:{event:'turn_end',ticks:3},
  reapply:'refresh'
});
engine.applyCondition({id:'slow_on_target',definition:'slow',source:'caster'});
engine.advanceConditions('turn_end'); // 2 ticks remaining
engine.applyCondition({id:'slow_on_target',definition:'slow',source:'caster'}); // 3 again
```

`refresh` and `extend` require a timed definition and the **same source ID**; their update only journals the remaining duration and does not recreate any modifier, handler, suppression or merged contribution. They preserve inactive/suppressed state. `replace` can switch source and restores all previous state on transactional failure; the recreated instance is active.

Different instance IDs are **always separate, accumulating contributions**, even when they share a definition. `reapply` does not pick a stronger definition or convert one source into another. Strongest-of-distinct-instances, custom reapplication precedence and richer duration clocks are not implemented.

### Operations can apply or advance conditions

Both single-Engine actions and multi-character Encounter actions accept these new declarative effects:

```ts
// In an operation definition's apply list, or an Encounter stage's effects:
{kind:'applyCondition',definition:'temporary_heat_ward',
 id:{const:'ward_002'}}

{kind:'tickConditions',event:{const:'turn_end'}}
```

`applyCondition` supports an optional `source` expression (defaults to operation ID) and `actor:'source'|'target'` for Encounters. Condition **instance IDs must be unique**, so actions that can apply the same condition repeatedly should calculate an instance ID that is distinct for each application. The current declarative expression language has no built-in `operation.id` accessor; pass a unique ID through the operation payload when necessary.

### Condition-owned modifiers, suppressions and handlers (v0.9)

A condition definition can own multiple temporary registrations. Each one is installed when the condition becomes active, removed when it is suppressed/expired, and restored if it is reactivated. Every source is independent, including multiple conditions suppressing the same property.

```ts
engine.registerCondition({
  id:'frostbound',
  contributions:[{group:'heat_resistance',potency:2}],
  duration:{event:'turn_end',ticks:3},
  effects:[
    {kind:'modifier',target:'stats.movement',mode:'add',amount:{const:-2}},
    {kind:'suppress',property:'dodge'},
    {kind:'handler',target:'@character',group:'damage',order:20,
     effects:[{kind:'payloadSet',key:'frostbound',value:{const:true}}]}
  ]
});
engine.applyCondition({id:'frostbound_1',source:'fire_strike_42',definition:'frostbound'});
```

These effects default to a **virtual condition-source identity**, rather than allocating a permanent Property per condition. You may provide an explicit `owner` referring to an existing property if the effect should depend on that property's activation. For default virtual owners, use constants or explicit field references rather than `self` property-field expressions.

The registry stores condition instances and duration state; the character engine owns registration/unregistration through its existing modifier, activation and handler systems. Removing the last condition leaves no active temporary registrations. In-flight operations preserve their execution cursors when a target group changes.

### API summary

| Engine method | Purpose |
| --- | --- |
| `registerMergeGroup(def)` | Register a merge group with an existing numeric output field |
| `addMergeContribution(sourceContribution)` | Add a property-owned, independently removable contribution |
| `removeMergeContribution(id)` | Remove a contribution by ID |
| `engine.merging.value(groupId)` | Read the cached effective Potency |
| `engine.merging.count(groupId)` | Count registered contributions |
| `registerCondition(def)` | Install a reusable temporary-condition definition |
| `applyCondition({id,definition,source,remaining?})` | Apply or reapply according to the definition's declared policy |
| `removeCondition(id)` | Remove instance and all its contributions |
| `setConditionActive(id,boolean)` | Suppress/restore without losing remaining duration |
| `advanceConditions(event)` | Decrement only conditions indexed for the matching event |
| `engine.merging.getCondition(id)` | Inspect remaining time and activation |
| `engine.merging.getContribution(id)` | Inspect a source contribution |

The registry is persisted with `engine.exportCharacter()` and `engine.exportGame()`; `Engine.fromCharacter()` and `Engine.fromGame()` restore conditions, their independent contributions, and remaining durations.

## Performance and semantics

- Add/remove: one group-update plus O(1) indexed source bookkeeping on average, excluding bigint arithmetic and downstream dependency propagation.
- Removing a source: proportional to that source's contributions, not total character properties.
- Ticking a condition event: proportional to conditions subscribed to that event.
- Merging avoids repeated processing of many identical source handlers: register one *effective* response handler that reads the merged output field.
- Suppressed conditions continue their timers, by the current rule. This can be extended with per-condition expiration policies.
- Only **binary Potency stacking** is implemented in this module. The generic architecture can support other strategies in the future.
- This condition runtime now supports condition-owned temporary **modifiers**, **property suppressions**, and **operation response handlers**, as well as merged contributions and tick-based expiration. It supports same-instance reject/refresh/extend/replace and independent stacking by distinct IDs, but does **not** implement strongest/across-definition precedence, conditional-duration clocks, action-wide multi-character atomicity, or arbitrary future effect types.
- Public registry Maps are private to reduce the chance of bypassing bookkeeping; all engine mutations should use documented methods.

See [the full API guide](API.md), [current requirements](REQUIREMENTS.md) and [the roadmap](../ROADMAP.md).
