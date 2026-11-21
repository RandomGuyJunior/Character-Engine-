import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Library } from '../src/library.js';
import { Encounter } from '../src/encounter.js';
import { ContainerRuntime } from '../src/containers.js';

test('mutating inspected properties cannot bypass indices, formulas, hierarchy, or observers', () => {
  const engine = new Engine();
  engine.addMany([
    {
      id: 'root',
      metadata: { category: 'container' },
      fields: { weight: { type: 'number', value: 0 } }
    },
    {
      id: 'item',
      parent: 'root',
      metadata: { category: 'tool' },
      fields: { weight: { type: 'number', value: 10 } }
    },
    {
      id: 'derived',
      fields: {
        doubled: { type: 'number', formula: { op: 'mul', args: [{ ref: 'item.weight' }, C(2)] } }
      }
    }
  ]);
  const before = engine.revision;
  let published = 0;
  engine.subscribeChanges(() => published++);
  const property = engine.require('item');
  property.fields.weight.value = 9000;
  property.metadata!.category = 'weapon';
  property.children.add('derived');
  property.parent = 'derived';
  const snapshot = engine.properties;
  snapshot.delete('item');
  snapshot.get('root')?.children.clear();
  snapshot.get('root')!.fields.weight.value = 777;
  const index = engine.indexes;
  index.clear();
  const fieldIndexes = engine.fieldIndexes;
  fieldIndexes.clear();
  assert.equal(engine.require('item').fields.weight.value, 10);
  assert.equal(engine.require('item').parent, 'root');
  assert.equal(engine.require('root').children.has('item'), true);
  assert.equal(engine.read('derived.doubled'), 20);
  assert.deepEqual(engine.select({ where: { category: 'tool' } }), ['item']);
  assert.equal(engine.revision, before);
  assert.equal(published, 0);
  engine.set('item.weight', 12);
  assert.equal(engine.read('derived.doubled'), 24);
  assert.ok(published > 0);
});
test('inspecting modifier, event, operation and handler maps does not permit rule mutation', () => {
  const engine = new Engine();
  engine.add({ id: 'target', fields: { hp: { type: 'number', value: 10 } } });
  engine.addModifier({
    id: 'bonus',
    source: 'target',
    target: 'target.hp',
    mode: 'add',
    amount: C(2)
  });
  engine.registerEvent({
    id: 'manual',
    triggers: [{ kind: 'manual' }],
    actions: [{ kind: 'add', path: 'target.hp', value: C(1) }]
  });
  engine.registerOperationDefinition({ id: 'noop', triggers: [], apply: [] });
  engine.registerHandler({
    id: 'shield',
    owner: 'target',
    target: 'target',
    group: 'guard',
    order: 1,
    effects: []
  });
  const before = engine.revision;
  engine.modifiers.get('bonus')!.amount = C(900);
  engine.modifiers.clear();
  engine.events.get('manual')!.actions!.length = 0;
  engine.events.clear();
  engine.handlers
    .get('shield')!
    .effects.push({ kind: 'fieldSet', path: C('target.hp'), value: C(800) });
  engine.definitions.delete('noop');
  engine.groups.clear();
  engine.diagnostics.push({ code: 'fake', message: 'fake' });
  engine.log.push('forged');
  assert.equal(engine.read('target.hp'), 12);
  engine.fireEvent('manual');
  assert.equal(engine.read('target.hp'), 15);
  assert.equal(engine.handlers.get('shield')!.effects.length, 0);
  assert.equal(engine.definitions.has('noop'), true);
  assert.equal(
    engine.diagnostics.some(x => x.code === 'fake'),
    false
  );
  assert.equal(engine.log.includes('forged'), false);
  assert.ok(engine.revision >= before);
});
test('library metadata and nodes cannot be edited through returned references', () => {
  const library = new Library();
  library.add({
    id: 'sword',
    metadata: { category: 'weapon' },
    root: {
      key: 'root',
      fields: { power: { type: 'number', value: 5 } },
      children: [{ key: 'blade', fields: { length: { type: 'number', value: 2 } } }]
    }
  });
  const definition = library.get('sword')!;
  definition.metadata!.category = 'consumable';
  definition.root.fields.power.value = 999;
  definition.root.children!.length = 0;
  library.definitions.clear();
  assert.deepEqual(library.select({ where: { category: 'weapon' } }), ['sword']);
  assert.equal(library.get('sword')!.root.fields.power.value, 5);
  assert.equal(library.get('sword')!.root.children?.length, 1);
  assert.equal(library.definitions.size, 1);
});
test('container admission and cached weights remain coherent after snapshot mutation', () => {
  const engine = new Engine();
  engine.addMany([
    {
      id: 'cart',
      fields: { weight: { type: 'number', value: 0 }, capacity: { type: 'number', value: 100 } }
    },
    { id: 'rock', parent: 'cart', fields: { weight: { type: 'number', value: 80 } } },
    { id: 'spare', fields: { weight: { type: 'number', value: 50 } } }
  ]);
  const container = new ContainerRuntime(engine, {
    version: 1,
    aggregates: [{ id: 'load', sourceField: 'weight' }],
    constraints: [
      {
        id: 'limit',
        container: 'cart',
        phase: 'state',
        allowWhen: { op: 'lte', args: [{ ref: 'proposed.load' }, { ref: 'container.capacity' }] }
      }
    ]
  });
  const detached = engine.require('rock');
  detached.fields.weight.value = 0;
  detached.parent = undefined;
  assert.equal(container.total('cart', 'load'), 80);
  assert.equal(container.canMove('spare', 'cart').accepted, false);
  assert.throws(() => engine.move('spare', 'cart'), /Container rejected/);
  container.dispose();
});

test('Encounter inspection cannot forge participants, actions, queue, or targeting groups', () => {
  const encounter = new Encounter('inspect');
  const first = new Engine();
  first.add({ id: 'stats', fields: { hp: { type: 'number', value: 10 } } });
  encounter.addCharacter('first', first);
  encounter.join('heroes', 'first');
  encounter.registerAction({
    id: 'noop',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', effects: [] }]
  });
  const action = encounter.actions.get('noop')!;
  action.stages[0].effects!.push({ kind: 'fieldAdd', path: C('stats.hp'), value: C(-10) });
  encounter.actions.clear();
  const roster = encounter.characters;
  roster.delete('first');
  const groups = encounter.groups;
  groups.get('heroes')!.clear();
  groups.set('enemies', new Set(['first']));
  encounter.operations.set('forged', { id: 'forged' } as never);
  encounter.log.push('forged');
  assert.equal(encounter.actor('first'), first);
  assert.deepEqual(encounter.members('heroes'), ['first']);
  assert.deepEqual(encounter.members('enemies'), []);
  assert.equal(encounter.actions.get('noop')!.stages[0].effects!.length, 0);
  assert.equal(encounter.operations.has('forged'), false);
  assert.equal(encounter.log.includes('forged'), false);
  encounter.submit({
    definition: 'noop',
    source: 'first',
    targets: { to: ['first'] },
    speed: 1,
    payload: {}
  });
  assert.equal(encounter.run().status, 'idle');
  assert.equal(first.read('stats.hp'), 10);
});
test('safe action replacement rejects active queued use, but permits idle update', () => {
  const encounter = new Encounter('editing');
  const engine = new Engine();
  engine.add({ id: 'stats', fields: { hp: { type: 'number', value: 10 } } });
  encounter.addCharacter('actor', engine);
  encounter.registerAction({
    id: 'attack',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', effects: [] }]
  });
  const changed = encounter.actions.get('attack')!;
  changed.stages[0].effects = [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-2) }];
  const op = encounter.submit({
    definition: 'attack',
    source: 'actor',
    targets: { to: ['actor'] },
    speed: 1,
    payload: {}
  });
  assert.throws(() => encounter.replaceAction(changed), /operations depend/);
  assert.equal(encounter.actions.get('attack')!.stages[0].effects!.length, 0);
  encounter.cancel(op.id);
  encounter.replaceAction(changed);
  encounter.submit({
    definition: 'attack',
    source: 'actor',
    targets: { to: ['actor'] },
    speed: 1,
    payload: {}
  });
  assert.equal(encounter.run().status, 'idle');
  assert.equal(engine.read('stats.hp'), 8);
});

test('private state is not reachable as an ordinary JavaScript property', () => {
  const engine = new Engine(),
    encounter = new Encounter('privacy');
  const library = new Library();
  for (const internal of [
    'propertiesStore',
    'modifiersStore',
    'handlersStore',
    'operationsStore'
  ]) {
    assert.equal(Object.hasOwn(engine, internal), false, internal);
  }
  for (const internal of ['characterStore', 'groupStore', 'actionStore', 'operationStore']) {
    assert.equal(Object.hasOwn(encounter, internal), false, internal);
  }
  assert.equal(Object.hasOwn(library, 'definitionStore'), false);
});
test('wide container transfers never materialize public whole-character snapshots', () => {
  const engine = new Engine();
  engine.addMany([
    { id: 'root', fields: { mass: { type: 'number', value: 0 } } },
    { id: 'left', parent: 'root', fields: { mass: { type: 'number', value: 0 } } },
    { id: 'right', parent: 'root', fields: { mass: { type: 'number', value: 0 } } },
    ...Array.from({ length: 400 }, (_, i) => ({
      id: 'item_' + i,
      parent: 'left',
      fields: { mass: { type: 'number' as const, value: 1 } }
    }))
  ]);
  // A full-record public inspection must not be on this aggregate hot path.
  Object.defineProperty(engine, 'properties', {
    get() {
      throw Error('Full Map snapshot on hot path');
    }
  });
  const containers = new ContainerRuntime(engine, {
    version: 1,
    aggregates: [{ id: 'load', sourceField: 'mass' }],
    constraints: []
  });
  for (let i = 0; i < 100; i++) {
    engine.move('item_' + i, 'right');
  }
  assert.equal(containers.total('root', 'load'), 400);
  assert.equal(containers.total('left', 'load'), 300);
  assert.equal(containers.total('right', 'load'), 100);
  containers.dispose();
});

test('JSON reads, formula evaluations, and subscriber notifications are detached', () => {
  const engine = new Engine();
  engine.add({
    id: 'data',
    fields: {
      payload: { type: 'json', value: { counter: 1, items: [1, 2] } },
      copy: { type: 'json', formula: { ref: 'data.payload' } }
    }
  });
  const first = engine.read('data.payload') as { counter: number; items: number[] };
  first.counter = 999;
  first.items.push(100);
  assert.deepEqual(engine.read('data.payload'), { counter: 1, items: [1, 2] });
  const formula = engine.eval({ ref: 'data.payload' }) as { counter: number };
  formula.counter = 50;
  const calculated = engine.read('data.copy') as { counter: number; items: number[] };
  calculated.items.push(300);
  assert.deepEqual(engine.read('data.copy'), { counter: 1, items: [1, 2] });
  const observed: number[] = [];
  engine.subscribeChanges(changes => {
    const c = changes.find(x => x.path === 'data.payload');
    if (c) {
      (c.value as { counter: number }).counter = 999;
    }
  });
  engine.subscribeChanges(changes => {
    const c = changes.find(x => x.path === 'data.payload');
    if (c) {
      observed.push((c.value as { counter: number }).counter);
    }
  });
  engine.set('data.payload', { counter: 2, items: [3] });
  assert.deepEqual(observed, [2]);
  assert.deepEqual(engine.read('data.payload'), { counter: 2, items: [3] });
});
