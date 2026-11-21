import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, E, R } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';

function character() {
  const e = new Engine();
  e.add({
    id: 'heat',
    fields: {
      potency: { type: 'number', value: 0 },
      double: { type: 'number', formula: E('mul', R('heat.potency'), C(2)) }
    }
  });
  e.add({ id: 'ring', fields: { value: { type: 'number', value: 1 } } });
  e.add({ id: 'armor', fields: { value: { type: 'number', value: 1 } } });
  e.registerMergeGroup({ id: 'heat_resistance', output: 'heat.potency', strategy: 'binary' });
  return e;
}
test('property contributions merge II + II -> III; removing ring retains armor', () => {
  const e = character();
  e.addMergeContribution({ id: 'r', source: 'ring', group: 'heat_resistance', potency: 2 });
  e.addMergeContribution({ id: 'a', source: 'armor', group: 'heat_resistance', potency: 2 });
  assert.equal(e.read('heat.potency'), 3);
  assert.equal(e.read('heat.double'), 6);
  e.activate('ring', false);
  assert.equal(e.read('heat.potency'), 2);
  e.activate('ring', true);
  assert.equal(e.read('heat.potency'), 3);
  e.remove('ring');
  assert.equal(e.read('heat.potency'), 2);
  assert.equal(e.merging.getContribution('r'), undefined);
});
test('conditional sources merge with permanent sources and expire independently', () => {
  const e = character();
  e.addMergeContribution({ id: 'r', source: 'ring', group: 'heat_resistance', potency: 3 });
  e.registerCondition({
    id: 'heat_ward',
    contributions: [{ group: 'heat_resistance', potency: 2 }],
    duration: { event: 'turn_end', ticks: 2 }
  });
  e.applyCondition({ id: 'spell1', definition: 'heat_ward', source: 'spell' });
  e.applyCondition({ id: 'spell2', definition: 'heat_ward', source: 'trap' });
  assert.equal(e.read('heat.potency'), 4); // II + II + III -> IV
  e.advanceConditions('turn_end');
  assert.equal(e.read('heat.potency'), 4);
  e.removeCondition('spell1');
  assert.equal(e.read('heat.potency'), 3);
  e.advanceConditions('turn_end');
  assert.equal(e.read('heat.potency'), 3);
  assert.equal(e.merging.getCondition('spell2'), undefined);
});
test('operation can apply and advance lightweight condition', () => {
  const e = character();
  e.registerCondition({
    id: 'ward',
    contributions: [{ group: 'heat_resistance', potency: 2 }],
    duration: { event: 'round', ticks: 1 }
  });
  e.registerOperationDefinition({
    id: 'cast_ward',
    triggers: [],
    apply: [{ kind: 'applyCondition', definition: 'ward', id: C('ward_instance') }]
  });
  e.submit({ definition: 'cast_ward', source: 'ring', target: 'armor', speed: 5, payload: {} });
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('heat.potency'), 2);
  e.registerOperationDefinition({
    id: 'next_round',
    triggers: [],
    apply: [{ kind: 'tickConditions', event: C('round') }]
  });
  e.submit({ definition: 'next_round', source: 'ring', target: 'armor', speed: 5, payload: {} });
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('heat.potency'), 0);
});
test('save/load keeps conditions, independent sources, and remaining timers', () => {
  const e = character();
  e.registerCondition({
    id: 'ward',
    contributions: [{ group: 'heat_resistance', potency: 2 }],
    duration: { event: 'turn_end', ticks: 3 }
  });
  e.applyCondition({ id: 'x', definition: 'ward', source: 'fire' });
  e.advanceConditions('turn_end');
  const saved = JSON.parse(JSON.stringify(e.exportGame()));
  const loaded = Engine.fromGame(saved);
  assert.equal(loaded.read('heat.potency'), 2);
  assert.equal(loaded.merging.getCondition('x')?.remaining, 2);
  loaded.advanceConditions('turn_end');
  loaded.advanceConditions('turn_end');
  assert.equal(loaded.read('heat.potency'), 0);
});
test('invalid condition registration does not leave partial state', () => {
  const e = character();
  assert.throws(() =>
    e.registerCondition({ id: 'invalid', contributions: [{ group: 'absent', potency: 2 }] })
  );
  assert.equal(e.read('heat.potency'), 0);
});
test('encounter action condition effect applies to target actor only', () => {
  const source = character(),
    target = character(),
    encounter = new Encounter('test');
  encounter.addCharacter('a', source);
  encounter.addCharacter('b', target);
  target.registerCondition({
    id: 'ward',
    contributions: [{ group: 'heat_resistance', potency: 2 }],
    duration: { event: 'round', ticks: 1 }
  });
  encounter.registerAction({
    id: 'protect',
    targets: [{ id: 'beneficiary', min: 1, max: 1 }],
    stages: [
      {
        slot: 'beneficiary',
        effects: [{ kind: 'applyCondition', definition: 'ward', id: C('ward_by_a') }]
      }
    ]
  });
  encounter.submit({
    definition: 'protect',
    source: 'a',
    targets: { beneficiary: ['b'] },
    speed: 3,
    payload: {}
  });
  assert.equal(encounter.run().status, 'idle');
  assert.equal(target.read('heat.potency'), 2);
  assert.equal(source.read('heat.potency'), 0);
});
