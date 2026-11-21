import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';

function actor(hp = 20) {
  const e = new Engine();
  e.add({ id: 'stats', fields: { hp: { type: 'number', value: hp } } });
  return e;
}
function world() {
  const e = new Encounter('world-test');
  const mage = actor(),
    goblin = actor();
  e.addCharacter('mage', mage);
  e.addCharacter('goblin', goblin);
  e.registerAction({
    id: 'strike',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [
      {
        slot: 'victim',
        group: 'damage',
        effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-1) }]
      }
    ]
  });
  e.registerAction({
    id: 'counter',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [{ slot: 'victim', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-3) }] }]
  });
  return { e, mage, goblin };
}
test('target character event submits counterattack into Encounter queue and preempts original action', () => {
  const { e, mage, goblin } = world();
  goblin.registerEvent({
    id: 'on_hurt',
    triggers: [{ kind: 'field', path: 'stats.hp', test: 'decreased' }],
    actions: [
      {
        kind: 'operation',
        input: { definition: 'counter', source: 'goblin', target: 'mage', speed: 8, payload: {} }
      }
    ]
  });
  e.submit({
    definition: 'strike',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 5,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(mage.read('stats.hp'), 17);
  assert.equal(goblin.read('stats.hp'), 19);
  const counter = e.log.findIndex(x => x.startsWith('Completed counter '));
  const strike = e.log.findIndex(x => x.startsWith('Completed strike '));
  assert.ok(counter >= 0 && strike > counter, 'counter must finish before strike resumes');
  assert.equal(goblin.pendingOperations, 0, 'no local actor queue');
  assert.equal(mage.pendingOperations, 0);
});
test('character command refuses to bypass Encounter queue while attached', () => {
  const { e, goblin } = world();
  assert.throws(
    () =>
      goblin.submit({
        definition: 'counter',
        source: 'goblin',
        target: 'mage',
        speed: 1,
        payload: {}
      }),
    /Encounter/
  );
  assert.throws(() => goblin.run(), /Encounter.run/);
  assert.throws(
    () =>
      goblin.command({
        kind: 'operation',
        input: { definition: 'counter', source: 'mage', target: 'goblin', speed: 2, payload: {} }
      }),
    /source must match/
  );
  assert.equal(e.operations.size, 0);
});
test('failed event action rolls back child operation submission from shared queue', () => {
  const { e, goblin } = world();
  goblin.registerEvent({
    id: 'failing_hurt',
    triggers: [{ kind: 'field', path: 'stats.hp', test: 'decreased' }],
    actions: [
      {
        kind: 'operation',
        input: { definition: 'counter', source: 'goblin', target: 'mage', speed: 8, payload: {} }
      },
      { kind: 'set', path: 'does_not_exist.value', value: C(1) }
    ]
  });
  assert.throws(() => goblin.set('stats.hp', 19), /Missing property/);
  assert.equal(goblin.read('stats.hp'), 20);
  assert.equal(e.operations.size, 0);
  assert.equal(e.run().status, 'idle');
});
test('setup barrier applies to character-originated queued operations as well', () => {
  const { e, goblin } = world();
  const pending = e.begin({
    definition: 'counter',
    source: 'goblin',
    targets: { victim: ['mage'] },
    speed: 1,
    payload: {}
  });
  goblin.command({
    kind: 'operation',
    input: { definition: 'counter', source: 'goblin', target: 'mage', speed: 8, payload: {} }
  });
  assert.equal(e.run().status, 'setup');
  assert.equal(e.actor('mage').read('stats.hp'), 20);
  e.seal(pending.id);
  assert.equal(e.run().status, 'idle');
  assert.equal(e.actor('mage').read('stats.hp'), 14);
});
test('removing actor unbinds its queue and permits local actions again', () => {
  const { e, goblin } = world();
  e.removeCharacter('goblin');
  goblin.registerOperationDefinition({ id: 'solo', triggers: [], apply: [] });
  goblin.submit({ definition: 'solo', source: 'stats', target: 'stats', speed: 1, payload: {} });
  assert.equal(goblin.run().status, 'idle');
});
