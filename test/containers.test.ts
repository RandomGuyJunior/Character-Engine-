import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, R, E } from '../src/engine.js';
import { ContainerRuntime } from '../src/containers.js';

const fields = (
  weight: number,
  extra: Record<string, { type: 'number' | 'boolean'; value: number | boolean }> = {}
) => ({
  weight: { type: 'number' as const, value: weight },
  ...extra
});
const limit = E('lte', R('proposed.load'), R('container.capacity'));
function cart() {
  const e = new Engine();
  e.addMany([
    { id: 'cart', fields: fields(0, { capacity: { type: 'number', value: 300 } }) },
    { id: 'bag', parent: 'cart', fields: fields(5) },
    { id: 'stone', parent: 'bag', fields: fields(120) },
    { id: 'spare', fields: fields(200) },
    { id: 'other', fields: fields(0) }
  ]);
  const runtime = new ContainerRuntime(e, {
    version: 1,
    aggregates: [{ id: 'load', sourceField: 'weight' }],
    constraints: [
      { id: 'cart-capacity', container: 'cart', phase: 'insert', allowWhen: limit },
      { id: 'cart-state', container: 'cart', phase: 'state', allowWhen: limit }
    ]
  });
  return { e, runtime };
}
test('cart rejects an over-capacity move through ordinary Engine.move, without partial mutation', () => {
  const { e, runtime } = cart();
  assert.equal(runtime.total('cart', 'load'), 125);
  assert.equal(runtime.canMove('spare', 'bag').accepted, false);
  assert.throws(() => e.move('spare', 'bag'), /Container rejected.*cart-state/);
  assert.equal(e.require('spare').parent, undefined);
  assert.equal(runtime.total('cart', 'load'), 125);
  assert.equal(e.require('bag').children.has('spare'), false);
  e.set('spare.weight', 100);
  e.move('spare', 'bag');
  assert.equal(runtime.total('cart', 'load'), 225);
  assert.equal(e.require('spare').parent, 'bag');
  runtime.dispose();
});
test('nested transfer between bags on one cart does not double-charge their common ancestor', () => {
  const { e, runtime } = cart();
  e.add({ id: 'bag2', parent: 'cart', fields: fields(2) });
  assert.equal(runtime.total('cart', 'load'), 127);
  e.move('stone', 'bag2');
  assert.equal(runtime.total('cart', 'load'), 127);
  assert.equal(runtime.total('bag', 'load'), 5);
  assert.equal(runtime.total('bag2', 'load'), 122);
  runtime.dispose();
});
test('optional child exclusion prevents contents from counting in containing ancestors', () => {
  const e = new Engine();
  e.addMany([
    { id: 'cart', fields: fields(0, { capacity: { type: 'number', value: 300 } }) },
    {
      id: 'pouch',
      parent: 'cart',
      fields: fields(0.5, { countContents: { type: 'boolean', value: false } })
    },
    { id: 'coins', parent: 'pouch', fields: fields(500) },
    { id: 'normal', fields: fields(1) }
  ]);
  const r = new ContainerRuntime(e, {
    version: 1,
    aggregates: [
      {
        id: 'load',
        sourceField: 'weight',
        includeChildren: { field: 'countContents', default: true }
      }
    ],
    constraints: [{ id: 'capacity', container: 'cart', phase: 'state', allowWhen: limit }]
  });
  assert.equal(r.total('pouch', 'load'), 0.5);
  assert.equal(r.total('cart', 'load'), 0.5);
  assert.equal(r.total('coins', 'load'), 500);
  e.move('normal', 'pouch');
  assert.equal(r.total('cart', 'load'), 0.5);
  e.set('pouch.countContents', true);
  assert.equal(r.total('pouch', 'load'), 501.5);
  assert.equal(r.total('cart', 'load'), 501.5);
  assert.deepEqual(
    r.violations('cart').map(x => x.constraint),
    ['capacity']
  );
  e.set('pouch.countContents', false);
  assert.equal(r.total('cart', 'load'), 0.5);
  assert.deepEqual(r.violations('cart'), []);
  r.dispose();
});
test('changing existing item weight can violate capacity without ejecting the item', () => {
  const { e, runtime } = cart();
  e.set('stone.weight', 400);
  assert.equal(runtime.total('cart', 'load'), 405);
  assert.deepEqual(
    runtime.violations('cart').map(v => v.constraint),
    ['cart-state']
  );
  assert.equal(e.require('stone').parent, 'bag');
  assert.equal(runtime.canMove('spare', 'bag').accepted, false);
  e.set('stone.weight', 30);
  assert.equal(runtime.total('cart', 'load'), 35);
  assert.deepEqual(runtime.violations('cart'), []);
  runtime.dispose();
});
test('direct Engine.add into managed container is checked, including nested ancestors', () => {
  const { e, runtime } = cart();
  assert.throws(
    () => e.add({ id: 'huge', parent: 'bag', fields: fields(400) }),
    /Container rejected/
  );
  assert.equal(e.properties.has('huge'), false);
  e.add({ id: 'small', parent: 'bag', fields: fields(4) });
  assert.equal(runtime.total('cart', 'load'), 129);
  runtime.dispose();
});
test('declarative metadata and remove constraints are enforced independently', () => {
  const e = new Engine();
  e.addMany([
    { id: 'chest', fields: { unlocked: { type: 'boolean', value: false } } },
    { id: 'sword', parent: 'chest', metadata: { category: 'weapon' }, fields: fields(2) },
    { id: 'potion', metadata: { category: 'potion' }, fields: fields(1) }
  ]);
  const runtime = new ContainerRuntime(e, {
    version: 1,
    aggregates: [{ id: 'mass', sourceField: 'weight' }],
    constraints: [
      {
        id: 'only-weapons',
        container: 'chest',
        phase: 'insert',
        allowWhen: E('eq', R('item.metadata.category'), C('weapon'))
      },
      { id: 'locked', container: 'chest', phase: 'remove', allowWhen: R('container.unlocked') }
    ]
  });
  assert.equal(runtime.canMove('potion', 'chest').accepted, false);
  assert.throws(() => e.move('sword', undefined), /locked/);
  assert.equal(runtime.canRemove('sword').accepted, false);
  assert.throws(() => e.remove('sword'), /locked/);
  assert.equal(e.properties.has('sword'), true);
  e.set('chest.unlocked', true);
  e.move('sword', undefined);
  assert.equal(e.require('sword').parent, undefined);
  assert.equal(runtime.total('chest', 'mass'), 0);
  runtime.dispose();
});
test('a failing multi-mutation transaction rolls back membership and exposes recalculated totals', () => {
  const { e, runtime } = cart();
  assert.throws(
    () =>
      e.transaction(() => {
        e.set('spare.weight', 50);
        e.move('spare', 'bag');
        throw Error('cancel');
      }),
    /cancel/
  );
  assert.equal(e.read('spare.weight'), 200);
  assert.equal(e.require('spare').parent, undefined);
  assert.equal(runtime.total('cart', 'load'), 125);
  runtime.dispose();
});
test('save/restore uses authoritative Engine tree with separately configured cached aggregates', () => {
  const { e, runtime } = cart();
  const saved = JSON.parse(JSON.stringify(e.exportGame()));
  const config = JSON.parse(JSON.stringify(runtime.exportConfiguration()));
  const restored = Engine.fromGame(saved);
  const view = new ContainerRuntime(restored, config);
  assert.equal(view.total('cart', 'load'), 125);
  restored.move('stone', undefined);
  assert.equal(view.total('cart', 'load'), 5);
  view.dispose();
  runtime.dispose();
});
test('disposal unbinds admission policy and does not leave a second hierarchy registry', () => {
  const { e, runtime } = cart();
  runtime.dispose();
  e.move('spare', 'cart');
  assert.equal(e.require('spare').parent, 'cart');
  assert.throws(() => runtime.total('cart', 'load'), /disposed/);
});
test('cached move checks do not traverse 1000 descendants on every move', () => {
  const e = new Engine();
  e.addMany([
    { id: 'root', fields: fields(0) },
    { id: 'left', parent: 'root', fields: fields(0) },
    { id: 'right', parent: 'root', fields: fields(0) },
    ...Array.from({ length: 1000 }, (_, i) => ({
      id: 'item' + i,
      parent: 'left',
      fields: fields(1)
    }))
  ]);
  const runtime = new ContainerRuntime(e, {
    version: 1,
    aggregates: [{ id: 'load', sourceField: 'weight' }],
    constraints: [
      {
        id: 'limit',
        container: 'root',
        phase: 'state',
        allowWhen: E('lte', R('proposed.load'), C(1200))
      }
    ]
  });
  const original = e.read.bind(e);
  let reads = 0;
  e.read = ((path: string) => {
    reads++;
    return original(path);
  }) as Engine['read'];
  for (let i = 0; i < 100; i++) {
    const target = 'item' + i;
    e.move(target, 'right');
  }
  assert.equal(runtime.total('root', 'load'), 1000);
  assert.ok(reads < 100, 'moving cached leaves must not reread every descendant weight');
  runtime.dispose();
});

test('root and unrelated containers do not reject calculated source fields', () => {
  const e = new Engine();
  e.addMany([
    { id: 'managed', fields: { capacity: { type: 'number', value: 300 } } },
    { id: 'free', fields: {} },
    { id: 'base', fields: { weight: { type: 'number', value: 12 } } }
  ]);
  const r = new ContainerRuntime(e, {
    version: 1,
    aggregates: [{ id: 'mass', sourceField: 'weight' }],
    constraints: [
      {
        id: 'max',
        container: 'managed',
        phase: 'state',
        allowWhen: E('lte', R('proposed.mass'), R('container.capacity'))
      }
    ]
  });
  e.add({
    id: 'derived',
    fields: { weight: { type: 'number', formula: E('mul', R('base.weight'), C(2)) } }
  });
  e.add({
    id: 'derived2',
    parent: 'free',
    fields: { weight: { type: 'number', formula: R('base.weight') } }
  });
  assert.equal(r.total('derived', 'mass'), 24);
  assert.equal(r.total('free', 'mass'), 12);
  assert.equal(r.total('managed', 'mass'), 0);
  r.dispose();
});
test('rearranging items inside an already-overloaded ancestor is allowed when its load stays unchanged', () => {
  const { e, runtime } = cart();
  e.add({ id: 'bag2', parent: 'cart', fields: fields(1) });
  e.set('stone.weight', 410);
  assert.equal(runtime.total('cart', 'load'), 416);
  assert.deepEqual(
    runtime.violations('cart').map(x => x.constraint),
    ['cart-state']
  );
  assert.equal(runtime.canMove('stone', 'bag2').accepted, true);
  e.move('stone', 'bag2');
  assert.equal(runtime.total('cart', 'load'), 416);
  runtime.dispose();
});

test('policy-owned container cannot be deleted leaving dangling admission rules', () => {
  const e = new Engine();
  e.add({ id: 'crate', fields: { weight: { type: 'number', value: 0 } } });
  const r = new ContainerRuntime(e, {
    version: 1,
    aggregates: [{ id: 'mass', sourceField: 'weight' }],
    constraints: [
      {
        id: 'empty-crate-rule',
        container: 'crate',
        phase: 'state',
        allowWhen: E('lte', R('proposed.mass'), C(100))
      }
    ]
  });
  assert.throws(() => e.remove('crate'), /policy_owned_container/);
  assert.equal(e.properties.has('crate'), true);
  r.dispose();
  e.remove('crate');
  assert.equal(e.properties.has('crate'), false);
});
