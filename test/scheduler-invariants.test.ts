import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';

function rand(seed: number) {
  let value = seed >>> 0;
  return () => (value = (Math.imul(value, 1664525) + 1013904223) >>> 0);
}
test('Speed queue agrees with independent stable sorting oracle over 250 operations', () => {
  const e = new Engine({ maxLog: 1000 });
  e.registerOperationDefinition({ id: 'noop', triggers: [], apply: [] });
  const next = rand(0x1234abcd);
  const ops: { id: string; speed: number; sequence: number }[] = [];
  for (let i = 0; i < 250; i++) {
    const speed = (next() % 31) - 15,
      id = 'test_' + i;
    e.submit({ id, definition: 'noop', source: 'a', target: 'b', speed, payload: {} });
    ops.push({ id, speed, sequence: i });
  }
  assert.equal(e.run(2000).status, 'idle');
  const actual = e.log.filter(x => x.startsWith('Completed noop ')).map(x => x.split(' ').at(-1));
  const expected = ops.sort((a, b) => b.speed - a.speed || a.sequence - b.sequence).map(x => x.id);
  assert.deepEqual(actual, expected);
});
test('condition cycles do not leak contributions, modifiers or response registrations', () => {
  const e = new Engine();
  e.add({
    id: 'stats',
    fields: { movement: { type: 'number', value: 10 }, resistance: { type: 'number', value: 0 } }
  });
  e.add({ id: 'dodge', fields: { value: { type: 'boolean', value: true } } });
  e.registerMergeGroup({ id: 'resistance', strategy: 'binary', output: 'stats.resistance' });
  e.registerCondition({
    id: 'rooted',
    contributions: [{ group: 'resistance', potency: 2 }],
    duration: { event: 'round', ticks: 1 },
    effects: [
      { kind: 'modifier', target: 'stats.movement', mode: 'add', amount: C(-2) },
      { kind: 'suppress', property: 'dodge' },
      { kind: 'handler', target: '@character', group: 'damage', order: 1, effects: [] }
    ]
  });
  for (let i = 0; i < 300; i++) {
    e.applyCondition({ id: 'condition_' + i, definition: 'rooted', source: 'event_' + i });
    assert.equal(e.read('stats.movement'), 8);
    assert.equal(e.read('stats.resistance'), 2);
    assert.equal(e.active('dodge'), false);
    assert.equal(e.advanceConditions('round').length, 1);
    assert.equal(e.read('stats.movement'), 10);
    assert.equal(e.read('stats.resistance'), 0);
    assert.equal(e.active('dodge'), true);
    assert.equal(e.modifiers.size, 0);
    assert.equal(e.handlerPlan('@character', { group: 'damage' }).length, 0);
  }
  assert.equal(e.merging.snapshot().conditions.length, 0);
  assert.equal(e.merging.snapshot().contributions.length, 0);
});
