import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../src/engine.js';
import type { Expr } from '../src/types.js';
const C = (value: number | string | boolean): Expr => ({ const: value });
const R = (ref: string): Expr => ({ ref });

function build() {
  const e = new Engine({ retainCompletedOperations: true, maxLog: 0 });
  e.add({ id: 'actor', fields: { hp: { type: 'number', value: 20 } } });
  e.add({
    id: 'ability',
    parent: 'actor',
    fields: { bonus: { type: 'number', value: 3 }, equipped: { type: 'boolean', value: true } }
  });
  e.add({ id: 'armor', fields: { defense: { type: 'number', value: 5 } } });
  e.addModifier({
    id: 'boost',
    source: 'ability',
    target: 'armor.defense',
    mode: 'add',
    amount: R('ability.bonus')
  });
  e.registerEvent({ id: 'damage', triggers: [{ kind: 'manual' }], actions: [] });
  e.registerEventHandler({
    id: 'eh',
    owner: 'ability',
    event: 'damage',
    actions: [{ kind: 'add', path: 'actor.hp', value: C(1) }]
  });
  e.registerOperationDefinition({
    id: 'hit',
    triggers: [{ on: 'target', group: 'damage' }],
    apply: []
  });
  e.registerHandler({
    id: 'rh',
    owner: 'ability',
    target: 'actor',
    group: 'damage',
    order: 0,
    effects: [{ kind: 'fieldAdd', path: C('actor.hp'), value: C(2) }]
  });
  return e;
}

test('failed property removal fully restores field graph, owner registrations, hierarchy, and computed value', () => {
  const e = build();
  assert.equal(e.read('armor.defense'), 8);
  assert.throws(
    () =>
      e.transaction(() => {
        e.remove('ability');
        throw Error('abort');
      }),
    /abort/
  );
  assert.equal(e.require('ability').parent, 'actor');
  assert.deepEqual([...e.require('actor').children], ['ability']);
  assert.equal(e.read('armor.defense'), 8);
  assert.equal(e.handlers.has('rh'), true);
  assert.equal(e.eventHandlers.has('eh'), true);
  assert.equal(e.modifiers.has('boost'), true);
  e.fireEvent('damage');
  assert.equal(e.read('actor.hp'), 21);
  e.submit({ definition: 'hit', source: 'actor', target: 'actor', speed: 1, payload: {} });
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('actor.hp'), 23);
});

test('failed subtree removal restores property chain and related rules', () => {
  const e = build();
  e.add({ id: 'leaf', parent: 'ability', fields: { value: { type: 'number', value: 4 } } });
  assert.throws(
    () =>
      e.transaction(() => {
        e.removeSubtree('ability');
        throw Error('abort');
      }),
    /abort/
  );
  assert.equal(e.read('leaf.value'), 4);
  assert.equal(e.require('leaf').parent, 'ability');
  assert.deepEqual([...e.require('ability').children], ['leaf']);
  assert.equal(e.read('armor.defense'), 8);
});

test('undo of handler removals preserves earlier equal-order sequence', () => {
  const e = new Engine();
  e.add({ id: 'a', fields: { v: { type: 'number', value: 1 } } });
  e.add({ id: 'b', fields: { v: { type: 'number', value: 1 } } });
  e.registerHandler({ id: 'first', owner: 'a', target: 'a', group: 'g', order: 0, effects: [] });
  e.registerHandler({ id: 'second', owner: 'b', target: 'a', group: 'g', order: 0, effects: [] });
  assert.deepEqual(e.groups.get('a')?.get('g'), ['first', 'second']);
  assert.throws(
    () =>
      e.transaction(() => {
        e.unregisterHandler('first');
        e.unregisterHandler('second');
        throw Error('stop');
      }),
    /stop/
  );
  assert.deepEqual(e.groups.get('a')?.get('g'), ['first', 'second']);
});

test('external nested formula AST mutation cannot silently corrupt installed graph', () => {
  const e = new Engine();
  e.add({ id: 'a', fields: { value: { type: 'number', value: 2 } } });
  const formula: Expr = { op: 'add', args: [R('a.value'), C(1)] };
  e.add({ id: 'b', fields: { value: { type: 'number', formula } } });
  assert.equal(e.read('b.value'), 3);
  if ('op' in formula) {
    formula.args[1] = { const: 100 };
  }
  e.set('a.value', 3);
  assert.equal(e.read('b.value'), 4);
});

test('field indexes track independent dirty buckets across activation and rollback', () => {
  const e = new Engine();
  for (let i = 0; i < 120; i++) {
    e.add({
      id: `item${i}`,
      metadata: { category: 'item' },
      fields: {
        equipped: { type: 'boolean', value: i % 2 === 0 },
        container: { type: 'string', value: i % 3 === 0 ? 'hand' : 'bag' },
        weight: { type: 'number', value: i }
      }
    });
  }
  const equipped = { where: { category: 'item' }, fields: { equipped: true } };
  const inHand = { where: { category: 'item' }, fields: { container: 'hand' } };
  assert.equal(e.select(equipped).length, 60);
  assert.equal(e.select(inHand).length, 40);
  assert.throws(
    () =>
      e.transaction(() => {
        e.set('item1.equipped', true);
        e.set('item2.container', 'hand');
        e.activate('item0', false);
        throw Error('stop');
      }),
    /stop/
  );
  assert.equal(e.select(equipped).length, 60);
  assert.equal(e.select(inHand).length, 40);
  e.set('item1.equipped', true);
  assert.equal(e.select(equipped).length, 61);
  e.set('item2.container', 'hand');
  assert.equal(e.select(inHand).length, 41);
});

test('registration rollback removes newly registered choice and handler', () => {
  const e = build();
  assert.throws(
    () =>
      e.transaction(() => {
        e.registerChoice({ id: 'optional', options: [] });
        e.registerEventHandler({ id: 'another', owner: 'ability', event: 'damage', actions: [] });
        e.registerHandler({
          id: 'anotherHandler',
          owner: 'ability',
          target: 'actor',
          group: 'damage',
          order: 2,
          effects: []
        });
        throw Error('rollback');
      }),
    /rollback/
  );
  assert.equal(e.choices.has('optional'), false);
  assert.equal(e.eventHandlers.has('another'), false);
  assert.equal(e.handlers.has('anotherHandler'), false);
});

test('reverse-ordered deep hierarchy adds linearly, preserving parents and detecting cycles', () => {
  const e = new Engine();
  const n = 2000;
  const specs = Array.from({ length: n }, (_, i) => ({
    id: `deep${i}`,
    parent: i ? `deep${i - 1}` : undefined,
    fields: { n: { type: 'number' as const, value: i } }
  })).reverse();
  e.addMany(specs);
  assert.equal(e.properties.size, n);
  assert.equal(e.require('deep1999').parent, 'deep1998');
  assert.equal(e.read('deep1999.n'), 1999);
  assert.throws(
    () =>
      e.addMany([
        { id: 'loop1', parent: 'loop2', fields: { n: { type: 'number', value: 1 } } },
        { id: 'loop2', parent: 'loop1', fields: { n: { type: 'number', value: 1 } } }
      ]),
    /Cycle/
  );
  assert.equal(e.properties.has('loop1'), false);
});

test('incremental math agrees with independently evaluated DAG through many changes', () => {
  const n = 105,
    e = new Engine({ maxLog: 0 }),
    source = new Map<number, number>();
  const defs: Array<{ base: boolean; left: number; right: number }> = [];
  for (let i = 0; i < n; i++) {
    const base = i % 7 === 0;
    const left = i ? i - 1 : 0,
      right = i ? Math.floor((i - 1) / 2) : 0;
    defs.push({ base, left, right });
    if (base) {
      source.set(i, i % 13);
      e.add({ id: `v${i}`, fields: { value: { type: 'number', value: i % 13 } } });
    } else {
      e.add({
        id: `v${i}`,
        fields: {
          value: {
            type: 'number',
            formula: {
              op: 'floor',
              args: [
                {
                  op: 'div',
                  args: [{ op: 'add', args: [R(`v${left}.value`), R(`v${right}.value`)] }, C(2)]
                }
              ]
            }
          }
        }
      });
    }
  }
  let x = 1234567;
  for (let step = 0; step < 250; step++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const root = (((x % n) / 7) | 0) * 7;
    const value = ((x >>> 8) % 101) - 50;
    source.set(root, value);
    e.set(`v${root}.value`, value);
    const expected: number[] = [];
    for (let i = 0; i < n; i++) {
      expected[i] = defs[i].base
        ? source.get(i)!
        : Math.floor((expected[defs[i].left] + expected[defs[i].right]) / 2);
    }
    for (let i = 0; i < n; i++) {
      assert.equal(e.read(`v${i}.value`), expected[i], `step=${step} field=${i}`);
    }
  }
});

test('cancelled operations are removed from the runnable heap without affecting order', () => {
  const e = new Engine({ retainCompletedOperations: true });
  e.registerOperationDefinition({ id: 'noop', triggers: [], apply: [] });
  const scheduled = [];
  for (let i = 0; i < 400; i++) {
    scheduled.push(
      e.submit({
        id: `op${i}`,
        definition: 'noop',
        source: 'a',
        target: 'b',
        speed: i,
        payload: {}
      })
    );
  }
  for (let i = 0; i < 400; i += 2) {
    e.cancelOperation(`op${i}`);
  }
  assert.equal(e.run().status, 'idle');
  assert.equal(scheduled.filter(op => op.state === 'completed').length, 200);
  assert.equal(scheduled.filter(op => op.state === 'cancelled').length, 200);
});

test('failed transaction discards queued child immediately, without retained heap tombstones', () => {
  const e = new Engine();
  e.registerOperationDefinition({ id: 'noop', triggers: [], apply: [] });
  for (let i = 0; i < 80; i++) {
    assert.throws(
      () =>
        e.transaction(() => {
          e.submit({ definition: 'noop', source: 'a', target: 'b', speed: i, payload: {} });
          throw Error('abort');
        }),
      /abort/
    );
  }
  assert.equal(e.pendingOperations, 0);
  assert.equal(e.run().status, 'idle');
});
