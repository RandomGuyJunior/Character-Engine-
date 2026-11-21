import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Library } from '../src/library.js';
import { Engine, C, E, R } from '../src/engine.js';
import { validateExpr, validateJson } from '../src/validate.js';

test('library indexed selection agrees with a straightforward metadata scan', () => {
  const library = new Library();
  const definitions = Array.from({ length: 160 }, (_, i) => ({
    id: 'definition_' + i,
    metadata: { category: i % 3, rank: i % 5 },
    root: {
      key: 'root',
      fields: { value: { type: 'number' as const, value: i } },
      children: [{ key: 'child', fields: { value: { type: 'number' as const, value: i + 1 } } }]
    }
  }));
  for (const definition of definitions) {
    library.add(definition);
  }

  for (let category = 0; category < 3; category++) {
    for (let rank = 0; rank < 5; rank++) {
      const oracle = definitions
        .filter(item => item.metadata.category === category && item.metadata.rank === rank)
        .map(item => item.id);
      assert.deepEqual(library.select({ where: { category, rank } }), oracle);
    }
  }
  assert.deepEqual(
    library.ids(),
    definitions.map(x => x.id)
  );
  assert.throws(() => library.select({ where: {}, fields: { value: 7 } }), /definition metadata/);
});

test('library subtree preparation remains detached and preserves stable child paths', () => {
  const library = new Library();
  library.add({
    id: 'template',
    metadata: { type: 'ability' },
    root: {
      key: 'root',
      name: 'Spell',
      fields: { power: { type: 'number', value: 3 } },
      children: [
        { key: 'effect', name: 'Effect', fields: { damage: { type: 'number', value: 5 } } }
      ]
    }
  });
  const first = library.prepare('template', 'spell_1', 'parent');
  assert.deepEqual(
    first.map(x => [x.id, x.parent]),
    [
      ['spell_1', 'parent'],
      ['spell_1/effect', 'spell_1']
    ]
  );
  first[0].fields.power.value = 99;
  const copied = library.get('template')!;
  assert.equal(copied.root.fields.power.value, 3);
  copied.root.fields.power.value = 100;
  assert.equal(library.prepare('template', 'spell_2')[0].fields.power.value, 3);

  const engine = new Engine();
  engine.add({ id: 'parent', fields: {} });
  engine.addMany(
    first.map(x => ({
      ...x,
      fields: x.id === 'spell_1' ? { power: { type: 'number', value: 3 } } : x.fields
    }))
  );
  assert.equal(engine.read('spell_1/effect.damage'), 5);
});

test('expression and JSON validation keep strict boundaries after formatting', () => {
  assert.doesNotThrow(() => validateExpr(E('add', R('a.value'), C(2))));
  assert.throws(() => validateExpr({ op: 'unknown', args: [] }), /Unknown expression operator/);
  assert.throws(() => validateExpr({ op: 'div', args: [C(2)] }), /Invalid arity/);
  assert.throws(() => validateExpr({ ref: 'a.value', const: 4 }), /exactly one/);
  assert.throws(
    () => validateExpr({ selection: { slot: 'x', index: -1 } }),
    /Invalid selected target reference/
  );

  const cycle: { value?: unknown } = {};
  cycle.value = cycle;
  assert.throws(() => validateJson(cycle), /cycle or repeated object reference/);
  assert.throws(() => validateJson({ constructor: 1 }), /unsafe key/);
  assert.throws(() => validateJson([1, 2, 3], 'Data', 2), /Data exceeds JSON size limit/);
});
