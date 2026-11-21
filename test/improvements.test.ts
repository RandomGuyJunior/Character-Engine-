import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, R, E, P } from '../src/engine.js';
import { Presentation } from '../src/presentation.js';
import type { Theme } from '../src/presentation.js';

const mk = (id: string, v = 0) => ({
  id,
  fields: { value: { type: 'number' as const, value: v } }
});
const theme: Theme = { id: 'default', tokens: { surface: '#fff' } };

test('red-green: unchanged intermediate result stops downstream math', () => {
  const e = new Engine({ maxLog: 0 });
  e.add(mk('a', 1));
  e.add({
    id: 'b',
    fields: { value: { type: 'number', formula: E('floor', E('div', R('a.value'), C(100))) } }
  });
  for (let i = 0; i < 100; i++) {
    e.add({
      id: `c${i}`,
      fields: {
        value: {
          type: 'number',
          formula: E('add', R(i === 0 ? 'b.value' : `c${i - 1}.value`), C(1))
        }
      }
    });
  }
  assert.equal(e.read('c99.value'), 100);
  const original = e.eval.bind(e);
  let expressions = 0;
  e.eval = ((...args: Parameters<Engine['eval']>) => {
    expressions++;
    return original(...args);
  }) as Engine['eval'];
  e.set('a.value', 2);
  assert.equal(e.read('c99.value'), 100);
  assert.ok(
    expressions < 35,
    `red-green should not evaluate every node, evaluations=${expressions}`
  );
  e.set('a.value', 201);
  assert.equal(e.read('c99.value'), 102);
});

test('indexed scalar fields: equipped selection updates after toggles', () => {
  const e = new Engine();
  e.add({
    id: 'sword',
    metadata: { category: 'weapon' },
    fields: { equipped: { type: 'boolean', value: true }, damage: { type: 'number', value: 6 } }
  });
  e.add({
    id: 'bow',
    metadata: { category: 'weapon' },
    fields: { equipped: { type: 'boolean', value: false }, damage: { type: 'number', value: 4 } }
  });
  const selector = { where: { category: 'weapon' }, fields: { equipped: true } };
  assert.deepEqual(e.select(selector), ['sword']);
  e.transaction(() => {
    e.set('sword.equipped', false);
    e.set('bow.equipped', true);
  });
  assert.deepEqual(e.select(selector), ['bow']);
});

test('indexed computed selector values track dependency changes', () => {
  const e = new Engine();
  e.add(mk('level', 1));
  e.add({
    id: 'ability',
    metadata: { category: 'ability' },
    fields: { ready: { type: 'boolean', formula: E('gte', R('level.value'), C(3)) } }
  });
  const selector = { where: { category: 'ability' }, fields: { ready: true } };
  assert.deepEqual(e.select(selector), []);
  e.set('level.value', 3);
  assert.deepEqual(e.select(selector), ['ability']);
  e.set('level.value', 2);
  assert.deepEqual(e.select(selector), []);
});

test('ongoing modifier can match equipped field and update dynamically', () => {
  const e = new Engine();
  e.add(mk('buff', 2));
  e.add({
    id: 'sword',
    metadata: { category: 'weapon' },
    fields: { equipped: { type: 'boolean', value: false }, damage: { type: 'number', value: 6 } }
  });
  e.addModifier({
    id: 'bonus',
    source: 'buff',
    selector: { where: { category: 'weapon' }, fields: { equipped: true } },
    field: 'damage',
    mode: 'add',
    amount: R('buff.value')
  });
  assert.equal(e.read('sword.damage'), 6);
  e.set('sword.equipped', true);
  assert.equal(e.read('sword.damage'), 8);
  e.set('sword.equipped', false);
  assert.equal(e.read('sword.damage'), 6);
});

test('UI collection responds to equipped field but not unrelated properties', () => {
  const e = new Engine();
  e.add({
    id: 'sword',
    metadata: { category: 'weapon' },
    fields: { equipped: { type: 'boolean', value: false }, damage: { type: 'number', value: 6 } }
  });
  e.add(mk('unrelated'));
  const p = new Presentation(
    e,
    {
      id: 'gear',
      tabs: [{ id: 'inv', title: 'Inventory', elements: ['collection'] }],
      elements: [
        {
          id: 'collection',
          type: 'collection',
          selector: { where: { category: 'weapon' }, fields: { equipped: true } }
        }
      ]
    },
    theme
  );
  let count = 0;
  p.subscribe('collection', () => count++);
  assert.deepEqual(p.view('collection').members, []);
  e.set('unrelated.value', 1);
  assert.equal(count, 0);
  e.set('sword.equipped', true);
  assert.equal(count, 1);
  assert.deepEqual(p.view('collection').members, ['sword']);
  p.dispose();
});

test('atomic field transaction: failure restores all previous field values and skips UI notifications', () => {
  const e = new Engine();
  e.add(mk('a', 10));
  e.add(mk('b', 20));
  let calls = 0;
  e.subscribeChanges(() => calls++);
  assert.throws(
    () =>
      e.transaction(() => {
        e.set('a.value', 5);
        e.set('b.value', 17);
        e.set('missing.value', 9);
      }),
    /Missing property/
  );
  assert.equal(e.read('a.value'), 10);
  assert.equal(e.read('b.value'), 20);
  assert.equal(calls, 0);
  e.set('a.value', 9);
  assert.equal(e.read('a.value'), 9);
  assert.equal(calls, 1);
});

test('nested transaction savepoint restores only failed inner scope', () => {
  const e = new Engine();
  e.add(mk('a', 10));
  e.add(mk('b', 20));
  e.transaction(() => {
    e.set('a.value', 15);
    assert.throws(
      () =>
        e.transaction(() => {
          e.set('b.value', 25);
          throw Error('inner');
        }),
      /inner/
    );
    assert.equal(e.read('b.value'), 20);
  });
  assert.equal(e.read('a.value'), 15);
  assert.equal(e.read('b.value'), 20);
});

test('operation failure rolls back intermediate damage, remains inspectable and can retry', () => {
  const e = new Engine();
  e.add(mk('hp', 20));
  e.registerOperationDefinition({
    id: 'strike',
    triggers: [],
    apply: [
      { kind: 'fieldAdd', path: C('hp.value'), value: C(-3) },
      { kind: 'fieldAdd', path: P('path'), value: C(-5) }
    ]
  });
  const op = e.submit({
    definition: 'strike',
    source: 'a',
    target: 'b',
    speed: 3,
    payload: { path: 'missing.value' }
  });
  const failed = e.run();
  assert.equal(failed.status, 'error');
  assert.equal(op.state, 'failed');
  assert.equal(e.read('hp.value'), 20);
  op.payload.path = 'hp.value';
  e.retryOperation(op.id);
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('hp.value'), 12);
});

test('failed operation rolls back child submitted by same effect handler', () => {
  const e = new Engine();
  e.add(mk('hp', 20));
  e.add(mk('h'));
  e.registerOperationDefinition({
    id: 'child',
    triggers: [],
    apply: [{ kind: 'fieldAdd', path: C('hp.value'), value: C(-2) }]
  });
  e.registerOperationDefinition({
    id: 'main',
    triggers: [{ on: 'target', group: 'g' }],
    apply: []
  });
  e.registerHandler({
    id: 'h',
    owner: 'h',
    target: 'target',
    group: 'g',
    order: 0,
    effects: [
      {
        kind: 'submit',
        definition: 'child',
        source: C('a'),
        target: C('b'),
        speed: C(9),
        payload: {}
      },
      { kind: 'fieldAdd', path: C('unknown.value'), value: C(1) }
    ]
  });
  const parent = e.submit({
    definition: 'main',
    source: 'a',
    target: 'target',
    speed: 5,
    payload: {}
  });
  assert.equal(e.run().status, 'error');
  assert.equal(parent.state, 'failed');
  assert.equal(e.read('hp.value'), 20);
  assert.equal([...e.operations.values()].filter(x => x.definition === 'child').length, 0);
});

test('setup barrier and earlier creation tie preserved with optimized scheduler', () => {
  const e = new Engine({ retainCompletedOperations: true });
  e.add(mk('n'));
  e.registerOperationDefinition({
    id: 'first',
    triggers: [],
    apply: [{ kind: 'fieldAdd', path: C('n.value'), value: C(1) }]
  });
  e.registerOperationDefinition({
    id: 'second',
    triggers: [],
    apply: [{ kind: 'fieldAdd', path: C('n.value'), value: C(10) }]
  });
  e.submit({ definition: 'first', source: 'a', target: 'b', speed: 3, payload: {} });
  e.submit({ definition: 'second', source: 'a', target: 'b', speed: 3, payload: {} });
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('n.value'), 11);
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed first')) <
      e.log.findIndex(x => x.startsWith('Completed second'))
  );
});

test('invalid formula change does not poison previous valid formula', () => {
  const e = new Engine();
  e.add(mk('a', 2));
  e.add({ id: 'b', fields: { value: { type: 'number', formula: E('add', R('a.value'), C(1)) } } });
  assert.equal(e.read('b.value'), 3);
  // A cycle introduced by editing b cannot be attributed to a third property.
  // If deemed attributable to b, b is suppressed, rather than leaving its old value corrupted.
  e.setFormula('b.value', E('add', R('b.value'), C(1)));
  assert.equal(e.active('b'), false);
  e.setFormula('b.value', E('add', R('a.value'), C(1)));
  assert.equal(e.active('b'), true);
  assert.equal(e.read('b.value'), 3);
});

test('invalid modifier target fails without registration leaks', () => {
  const e = new Engine();
  e.add(mk('buff'));
  assert.throws(
    () =>
      e.addModifier({
        id: 'bad',
        source: 'buff',
        target: 'missing.value',
        mode: 'add',
        amount: C(1)
      }),
    /Missing property/
  );
  assert.equal(e.modifiers.size, 0);
  e.add(mk('missing'));
  e.addModifier({ id: 'bad', source: 'buff', target: 'missing.value', mode: 'add', amount: C(1) });
  assert.equal(e.read('missing.value'), 1);
});

test('structural transaction rollback removes newly added property subtrees', () => {
  const e = new Engine();
  e.add(mk('root'));
  assert.throws(
    () =>
      e.transaction(() => {
        e.add({ id: 'child', parent: 'root', fields: { value: { type: 'number', value: 1 } } });
        e.add({
          id: 'grandchild',
          parent: 'child',
          fields: { value: { type: 'number', value: 2 } }
        });
        throw Error('abort');
      }),
    /abort/
  );
  assert.equal(e.properties.has('child'), false);
  assert.equal(e.properties.has('grandchild'), false);
  assert.deepEqual([...e.require('root').children], []);
});

test('transaction rollback restores activation, metadata and selector membership', () => {
  const e = new Engine();
  e.add(mk('buff', 2));
  e.add({
    id: 'item',
    metadata: { category: 'armor' },
    fields: { equipped: { type: 'boolean', value: false }, value: { type: 'number', value: 1 } }
  });
  e.addModifier({
    id: 'bonus',
    source: 'buff',
    selector: { where: { category: 'armor' }, fields: { equipped: true } },
    field: 'value',
    mode: 'add',
    amount: R('buff.value')
  });
  assert.throws(
    () =>
      e.transaction(() => {
        e.set('item.equipped', true);
        e.setMetadata('item', 'category', 'weapon');
        e.activate('buff', false);
        throw Error('abort');
      }),
    /abort/
  );
  assert.equal(e.active('buff'), true);
  assert.deepEqual(e.select({ where: { category: 'armor' }, fields: { equipped: false } }), [
    'item'
  ]);
  assert.equal(e.read('item.value'), 1);
  e.set('item.equipped', true);
  assert.equal(e.read('item.value'), 3);
});

test('failed event rolls back the initiating change and previous event effects', () => {
  const e = new Engine();
  e.add(mk('health', 10));
  e.add(mk('counter'));
  e.registerEvent({
    id: 'bad',
    triggers: [{ kind: 'field', path: 'health.value', test: 'decreased' }],
    actions: [
      { kind: 'add', path: 'counter.value', value: C(1) },
      { kind: 'add', path: 'missing.value', value: C(1) }
    ]
  });
  let notifications = 0;
  e.subscribeChanges(() => notifications++);
  assert.throws(() => e.set('health.value', 9), /Expected finite number/);
  assert.equal(e.read('health.value'), 10);
  assert.equal(e.read('counter.value'), 0);
  assert.equal(notifications, 0);
});

test('modular queue order allows FIFO independent of Speed', () => {
  const e = new Engine({
    retainCompletedOperations: true,
    queueOrder: [{ key: 'sequence', direction: 'asc' }]
  });
  e.add(mk('n'));
  e.registerOperationDefinition({
    id: 'tap',
    triggers: [],
    apply: [{ kind: 'fieldSet', path: C('n.value'), value: P('amount') }]
  });
  e.submit({
    definition: 'tap',
    source: 'a',
    target: 'b',
    speed: 1,
    payload: { amount: 1 },
    id: 'slow_first'
  });
  e.submit({
    definition: 'tap',
    source: 'a',
    target: 'b',
    speed: 99,
    payload: { amount: 2 },
    id: 'fast_second'
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('n.value'), 2);
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed tap slow_first')) <
      e.log.findIndex(x => x.startsWith('Completed tap fast_second'))
  );
});

test('modular queue ordering can prioritize custom payload field', () => {
  const e = new Engine({
    retainCompletedOperations: true,
    queueOrder: [{ key: 'payload', field: 'priority', direction: 'desc' }]
  });
  e.add(mk('n'));
  e.registerOperationDefinition({
    id: 'tap',
    triggers: [],
    apply: [{ kind: 'fieldSet', path: C('n.value'), value: P('priority') }]
  });
  e.submit({
    definition: 'tap',
    source: 'a',
    target: 'b',
    speed: 1,
    payload: { priority: 3 },
    id: 'low'
  });
  e.submit({
    definition: 'tap',
    source: 'a',
    target: 'b',
    speed: 1,
    payload: { priority: 7 },
    id: 'high'
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('n.value'), 3);
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed tap high')) <
      e.log.findIndex(x => x.startsWith('Completed tap low'))
  );
});

test('formula self-ref is compiled into property dependency graph', () => {
  const e = new Engine();
  e.add({
    id: 'actor',
    fields: {
      strength: { type: 'number', value: 12 },
      modifier: {
        type: 'number',
        formula: E('floor', E('div', E('sub', { self: 'strength' }, C(10)), C(2)))
      }
    }
  });
  assert.equal(e.read('actor.modifier'), 1);
  e.set('actor.strength', 16);
  assert.equal(e.read('actor.modifier'), 3);
});

test('modifier self-ref invalidates target when source field changes', () => {
  const e = new Engine();
  e.add({ id: 'buff', fields: { bonus: { type: 'number', value: 2 } } });
  e.add({ id: 'armor', fields: { defense: { type: 'number', value: 5 } } });
  e.addModifier({
    id: 'blessing',
    source: 'buff',
    target: 'armor.defense',
    mode: 'add',
    amount: { self: 'bonus' }
  });
  assert.equal(e.read('armor.defense'), 7);
  e.set('buff.bonus', 4);
  assert.equal(e.read('armor.defense'), 9);
});

test('indexed nullable subvalues are selectable explicitly', () => {
  const e = new Engine();
  e.add({ id: 'item', fields: { slot: { type: 'json', value: null } } });
  assert.deepEqual(e.select({ where: {}, fields: { slot: null } }), ['item']);
  e.set('item.slot', 'hand');
  assert.deepEqual(e.select({ where: {}, fields: { slot: null } }), []);
});

test('inventory demo uses ordinary fields: drag/drop data updates collections, not property parents', () => {
  // Browser dragging sends exactly these field writes; the engine has no equipment subsystem.
  const e = new Engine();
  e.add({
    id: 'sword',
    fields: {
      container: { type: 'string', value: 'hand' },
      equipped: { type: 'boolean', value: true }
    }
  });
  const p = new Presentation(
    e,
    {
      id: 'inv',
      tabs: [{ id: 'inventory', title: 'Inventory', elements: ['hand', 'bag'] }],
      elements: [
        { id: 'hand', type: 'collection', selector: { where: {}, fields: { container: 'hand' } } },
        {
          id: 'bag',
          type: 'collection',
          selector: { where: {}, fields: { container: 'backpack' } }
        }
      ]
    },
    theme
  );
  assert.deepEqual(p.view('hand').members, ['sword']);
  const beforeParent = e.require('sword').parent;
  e.transaction(() => {
    e.set('sword.container', 'backpack');
    e.set('sword.equipped', false);
  });
  assert.deepEqual(p.view('hand').members, []);
  assert.deepEqual(p.view('bag').members, ['sword']);
  assert.equal(e.require('sword').parent, beforeParent);
  p.dispose();
});

test('changing parent presentation visibility notifies grandchildren without engine updates', () => {
  const e = new Engine();
  e.add(mk('a'));
  const p = new Presentation(
    e,
    {
      id: 'sheet',
      tabs: [{ id: 'main', title: 'Main', elements: ['root'] }],
      elements: [
        { id: 'root', type: 'section', children: ['child'] },
        { id: 'child', type: 'section', children: ['grand'] },
        { id: 'grand', type: 'text', text: 'Nested detail' }
      ]
    },
    theme
  );
  let renders = 0;
  p.subscribe('grand', () => renders++);
  const revision = e.revision;
  p.updateElement({
    id: 'root',
    type: 'section',
    children: ['child'],
    visibleWhen: { kind: 'active', property: 'nonexistent' }
  });
  assert.equal(p.view('grand').visible, false);
  assert.equal(renders, 1);
  assert.equal(e.revision, revision);
  p.dispose();
});
