import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, R, E } from '../src/engine.js';
import { ContainerRuntime } from '../src/containers.js';

const value = (n: number) => ({ type: 'number' as const, value: n });
function oracle(engine: Engine, id: string): number {
  const node = engine.require(id);
  let sum = Number(node.fields.mass?.value ?? 0);
  if (node.fields.include?.value !== false) {
    for (const child of node.children) {
      sum += oracle(engine, child);
    }
  }
  return sum;
}
test('randomized container changes match a slow independent hierarchy oracle', () => {
  const engine = new Engine();
  engine.addMany([
    { id: 'root', fields: { mass: value(0), capacity: value(300) } },
    {
      id: 'left',
      parent: 'root',
      fields: { mass: value(3), include: { type: 'boolean', value: true } }
    },
    {
      id: 'right',
      parent: 'root',
      fields: { mass: value(4), include: { type: 'boolean', value: true } }
    },
    ...Array.from({ length: 80 }, (_, i) => ({
      id: 'item' + i,
      parent: i % 2 ? 'right' : 'left',
      fields: { mass: value(((i * 7) % 8) + 1) }
    }))
  ]);
  const store = new ContainerRuntime(engine, {
    version: 1,
    aggregates: [
      { id: 'mass', sourceField: 'mass', includeChildren: { field: 'include', default: true } }
    ],
    constraints: [
      {
        id: 'max',
        container: 'root',
        phase: 'state',
        allowWhen: E('lte', R('proposed.mass'), R('container.capacity'))
      }
    ]
  });
  let state = 0x49a1baef;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
  for (let i = 0; i < 600; i++) {
    const target = 'item' + Math.floor(random() * 80);
    if (i % 11 === 0) {
      const parent = random() < 0.5 ? 'left' : 'right';
      engine.set(parent + '.include', random() < 0.5);
    } else if (i % 5 === 0) {
      const amount = Math.floor(random() * 14);
      engine.set(target + '.mass', amount);
    } else {
      const destination = random() < 0.5 ? 'left' : 'right';
      const current = engine.require(target).parent;
      const decision = store.canMove(target, destination);
      if (decision.accepted) {
        engine.move(target, destination);
      } else {
        assert.throws(() => engine.move(target, destination), /Container rejected/);
        assert.equal(engine.require(target).parent, current);
      }
    }
    for (const id of ['root', 'left', 'right', target]) {
      assert.equal(store.total(id, 'mass'), oracle(engine, id), 'step ' + i + ' ' + id);
    }
  }
  store.dispose();
});
test('arbitrary metrics and multiple limits are independent of item or container types', () => {
  const engine = new Engine();
  engine.addMany([
    {
      id: 'vehicle',
      fields: { mass: value(0), units: value(0), maxMass: value(300), maxUnits: value(3) }
    },
    { id: 'a', parent: 'vehicle', fields: { mass: value(200), units: value(1) } },
    { id: 'b', fields: { mass: value(50), units: value(1) } },
    { id: 'c', fields: { mass: value(20), units: value(1) } },
    { id: 'd', fields: { mass: value(20), units: value(1) } }
  ]);
  const store = new ContainerRuntime(engine, {
    version: 1,
    aggregates: [
      { id: 'weight', sourceField: 'mass' },
      { id: 'places', sourceField: 'units' }
    ],
    constraints: [
      {
        id: 'max-weight',
        container: 'vehicle',
        phase: 'state',
        allowWhen: E('lte', R('proposed.weight'), R('container.maxMass'))
      },
      {
        id: 'max-places',
        container: 'vehicle',
        phase: 'state',
        allowWhen: E('lte', R('proposed.places'), R('container.maxUnits'))
      }
    ]
  });
  engine.move('b', 'vehicle');
  engine.move('c', 'vehicle');
  assert.equal(store.total('vehicle', 'weight'), 270);
  assert.equal(store.total('vehicle', 'places'), 3);
  assert.deepEqual(
    store.canMove('d', 'vehicle').violations.map(x => x.constraint),
    ['max-places']
  );
  engine.set('vehicle.maxMass', 260);
  assert.deepEqual(
    store.violations('vehicle').map(x => x.constraint),
    ['max-weight']
  );
  store.dispose();
});
