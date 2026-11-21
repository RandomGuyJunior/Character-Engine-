import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';

function setup() {
  const e = new Engine();
  for (const id of ['caster', 'defender', 'dodge']) {
    e.add({ id, fields: { value: { type: 'number', value: 1 } } });
  }
  e.add({
    id: 'stats',
    fields: { movement: { type: 'number', value: 8 }, defense: { type: 'number', value: 4 } }
  });
  e.add({ id: 'heat', fields: { potency: { type: 'number', value: 0 } } });
  e.registerMergeGroup({ id: 'heat_resistance', output: 'heat.potency', strategy: 'binary' });
  e.registerCondition({
    id: 'frostbound',
    contributions: [{ group: 'heat_resistance', potency: 2 }],
    duration: { event: 'turn_end', ticks: 2 },
    effects: [
      { kind: 'modifier', owner: 'caster', target: 'stats.movement', mode: 'add', amount: C(-2) },
      { kind: 'suppress', property: 'dodge' },
      {
        kind: 'handler',
        owner: 'caster',
        target: '@character',
        group: 'damage',
        order: 5,
        effects: [{ kind: 'payloadSet', key: 'frostbound', value: C(true) }]
      }
    ]
  });
  return e;
}
test('condition owns modifier, suppression, handler, and removes all at expiration', () => {
  const e = setup();
  e.applyCondition({ id: 'f1', source: 'spell', definition: 'frostbound' });
  assert.equal(e.read('stats.movement'), 6);
  assert.equal(e.active('dodge'), false);
  assert.equal(e.handlerPlan('@character', { group: 'damage' }).length, 1);
  assert.equal(e.read('heat.potency'), 2);
  assert.deepEqual(e.advanceConditions('turn_end'), []);
  assert.deepEqual(e.advanceConditions('turn_end'), ['f1']);
  assert.equal(e.read('stats.movement'), 8);
  assert.equal(e.active('dodge'), true);
  assert.equal(e.handlerPlan('@character', { group: 'damage' }).length, 0);
  assert.equal(e.read('heat.potency'), 0);
  assert.equal(e.modifiers.size, 0);
});
test('two independent conditions suppress one ability until both are removed', () => {
  const e = setup();
  e.applyCondition({ id: 'f1', source: 'a', definition: 'frostbound' });
  e.applyCondition({ id: 'f2', source: 'b', definition: 'frostbound' });
  assert.equal(e.read('stats.movement'), 4);
  assert.equal(e.read('heat.potency'), 3);
  e.removeCondition('f1');
  assert.equal(e.active('dodge'), false);
  assert.equal(e.read('stats.movement'), 6);
  assert.equal(e.read('heat.potency'), 2);
  e.removeCondition('f2');
  assert.equal(e.active('dodge'), true);
  assert.equal(e.read('stats.movement'), 8);
  assert.equal(e.handlerPlan('@character', { group: 'damage' }).length, 0);
});
test('suppressed condition removes only its own registrations without pausing duration', () => {
  const e = setup();
  e.applyCondition({ id: 'f1', definition: 'frostbound', source: 'spell' });
  e.setConditionActive('f1', false);
  assert.equal(e.read('stats.movement'), 8);
  assert.equal(e.active('dodge'), true);
  assert.equal(e.read('heat.potency'), 0);
  e.advanceConditions('turn_end');
  assert.equal(e.merging.getCondition('f1')?.remaining, 1);
  e.setConditionActive('f1', true);
  assert.equal(e.read('stats.movement'), 6);
  e.advanceConditions('turn_end');
  assert.equal(e.merging.getCondition('f1'), undefined);
  assert.equal(e.modifiers.size, 0);
});
test('condition-owned effects are rebuilt once after game snapshot restore', () => {
  const e = setup();
  e.applyCondition({ id: 'f1', definition: 'frostbound', source: 'spell' });
  e.advanceConditions('turn_end');
  const saved = JSON.parse(JSON.stringify(e.exportGame()));
  const restored = Engine.fromGame(saved);
  assert.equal(restored.read('stats.movement'), 6);
  assert.equal(restored.active('dodge'), false);
  assert.equal(restored.handlerPlan('@character', { group: 'damage' }).length, 1);
  restored.advanceConditions('turn_end');
  assert.equal(restored.read('stats.movement'), 8);
  assert.equal(restored.active('dodge'), true);
  assert.equal(restored.modifiers.size, 0);
});
test('engine merge output is writable only through merging', () => {
  const e = setup();
  e.applyCondition({ id: 'f1', definition: 'frostbound', source: 'spell' });
  assert.throws(() => e.set('heat.potency', 9), /Merge output/);
  assert.throws(() => e.removeField('heat', 'potency'), /merge output/i);
  assert.equal(e.read('heat.potency'), 2);
});
test('invalid condition effects reject the definition without partial registration', () => {
  const e = setup();
  assert.throws(
    () =>
      e.registerCondition({
        id: 'bad',
        contributions: [],
        effects: [
          { kind: 'modifier', owner: 'caster', target: 'missing.value', mode: 'add', amount: C(1) }
        ]
      }),
    /Missing property/
  );
  assert.equal(e.merging.definition('bad'), undefined);
});
test('randomized source contributions match independent binary oracle over 5000 mutations', () => {
  const e = setup();
  const records = new Map<string, number>();
  let seed = 0x7a19b2c3;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  for (let n = 0; n < 5000; n++) {
    const id = 'source_' + (random() % 120);
    const current = records.get(id);
    if (current !== undefined && random() % 3 !== 0) {
      e.removeMergeContribution(id);
      records.delete(id);
    } else if (current === undefined) {
      const p = 1 + (random() % 15);
      e.addMergeContribution({ id, source: 'caster', group: 'heat_resistance', potency: p });
      records.set(id, p);
    }
    const weights = [...records.values()].reduce((sum, p) => sum + 2 ** (p - 1), 0);
    const expected = weights === 0 ? 0 : Math.floor(Math.log2(weights)) + 1;
    assert.equal(e.read('heat.potency'), expected, 'seed=0x7a19b2c3 iteration ' + n);
  }
  for (const id of records.keys()) {
    e.removeMergeContribution(id);
  }
  assert.equal(e.read('heat.potency'), 0);
});

test('temporary condition registrations work without any property owner', () => {
  const e = new Engine();
  e.add({ id: 'stats', fields: { move: { type: 'number', value: 10 } } });
  e.add({ id: 'dodge', fields: { value: { type: 'boolean', value: true } } });
  e.registerCondition({
    id: 'rooted',
    contributions: [],
    duration: { event: 'round', ticks: 2 },
    effects: [
      { kind: 'modifier', target: 'stats.move', mode: 'add', amount: C(-3) },
      { kind: 'suppress', property: 'dodge' },
      {
        kind: 'handler',
        target: '@character',
        group: 'movement',
        order: 5,
        effects: [{ kind: 'payloadSet', key: 'stopped', value: C(true) }]
      }
    ]
  });
  e.applyCondition({ id: 'root_1', definition: 'rooted', source: 'operation_1' });
  assert.equal(e.read('stats.move'), 7);
  assert.equal(e.active('dodge'), false);
  assert.equal(e.handlerPlan('@character', { group: 'movement' }).length, 1);
  e.advanceConditions('round');
  e.advanceConditions('round');
  assert.equal(e.read('stats.move'), 10);
  assert.equal(e.active('dodge'), true);
  assert.equal(e.handlerPlan('@character', { group: 'movement' }).length, 0);
});
test('transaction rollback removes condition registrations and restores output', () => {
  const e = setup();
  const before = JSON.stringify(e.exportCharacter());
  assert.throws(
    () =>
      e.transaction(() => {
        e.applyCondition({ id: 'rollback', definition: 'frostbound', source: 'spell' });
        assert.equal(e.read('stats.movement'), 6);
        throw Error('cancel transaction');
      }),
    /cancel transaction/
  );
  assert.equal(e.merging.getCondition('rollback'), undefined);
  assert.equal(e.read('stats.movement'), 8);
  assert.equal(e.active('dodge'), true);
  assert.equal(e.modifiers.size, 0);
  assert.equal(e.handlerPlan('@character', { group: 'damage' }).length, 0);
  assert.equal(JSON.stringify(e.exportCharacter()), before);
});
