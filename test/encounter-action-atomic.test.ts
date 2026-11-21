import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, P } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';

const actor = () => {
  const e = new Engine();
  e.add({ id: 'stats', fields: { hp: { type: 'number', value: 30 } } });
  return e;
};
const effect = (value: number) => ({
  kind: 'fieldAdd' as const,
  path: C('stats.hp'),
  value: C(value)
});
function setup(id: string) {
  const encounter = new Encounter(id, { retainCompletedOperations: true });
  const source = actor(),
    first = actor(),
    second = actor();
  encounter.addCharacter('source', source);
  encounter.addCharacter('first', first);
  encounter.addCharacter('second', second);
  return { encounter, source, first, second };
}
test('atomic multi-target failure rolls back all earlier targets and their observers', () => {
  const { encounter, source, first, second } = setup('atomic-all');
  let observed = 0;
  for (const e of [source, first, second]) {
    e.subscribeChanges(() => observed++);
  }
  encounter.registerAction({
    id: 'area',
    transaction: 'atomic',
    targets: [{ id: 'targets', min: 2, max: 2 }],
    stages: [
      {
        slot: 'targets',
        effects: [
          effect(-5),
          {
            kind: 'fieldAdd',
            path: P('path'),
            value: C(1)
          }
        ]
      }
    ]
  });
  const op = encounter.submit({
    definition: 'area',
    source: 'source',
    targets: { targets: ['first', 'second'] },
    speed: 5,
    payload: { path: 'stats.hp' }
  });
  // Make the second selected target's effect fail during commit.
  second.registerEvent({
    id: 'fail',
    triggers: [{ kind: 'field', path: 'stats.hp', test: 'decreased' }],
    actions: [{ kind: 'set', path: 'unknown.value', value: C(4) }]
  });
  const result = encounter.run();
  assert.equal(result.status, 'error');
  assert.equal(op.state, 'failed');
  for (const engine of [source, first, second]) {
    assert.equal(engine.read('stats.hp'), 30);
  }
  assert.equal(observed, 0);
  assert.equal(op.stageIndex, 0);
  assert.equal(op.targetIndex, 0);
  assert.equal(op.handlerIndex, 0);
});
test('atomic multiple stages roll back when a later stage fails', () => {
  const { encounter, source, first, second } = setup('atomic-stages');
  encounter.registerAction({
    id: 'two',
    transaction: 'atomic',
    targets: [
      { id: 'a', min: 1, max: 1 },
      { id: 'b', min: 1, max: 1 }
    ],
    stages: [
      { slot: 'a', effects: [effect(-2)] },
      {
        slot: 'b',
        effects: [effect(-5), { kind: 'fieldAdd', path: C('missing.hp'), value: C(-1) }]
      }
    ]
  });
  encounter.submit({
    definition: 'two',
    source: 'source',
    targets: { a: ['first'], b: ['second'] },
    speed: 3,
    payload: {}
  });
  assert.equal(encounter.run().status, 'error');
  assert.equal(first.read('stats.hp'), 30);
  assert.equal(second.read('stats.hp'), 30);
});
test('sequential mode preserves successful prior stages by design', () => {
  const { encounter, source, first, second } = setup('sequential-stages');
  encounter.registerAction({
    id: 'two',
    targets: [
      { id: 'a', min: 1, max: 1 },
      { id: 'b', min: 1, max: 1 }
    ],
    stages: [
      { slot: 'a', effects: [effect(-2)] },
      { slot: 'b', effects: [{ kind: 'fieldAdd', path: C('missing.hp'), value: C(-1) }] }
    ]
  });
  encounter.submit({
    definition: 'two',
    source: 'source',
    targets: { a: ['first'], b: ['second'] },
    speed: 3,
    payload: {}
  });
  assert.equal(encounter.run().status, 'error');
  assert.equal(first.read('stats.hp'), 28);
  assert.equal(second.read('stats.hp'), 30);
});
test('successful atomic stages publish once after coordinated commit', () => {
  const { encounter, source, first, second } = setup('atomic-success');
  const changes: string[] = [];
  first.subscribeChanges(cs => changes.push('first:' + cs.map(c => c.path).join(',')));
  second.subscribeChanges(cs => changes.push('second:' + cs.map(c => c.path).join(',')));
  encounter.registerAction({
    id: 'two',
    transaction: 'atomic',
    targets: [
      { id: 'a', min: 1, max: 1 },
      { id: 'b', min: 1, max: 1 }
    ],
    stages: [
      { slot: 'a', effects: [effect(-2)] },
      { slot: 'b', effects: [effect(-3)] }
    ]
  });
  const op = encounter.submit({
    definition: 'two',
    source: 'source',
    targets: { a: ['first'], b: ['second'] },
    speed: 3,
    payload: {}
  });
  assert.equal(encounter.run(1).steps, 1);
  assert.equal(op.state, 'completed');
  assert.equal(first.read('stats.hp'), 28);
  assert.equal(second.read('stats.hp'), 27);
  assert.equal(changes.length, 2);
});
test('atomic handler response is transactional with the action, including a second-target fault', () => {
  const { encounter, source, first, second } = setup('atomic-handlers');
  for (const e of [first, second]) {
    e.add({ id: 'resist', fields: { bonus: { type: 'number', value: 1 } } });
    e.registerHandler({
      id: 'resistance',
      owner: 'resist',
      target: '@character',
      group: 'on_hit',
      order: 0,
      effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(1) }]
    });
  }
  encounter.registerAction({
    id: 'area',
    transaction: 'atomic',
    targets: [{ id: 'targets', min: 2, max: 2 }],
    stages: [
      { slot: 'targets', group: 'on_hit', effects: [effect(-5)] },
      { slot: 'targets', effects: [{ kind: 'fieldAdd', path: C('missing.hp'), value: C(1) }] }
    ]
  });
  const op = encounter.submit({
    definition: 'area',
    source: 'source',
    targets: { targets: ['first', 'second'] },
    speed: 5,
    payload: {}
  });
  assert.equal(encounter.run().status, 'error');
  assert.equal(first.read('stats.hp'), 30);
  assert.equal(second.read('stats.hp'), 30);
  assert.equal(op.state, 'failed');
});
test('atomic policies reject decision and scheduler manipulation effects', () => {
  const { encounter, source, first } = setup('atomic-guard');
  for (const effect of [
    { kind: 'decision', prompt: 'Continue?', choices: ['yes'], onChoice: { yes: [] } },
    { kind: 'cancel' },
    {
      kind: 'submit',
      definition: 'x',
      source: C('source'),
      target: C('first'),
      speed: C(1),
      payload: {}
    }
  ]) {
    assert.throws(
      () =>
        encounter.registerAction({
          id: 'invalid',
          transaction: 'atomic',
          targets: [{ id: 'one', min: 1, max: 1 }],
          stages: [{ slot: 'one', effects: [effect as any] }]
        }),
      /Atomic action cannot contain scheduler control effect/
    );
  }
  first.add({ id: 'guard', fields: {} });
  first.registerHandler({
    id: 'pause',
    owner: 'guard',
    target: '@character',
    group: 'ask',
    order: 0,
    effects: [{ kind: 'decision', prompt: 'go?', choices: ['yes'], onChoice: { yes: [] } }]
  });
  encounter.registerAction({
    id: 'handler_pauses',
    transaction: 'atomic',
    targets: [{ id: 'one', min: 1, max: 1 }],
    stages: [{ slot: 'one', group: 'ask', effects: [effect(-2)] }]
  });
  encounter.submit({
    definition: 'handler_pauses',
    source: 'source',
    targets: { one: ['first'] },
    speed: 1,
    payload: {}
  });
  assert.equal(encounter.run().status, 'error');
  assert.equal(first.read('stats.hp'), 30);
});
test('restoration rejects fabricated mid-action atomic cursor', () => {
  const { encounter, source, first } = setup('atomic-restore');
  encounter.registerAction({
    id: 'one',
    transaction: 'atomic',
    targets: [{ id: 't', min: 1, max: 1 }],
    stages: [{ slot: 't', effects: [effect(-1)] }]
  });
  encounter.submit({
    definition: 'one',
    source: 'source',
    targets: { t: ['first'] },
    speed: 1,
    payload: {}
  });
  const snapshot = JSON.parse(JSON.stringify(encounter.exportSession()));
  snapshot.operations[0].stageIndex = 1;
  const copy = setup('atomic-restore').encounter;
  copy.registerAction({
    id: 'one',
    transaction: 'atomic',
    targets: [{ id: 't', min: 1, max: 1 }],
    stages: [{ slot: 't', effects: [effect(-1)] }]
  });
  assert.throws(
    () => copy.restoreSession(snapshot),
    /Atomic action cannot restore a partial cursor/
  );
  assert.equal(copy.operations.size, 0);
});
test('atomic status differs from default sequential without changing rule state schema', () => {
  const { encounter, source, first } = setup('atomic-compat');
  encounter.registerAction({
    id: 'one',
    transaction: 'atomic',
    targets: [{ id: 't', min: 1, max: 1 }],
    stages: [{ slot: 't', effects: [effect(-1)] }]
  });
  const op = encounter.submit({
    definition: 'one',
    source: 'source',
    targets: { t: ['first'] },
    speed: 1,
    payload: {}
  });
  assert.equal(encounter.run().status, 'idle');
  assert.equal(op.state, 'completed');
  assert.equal(first.read('stats.hp'), 29);
});

test('atomic work budget rejects excess targets before mutating a character', () => {
  const encounter = new Encounter('atomic-budget', { maxAtomicWork: 3 });
  const a = actor(),
    b = actor(),
    c = actor();
  encounter.addCharacter('a', a);
  encounter.addCharacter('b', b);
  encounter.addCharacter('c', c);
  encounter.registerAction({
    id: 'blast',
    transaction: 'atomic',
    targets: [{ id: 'targets', min: 2, max: 2 }],
    stages: [{ slot: 'targets', effects: [effect(-2)] }]
  });
  encounter.submit({
    definition: 'blast',
    source: 'a',
    targets: { targets: ['b', 'c'] },
    speed: 1,
    payload: {}
  });
  const result = encounter.run();
  assert.equal(result.status, 'error');
  assert.ok(result.error?.includes('work limit'));
  assert.equal(b.read('stats.hp'), 30);
  assert.equal(c.read('stats.hp'), 30);
});
test('atomic work limit is part of a resumable encounter scheduler policy', () => {
  const e = new Encounter('policy', { maxAtomicWork: 100 });
  const a = actor();
  e.addCharacter('a', a);
  e.registerAction({
    id: 'noop',
    transaction: 'atomic',
    targets: [{ id: 'x', min: 1, max: 1 }],
    stages: []
  });
  const snapshot = e.exportSession();
  const different = new Encounter('policy', { maxAtomicWork: 101 });
  different.addCharacter('a', actor());
  different.registerAction({
    id: 'noop',
    transaction: 'atomic',
    targets: [{ id: 'x', min: 1, max: 1 }],
    stages: []
  });
  assert.throws(() => different.restoreSession(snapshot), /atomic work limit changed/);
});
