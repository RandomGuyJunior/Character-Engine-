import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';

function actor() {
  const engine = new Engine();
  engine.add({
    id: 'stats',
    fields: {
      hp: { type: 'number', value: 20 },
      ready: { type: 'boolean', value: false }
    }
  });
  return engine;
}
function scenario() {
  const encounter = new Encounter('eligibility');
  const mage = actor(),
    goblin = actor();
  encounter.addCharacter('mage', mage);
  encounter.addCharacter('goblin', goblin);
  encounter.registerAction({
    id: 'guarded_strike',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    queueWhen: { source: 'stats.ready' },
    stages: [{ slot: 'victim', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-4) }] }]
  });
  encounter.registerAction({
    id: 'open_gate',
    targets: [{ id: 'beneficiary', min: 1, max: 1 }],
    stages: [
      {
        slot: 'beneficiary',
        effects: [{ kind: 'fieldSet', path: C('stats.ready'), value: C(true) }]
      }
    ]
  });
  return { encounter, mage, goblin };
}
test('all blocked operations are preserved and can resume after external state change', () => {
  const { encounter, mage, goblin } = scenario();
  const op = encounter.submit({
    definition: 'guarded_strike',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 9,
    payload: {}
  });
  assert.equal(encounter.run().status, 'blocked');
  assert.equal(encounter.operations.get(op.id)?.state, 'ready');
  assert.equal(goblin.read('stats.hp'), 20);
  mage.set('stats.ready', true);
  assert.equal(encounter.run().status, 'idle');
  assert.equal(goblin.read('stats.hp'), 16);
});
test('lower-Speed operation makes a blocked higher-Speed operation eligible and is preempted', () => {
  const { encounter, mage, goblin } = scenario();
  encounter.submit({
    definition: 'guarded_strike',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 9,
    payload: {}
  });
  encounter.submit({
    definition: 'open_gate',
    source: 'mage',
    targets: { beneficiary: ['mage'] },
    speed: 2,
    payload: {}
  });
  assert.equal(encounter.run().status, 'idle');
  assert.equal(mage.read('stats.ready'), true);
  assert.equal(goblin.read('stats.hp'), 16);
  const high = encounter.log.findIndex(x => x.startsWith('Completed guarded_strike'));
  const low = encounter.log.findIndex(x => x.startsWith('Completed open_gate'));
  assert.ok(high >= 0 && low >= 0 && high < low, 'newly eligible higher Speed must preempt');
});
test('queued eligibility predicate survives encounter save and restore', () => {
  const first = scenario();
  const op = first.encounter.submit({
    definition: 'guarded_strike',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 4,
    payload: {}
  });
  assert.equal(first.encounter.run().status, 'blocked');
  const saved = JSON.parse(JSON.stringify(first.encounter.exportSession()));
  const second = scenario();
  second.encounter.restoreSession(saved);
  assert.equal(second.encounter.operations.get(op.id)?.state, 'ready');
  assert.equal(second.encounter.run().status, 'blocked');
  second.mage.set('stats.ready', true);
  assert.equal(second.encounter.run().status, 'idle');
  assert.equal(second.goblin.read('stats.hp'), 16);
});
test('non-eligible high-Speed operation does not starve lower-Speed eligible work', () => {
  const { encounter, mage, goblin } = scenario();
  encounter.submit({
    definition: 'guarded_strike',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 100,
    payload: {}
  });
  encounter.registerAction({
    id: 'other',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [{ slot: 'victim', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-1) }] }]
  });
  encounter.submit({
    definition: 'other',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 1,
    payload: {}
  });
  assert.equal(encounter.run().status, 'blocked');
  assert.equal(goblin.read('stats.hp'), 19);
  assert.equal(mage.read('stats.ready'), false);
  assert.equal(encounter.operations.size, 1);
});

test('newly submitted blocked high-Speed reaction preempts after a later handler unlocks it', () => {
  const encounter = new Encounter('dynamic-reactive-priority', { retainCompletedOperations: true });
  const mage = actor(),
    goblin = actor();
  mage.add({ id: 'reactionOwner', fields: { value: { type: 'number', value: 0 } } });
  mage.registerHandler({
    id: 'create-blocked',
    owner: 'reactionOwner',
    target: '@character',
    group: 'react',
    order: 1,
    effects: [
      {
        kind: 'submit',
        definition: 'guarded_strike',
        source: { actor: 'source' },
        target: { actor: 'target' },
        speed: C(10),
        payload: {}
      }
    ]
  });
  mage.registerHandler({
    id: 'unlock',
    owner: 'reactionOwner',
    target: '@character',
    group: 'react',
    order: 2,
    effects: [{ kind: 'fieldSet', actor: 'source', path: C('stats.ready'), value: C(true) }]
  });
  mage.registerHandler({
    id: 'followup',
    owner: 'reactionOwner',
    target: '@character',
    group: 'react',
    order: 3,
    effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-1) }]
  });
  encounter.addCharacter('mage', mage);
  encounter.addCharacter('goblin', goblin);
  encounter.registerAction({
    id: 'parent',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [{ slot: 'victim', group: 'react', effects: [] }]
  });
  encounter.registerAction({
    id: 'guarded_strike',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    queueWhen: { source: 'stats.ready' },
    stages: [{ slot: 'victim', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-4) }] }]
  });
  encounter.submit({
    definition: 'parent',
    source: 'mage',
    targets: { victim: ['mage'] },
    speed: 5,
    payload: {}
  });
  // First handler submits the faster but still-blocked reaction.
  // Second handler unlocks it; the reaction must then interrupt before followup.
  assert.equal(encounter.run(3).status, 'limit');
  assert.equal(
    mage.read('stats.hp'),
    16,
    'newly eligible reaction executes before the parent followup'
  );
  assert.equal(encounter.run().status, 'idle');
  assert.equal(mage.read('stats.hp'), 15);
  const child = encounter.log.findIndex(line => line.startsWith('Completed guarded_strike'));
  const parent = encounter.log.findIndex(line => line.startsWith('Completed parent'));
  assert.ok(child >= 0 && parent >= 0 && child < parent);
});
