import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';

const makeActor = () => {
  const e = new Engine();
  e.add({ id: 'stats', fields: { hp: { type: 'number', value: 30 } } });
  return e;
};

test('cross-character effect rollback after second actor commit event fails', () => {
  const attacker = makeActor(),
    defender = makeActor(),
    encounter = new Encounter('atomic');
  encounter.addCharacter('attacker', attacker);
  encounter.addCharacter('defender', defender);
  attacker.registerEvent({
    id: 'fail',
    triggers: [{ kind: 'field', path: 'stats.hp', test: 'decreased' }],
    actions: [{ kind: 'set', path: 'missing.value', value: C(5) }]
  });
  let sourceNotifications = 0,
    targetNotifications = 0;
  attacker.subscribeChanges(() => sourceNotifications++);
  defender.subscribeChanges(() => targetNotifications++);
  encounter.registerAction({
    id: 'dual_hit',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [
      {
        slot: 'victim',
        effects: [
          { kind: 'fieldAdd', path: C('stats.hp'), value: C(-2), actor: 'target' },
          { kind: 'fieldAdd', path: C('stats.hp'), value: C(-1), actor: 'source' }
        ]
      }
    ]
  });
  encounter.submit({
    definition: 'dual_hit',
    source: 'attacker',
    targets: { victim: ['defender'] },
    speed: 5,
    payload: {}
  });
  const outcome = encounter.run();
  assert.equal(outcome.status, 'error');
  assert.equal(attacker.read('stats.hp'), 30);
  assert.equal(defender.read('stats.hp'), 30);
  assert.equal(sourceNotifications, 0);
  assert.equal(targetNotifications, 0);
});
test('successful coordinated changes notify both actors and retain effects', () => {
  const attacker = makeActor(),
    defender = makeActor(),
    encounter = new Encounter('atomic-success');
  encounter.addCharacter('attacker', attacker);
  encounter.addCharacter('defender', defender);
  let sourceNotifications = 0,
    targetNotifications = 0;
  attacker.subscribeChanges(() => sourceNotifications++);
  defender.subscribeChanges(() => targetNotifications++);
  encounter.registerAction({
    id: 'dual_hit',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [
      {
        slot: 'victim',
        effects: [
          { kind: 'fieldAdd', path: C('stats.hp'), value: C(-2), actor: 'target' },
          { kind: 'fieldAdd', path: C('stats.hp'), value: C(-1), actor: 'source' }
        ]
      }
    ]
  });
  encounter.submit({
    definition: 'dual_hit',
    source: 'attacker',
    targets: { victim: ['defender'] },
    speed: 5,
    payload: {}
  });
  assert.equal(encounter.run().status, 'idle');
  assert.equal(attacker.read('stats.hp'), 29);
  assert.equal(defender.read('stats.hp'), 28);
  assert.ok(sourceNotifications > 0);
  assert.ok(targetNotifications > 0);
});
