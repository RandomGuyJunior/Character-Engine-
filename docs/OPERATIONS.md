# Named actions and the shared operation scheduler (current v0.18; introduced v0.11)

## Terminology and ownership

**Operation identity** is the name of an action: e.g. `fire_strike`, `counter_strike`, `blinding_flash`. Each runtime instance also has its own unique `id` and creation `sequence`.

A **response group** is a trigger specified by the action, not an operation type. For example, a Fire Strike operation may activate `damage` on a target, then perform its final action-defined effects. The **target's own Engine** stores the ordered response handlers. Neither the operation nor the queue duplicates them.

The **Encounter** owns the queue whenever several actor Engines participate. All pending operations from those actors—whether submitted manually, by another operation, or by a character event—must be scheduled by that Encounter. One actor must not maintain a second independently running queue.

## Scheduler priority checks and reactive eligibility

Operations remain in a binary max-heap ordered by the configured priority
rules (Speed descending, creation order ascending by default). A new reaction
does **not** automatically interrupt its triggering operation: at the next
handler boundary, only a newly queued operation that ranks above the current
one can preempt. A lower-Speed child waits until its faster parent has
finished; equal-Speed children also wait because the parent was created first.

For standalone Engine operations, the scheduler uses an O(1) heap peek
only when another operation was submitted during a handler. A queued Speed
revision repairs the heap; unchanged Speed and unrelated payload edits do
not remove/reinsert queue entries. If a custom ordering rule uses a payload
field, editing that field does repair priority.

For Encounter, the same O(1) peek skips eligibility scans when the highest
queued priority cannot outrank the active operation. Full eligibility checks
occur after newly submitted operations or, **only when blocked operations
were observed**, committed character changes that may unblock them. This
exception preserves dynamic `queueWhen` and queue-filter semantics: a
lower-Speed action can make an existing higher-Speed action eligible.
Ordinary handler boundaries, with no new queue entry and no relevant
committed change, do not scan or reorder the queue.

## Core execution lifecycle

1. Action begins: `encounter.begin(input)` creates one named operation in `setup` state.
2. The action supplies its targets, payload, and Speed. `encounter.seal(id)` validates and queues it. `encounter.submit(input)` combines these two steps.
3. While **any** setup is unfinished, `run()` returns `{status:'setup'}`. This is a global setup barrier.
4. The queue selects the **highest-priority eligible** operation; default ordering is **Speed descending, then creation sequence ascending**.
5. The operation triggers the target-owned group or direct property handler plan, saving its exact stage/target/handler cursor.
6. A handler may submit another named operation. When the handler finishes, the scheduler reevaluates eligible priority. Higher Speed preempts; equal Speed favors the earlier-created operation.
7. Paused operations preserve their cursor and payload; the preceding handlers are never repeated. If a decision is needed, the operation enters `waiting`; the caller must use `decide(opId, choice)`.
8. After all target response handlers, the action's final effects apply, then the operation completes and is removed from runtime memory by default.

A handler's declarative effect list is an atomic scheduling step. Reconsideration occurs at the **next handler boundary**, not in the middle of that effect list. Multi-character effects within one step are coordinated by `Engine.coordinate()`.

## Event-generated operations share the same queue

Attaching a character with `Encounter.addCharacter(actorId, engine)` automatically binds that Engine's **operation commands** to the encounter scheduler.

```ts
import {Engine,C} from '../src/engine.js';
import {Encounter} from '../src/encounter.js';

const mage=new Engine(),goblin=new Engine();
mage.add({id:'stats',fields:{hp:{type:'number',value:20}}});
goblin.add({id:'stats',fields:{hp:{type:'number',value:20}}});
const encounter=new Encounter('battle');
encounter.addCharacter('mage',mage);
encounter.addCharacter('goblin',goblin);

encounter.registerAction({
  id:'counter_strike',targets:[{id:'victim',min:1,max:1}],
  stages:[{slot:'victim',effects:[
    {kind:'fieldAdd',path:C('stats.hp'),value:C(-3)}
  ]}]
});

goblin.registerEvent({
  id:'on_hurt',triggers:[{kind:'field',path:'stats.hp',test:'decreased'}],
  actions:[{kind:'operation',input:{
    definition:'counter_strike',source:'goblin',target:'mage',speed:8,payload:{}
  }}]
});
```

When the Goblin loses Health in an Encounter effect, the event submits Counter Strike to the same Encounter queue; it does not run immediately and does not use a separate Engine-local heap. If the event fails after submitting a child, the child's submission is rolled back.

**Strict identity:** for a character-originated command, `input.source` must match the character's registered **actor ID**, and `input.target` must identify another registered actor. This command form supports exactly one target slot with cardinality 1. For multiple target roles, use the Encounter's `submit` / declarative `submitTargets` effect instead.

When attached, direct `engine.beginOperation()`, `engine.submit()` and `engine.run()` are forbidden; use Encounter. Detaching an actor through `removeCharacter()` releases the binding when no active Encounter operation depends on that actor.

## Modular scheduling policy

The default queue policy orders operations by Speed (descending), then creation sequence (ascending). Custom `queueOrder` rules may use declared payload fields. All rules are JSON data.

### Action-specific eligibility

`EncounterAction.queueWhen?: Expr` is an optional condition for whether an operation is currently eligible. For example:

```ts
encounter.registerAction({
  id:'charged_attack',targets:[{id:'victim',min:1,max:1}],
  queueWhen:{source:'stats.charged'},
  stages:[{slot:'victim',effects:[{kind:'fieldAdd',
    path:C('stats.hp'),value:C(-4)}]}]
});
```

If `stats.charged` is false, the operation stays queued. Other eligible operations may run. Once it becomes true, the higher-Speed operation can take priority at the next scheduling boundary.

### Queue-wide filters

`queueFilters` in Encounter options contains declarative filter IDs and expressions. All filters must match.

```ts
const battle=new Encounter('battle',{
  queueFilters:[{id:'allowed',when:{payload:'allowed'}}]
});
battle.registerQueueFilter({id:'phase',when:{payload:'inPhase'}});
battle.unregisterQueueFilter('phase');
```

`registerQueueFilter`/`unregisterQueueFilter` can change the queue's eligibility rules while not running. When all pending operations are ineligible, `run()` returns `{status:'blocked'}`; none are discarded. Calling `run()` after state or filter changes reevaluates all pending work.

**Filter evaluation context:** `source` reads the initiating actor's property fields, `target` / bare `ref` read the first actor selected across action target slots (falling back to source), and `payload` reads the current operation. Filters do not execute arbitrary scripts.

### Player-input scheduling

By default, `waitingPolicy:'halt'` returns to the caller immediately when a handler requests player input. Optionally, `waitingPolicy:'continue'` lets independent eligible operations proceed while that operation waits. In either mode, the operation remains waiting and can be resumed with `decide(opId, choice)`.

### Failure and queue integrity

- `revise(id, {speed?,payload?})` repairs the heap after a public priority change. Do not mutate the exposed operation object directly.
- `cancel(id)` removes a pending operation from queue bookkeeping.
- Failed handlers leave the operation in an inspectable `failed` state, with a retryable cursor (`retry(id)`).
- A setup barrier prevents the use of incomplete operations.
- The runner has a configurable step budget. `maxOperationDepth` (default 64) independently caps the ancestry of nested operations created by other operations, including event-generated children.
- Every spawned child stores `parentId` and `depth` (root = depth 0). This works even if a completed parent has been released from the live operation Map.
- When the maximum ancestry depth is exceeded, submission fails and the originating handler enters the existing retryable error state, instead of spawning an unbounded queue.
- `exportSession()` stores unfinished operations, cursors, decisions, queue ordering, queue-wide filter definitions, waiting policy, ancestry metadata and depth limit. `restoreSession()` rejects changed action definitions, policies, target groups, and incompatible response plans instead of guessing.

## Whole-action atomicity (v0.18)

Declare `transaction:'atomic'` on an `EncounterAction` when all its stages and targets must succeed or fail together. The Encounter coordinates participating character Engines once, delays observers until successful commit and restores prior state if any stage, handler, target or commit-time event fails.

For performance and consistent scheduler semantics, atomic actions are **synchronous and bounded**: no `decision`, `submit`, `submitTargets` or `cancel` effects in stages or target-owned handlers. Keep normal interruptible/reaction-based actions on the default `transaction:'sequential'`. `maxAtomicWork` defaults to 10,000 work units (selected target visits and effect evaluations); it can be configured in Encounter options and is checked during restoration.

A full transaction spanning multiple turns, user decisions, reactions or remote workers is **not** implemented. That requires explicit durable compensation/commit semantics rather than holding transactions open while waiting.

## Tests

- `test/world-queue.test.ts`: Event → shared queue, counterattack preemption, setup barriers, rollback, unbinding.
- `test/queue-eligibility.test.ts`: Blocked high-Speed operation, low-Speed release, save/resume, starvation resistance.
- `test/queue-policy.test.ts`: Queue-wide eligibility, runtime filter changes, waiting halt/continue, policy fingerprint restoration.
- `test/encounter.test.ts`: Multi-role targeting, response-group handlers, decisions, failures and restoration.
- `test/encounter-atomic.test.ts`: Cross-character commit rollback for one effect step.

## Remaining restrictions

- A **handler's effect list** is one scheduling step: nested priority is reevaluated at handler boundaries, not after each individual effect.
- Default sequential actions commit each effect list; opt-in atomic actions can roll back **all selected targets and stages**, provided they do not contain direct scheduler controls/decisions. Long-running resumable action atomicity remains unsupported.
- Actor permission management, simultaneous-stage semantics, asynchronous input coordination, generalized declarative queue subscriptions, and deterministic replay streams still require more work.
- Public map encapsulation and adversarial untrusted-input validation are not production-complete.
- Eligibility predicates are rechecked as needed; many blocked operations can cause a linear scan. Normal all-eligible execution retains priority-heap behavior.

See [API reference](API.md), [design requirements](REQUIREMENTS.md) and [roadmap](../ROADMAP.md).
