import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { BinaryHeap } from '../src/heap.js';

type Entry = { id: number; speed: number; sequence: number };
const above = (a: Entry, b: Entry) =>
  a.speed > b.speed || (a.speed === b.speed && a.sequence < b.sequence);
const expected = (items: Map<number, Entry>) =>
  [...items.values()].sort((a, b) => b.speed - a.speed || a.sequence - b.sequence)[0];

test('indexed heap preserves ordering during deterministic random push, pop, cancel and priority revisions', () => {
  let seed = 0x1a2b3c4d;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const heap = new BinaryHeap<Entry>(above);
  const items = new Map<number, Entry>();
  let nextId = 0;
  for (let step = 0; step < 15000; step++) {
    const choice = next() % 100;
    if (choice < 38 || items.size === 0) {
      const id = nextId++;
      const entry = { id, sequence: id, speed: (next() % 51) - 25 };
      heap.push(entry);
      items.set(id, entry);
    } else if (choice < 63) {
      const entries = [...items.values()];
      const entry = entries[next() % entries.length];
      assert.equal(heap.remove(entry), true, 'cancellation step=' + step);
      items.delete(entry.id);
      assert.equal(heap.remove(entry), false, 'duplicate cancel step=' + step);
    } else if (choice < 86) {
      const entries = [...items.values()];
      const entry = entries[next() % entries.length];
      assert.equal(heap.remove(entry), true, 'revision remove step=' + step);
      entry.speed = (next() % 51) - 25;
      heap.push(entry);
    } else {
      const winner = expected(items)!;
      assert.equal(heap.pop(), winner, 'highest priority step=' + step);
      items.delete(winner.id);
    }
    assert.equal(heap.size, items.size, 'heap size step=' + step);
    assert.equal(heap.peek(), expected(items), 'oracle priority step=' + step);
  }
  while (items.size) {
    const winner = expected(items)!;
    assert.equal(heap.pop(), winner);
    items.delete(winner.id);
  }
  assert.equal(heap.pop(), undefined);
  assert.equal(heap.peek(), undefined);
  assert.equal(heap.size, 0);
});

test('clear releases positional index and a previously removed entry can be reused', () => {
  const heap = new BinaryHeap<Entry>(above);
  const a = { id: 1, sequence: 1, speed: 2 },
    b = { id: 2, sequence: 2, speed: 5 };
  heap.push(a);
  heap.push(b);
  assert.throws(() => heap.push(a), /Duplicate operation heap entry/);
  heap.clear();
  assert.equal(heap.size, 0);
  assert.equal(heap.remove(a), false);
  heap.push(a);
  heap.push(b);
  assert.equal(heap.pop(), b);
  assert.equal(heap.pop(), a);
  assert.equal(heap.remove(b), false);
});

test('standalone Engine operation revisions and cancellations retain stable Speed ordering', async () => {
  const { Engine } = await import('../src/engine.js');
  const engine = new Engine({ maxLog: 3000 });
  engine.registerOperationDefinition({ id: 'noop', triggers: [], apply: [] });
  let seed = 0x377c0b;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const expected = new Map<string, { id: string; speed: number; sequence: number }>();
  for (let i = 0; i < 600; i++) {
    const id = 'op_test_' + i,
      speed = (next() % 31) - 15;
    engine.submit({ id, definition: 'noop', source: 'a', target: 'b', speed, payload: {} });
    expected.set(id, { id, speed, sequence: i });
  }
  for (let i = 0; i < 900; i++) {
    const id = 'op_test_' + (next() % 600);
    const row = expected.get(id);
    if (!row) {
      continue;
    }
    if (i % 9 === 0) {
      engine.cancelOperation(id);
      expected.delete(id);
    } else {
      row.speed = (next() % 31) - 15;
      engine.reviseOperation(id, { speed: row.speed });
    }
  }
  assert.equal(engine.run(5000).status, 'idle');
  const observed = engine.log
    .filter(x => x.startsWith('Completed noop '))
    .map(x => x.split(' ').at(-1));
  const order = [...expected.values()]
    .sort((a, b) => b.speed - a.speed || a.sequence - b.sequence)
    .map(x => x.id);
  assert.deepEqual(observed, order);
});

test('Encounter revisions and cancellations retain stable Speed ordering', async () => {
  const { Engine } = await import('../src/engine.js');
  const { Encounter } = await import('../src/encounter.js');
  const actor = new Engine();
  actor.add({ id: 'hp', fields: { value: { type: 'number', value: 1 } } });
  const encounter = new Encounter('indexed-heap-order', { maxLog: 3000 });
  encounter.addCharacter('actor', actor);
  encounter.registerAction({
    id: 'noop',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', effects: [] }]
  });
  let seed = 0x6f3443;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const expected = new Map<string, { id: string; speed: number; sequence: number }>();
  for (let i = 0; i < 300; i++) {
    const id = 'enc_test_' + i,
      speed = (next() % 31) - 15;
    encounter.submit({
      id,
      definition: 'noop',
      source: 'actor',
      targets: { to: ['actor'] },
      speed,
      payload: {}
    });
    expected.set(id, { id, speed, sequence: i });
  }
  for (let i = 0; i < 500; i++) {
    const id = 'enc_test_' + (next() % 300);
    const row = expected.get(id);
    if (!row) {
      continue;
    }
    if (i % 11 === 0) {
      encounter.cancel(id);
      expected.delete(id);
    } else {
      row.speed = (next() % 31) - 15;
      encounter.revise(id, { speed: row.speed });
    }
  }
  assert.equal(encounter.run(5000).status, 'idle');
  const observed = encounter.log
    .filter(x => x.startsWith('Completed noop '))
    .map(x => x.split(' ').at(-1));
  const order = [...expected.values()]
    .sort((a, b) => b.speed - a.speed || a.sequence - b.sequence)
    .map(x => x.id);
  assert.deepEqual(observed, order);
});
