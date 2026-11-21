import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';

function chain(limit = 2) {
  const e = new Encounter('chains', { maxOperationDepth: limit });
  for (const id of ['mage', 'goblin']) {
    const actor = new Engine();
    actor.add({ id: 'stats', fields: { hp: { type: 'number', value: 20 } } });
    e.addCharacter(id, actor);
  }
  e.registerAction({
    id: 'chain',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [
      {
        slot: 'victim',
        effects: [
          {
            kind: 'submit',
            definition: 'chain',
            source: C('mage'),
            target: C('goblin'),
            speed: C(5),
            payload: {}
          }
        ]
      }
    ]
  });
  return e;
}
test('nested operation IDs preserve causal ancestry and bounded depth', () => {
  const e = chain(2);
  const root = e.submit({
    definition: 'chain',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 5,
    payload: {}
  });
  assert.equal(root.depth, 0);
  assert.equal(e.run(1).status, 'limit');
  const child = [...e.operations.values()].find(x => x.parentId === root.id);
  assert.ok(child);
  assert.equal(child?.depth, 1);
  const result = e.run();
  assert.equal(result.status, 'error');
  assert.ok((result.error ?? '').includes('ancestry depth limit'));
  assert.equal(result.operation?.depth, 2);
  assert.ok(e.operations.size <= 3);
});
test('operation ancestry metadata survives session round trip', () => {
  const e = chain(5);
  const root = e.submit({
    definition: 'chain',
    source: 'mage',
    targets: { victim: ['goblin'] },
    speed: 5,
    payload: {}
  });
  assert.equal(e.run(1).status, 'limit');
  const before = JSON.parse(JSON.stringify(e.exportSession()));
  const restored = chain(5);
  restored.restoreSession(before);
  const child = [...restored.operations.values()].find(x => x.parentId === root.id);
  assert.equal(child?.depth, 1);
  assert.throws(() => chain(3).restoreSession(before), /ancestry limit changed/);
});
