# Hierarchy aggregates and admission constraints (v0.15)

The character Engine already maintains **direct parent and children relations**. An item does not store a complete list of its ancestors. The optional `ContainerRuntime` uses **that same hierarchy** for cached recursive totals and declarative admission rules. There is no second inventory tree, and no hardcoded kilogram or cart type.

## How it works

A `HierarchyAggregate` definition names a numeric source field. A node's reported total is its own source value plus its children's cached totals, unless child contributions are excluded for that node.

`ContainerConstraint` is an expression using the existing generic Engine `Expr` AST. A constraint must return **exactly true** for admission. Proposed totals are calculated **before** the hierarchy changes.

### Example — cart with 300 kg capacity

```ts
import {Engine,R,E} from '../src/engine.js';
import {ContainerRuntime} from '../src/containers.js';

const engine = new Engine();
engine.addMany([
  {id:'cart',fields:{
    weight:{type:'number',value:0},
    maxLoad:{type:'number',value:300}
  }},
  {id:'bag',parent:'cart',fields:{weight:{type:'number',value:5}}},
  {id:'stone',parent:'bag',fields:{weight:{type:'number',value:120}}},
  {id:'spare',fields:{weight:{type:'number',value:200}}}
]);

const containers = new ContainerRuntime(engine,{
  version:1,
  aggregates:[{id:'load',sourceField:'weight'}],
  constraints:[{
    id:'cart-limit',
    container:'cart',
    phase:'state',
    allowWhen:E('lte',R('proposed.load'),R('container.maxLoad'))
  }]
});

console.log(containers.total('cart','load')); // 125
console.log(containers.canMove('spare','bag').accepted); // false
// engine.move('spare','bag') also rejects before changing membership.
engine.set('spare.weight',100);
engine.move('spare','bag');
console.log(containers.total('cart','load')); // 225
```

The same mechanism can represent **volume, load, slot counts, resource totals, or inventory value** by choosing different source fields. Currently, aggregations are numeric sums, not general-purpose reducers.

## Excluding a container's contents

```ts
aggregates:[{
  id:'load',
  sourceField:'weight',
  includeChildren:{field:'includeContentsWeight',default:true}
}]
```

A pouch whose `includeContentsWeight` is `false` keeps its items but reports only its own weight to its parent. Child items retain their own totals. Changing the boolean updates the affected ancestor chain. A literal `includeChildren:false` in the aggregate definition disables child contributions for all nodes using that metric.

## Acceptance and state rules

Each constraint defines `id`, `container`, `phase`, `allowWhen` and optional `message`.

| Phase | Evaluation |
| --- | --- |
| `insert` | On the immediate destination container; useful for allowed categories or insert locks |
| `remove` | On the old container; useful for restrictions on withdrawing items |
| `state` | On any affected ancestor whose proposed aggregate may change; use this for maximum load |

An expression may reference:

| Expression reference | Value |
| --- | --- |
| `proposed.<metric>` | Container's prospective total |
| `current.<metric>` | Current cached total |
| `incoming.<metric>` | Incoming item's subtree total |
| `container.<field>` | Field on the rule's container property |
| `item.<field>` | Field on the incoming item |
| `item.metadata.<key>` | Incoming item metadata |
| `item.id` and `container.id` | Stable property IDs |
| `<property>.<field>` | Ordinary Engine field reference |

The rules execute the existing declarative expression AST. No user-supplied JavaScript is evaluated.

**Direct calls to `Engine.move`, `Engine.add` and leaf `Engine.remove` are guarded** while a `ContainerRuntime` is attached. A failed admission throws before hierarchy membership changes. `containers.canMove(id,destination)` previews transfer acceptance and `containers.canRemove(id)` previews leaf removal without changing state.

Moving between compartments of the same cart will not double-count its shared ancestor. A state rule is not rerun on an ancestor whose total stays unchanged, so rearrangement inside an already-overloaded cart is possible; it does not add more load. A subtree's aggregate is cached, so moving 1,000 contained items together does not require inspecting each child to calculate the new load.

## Violations after existing contents change

Changing an item's weight or a container's capacity may produce an overloaded state. The generic engine **does not automatically eject, delete, or break objects**. Query `containers.violations('cart')` to inspect state constraints. Any in-game consequences remain game-defined.

## Complexity and consistency

- Initial cache build: O(properties × metric count), plus hierarchy edges.
- Cached total read: O(1) when in sync.
- Ordinary move or single-field update: O(ancestor depth × metric count) plus relevant expression evaluation.
- Rare addition/removal or compound structural transaction: full rebuild for correctness.
- Rules are indexed by their owning container; no repeated scan of every rule.
- No per-turn polling or browser animation-frame involvement.
- Across two GitHub Actions Node 22 runs, 5,000-item cache construction took ~7.14–10.13 ms and 1,000 shallow-tree moves took ~7.94–11.63 ms total (~7.94–11.63 µs/move), with zero Engine field reads during those moves. These figures are not worst-case or cross-device guarantees.
- Source-field values may be stored or calculated. Admission of a *new* calculated source under an existing container is rejected until it can be evaluated; add at the root, then move it.
- The cache is a derived index; it is not saved as authoritative character state.

`containers.exportConfiguration()` saves versioned definitions and constraints. Save/restore the character Engine separately, then reconstruct the cache by attaching a new `ContainerRuntime`.

## Known limitations

This is the initial generic container implementation, **not** complete inventory policy:

- Only numeric sum aggregates are implemented, not min/max/custom hierarchical reducers. Values use JavaScript floating-point numbers; choose integer base units (for example grams rather than fractional kilograms) when exact capacity thresholds matter.
- Constraints are synchronous; multiplayer authorization and concurrent transfer isolation are not complete.
- Direct mutation of public `engine.properties`, `parent` or `children` bypasses mutation APIs and remains unsafe.
- Leaf `Engine.remove` is checked against configured removal and affected state rules. A property that **owns registered container constraints** cannot be deleted while that runtime is attached; dispose/reconfigure the policy first. Subtree removal calls guards for its individual leaves. Deletion has no separate asynchronous authorization layer.
- Changes to an existing item's weight can violate a state rule without being rejected. Violations are reported instead of automatically repairing state.
- To change aggregate definitions or constraints, construct a new runtime with a new configuration.
- Browser UI and nested game operation integration need application-level wiring; this subsystem does not invent game-specific commands.

See [Design alignment](DESIGN_ALIGNMENT.md), [API](API.md), and [Roadmap](../ROADMAP.md).

**Encapsulation and performance (v0.21):** The Engine's exposed property records are detached inspection copies. ContainerRuntime uses narrow `parentOf`, `childrenOf`, `fieldSpec` and `metadataValue` accessors rather than full Property snapshots in moves and aggregate maintenance. The automated regression test fails if a common container-transfer path materializes the public property Map.
