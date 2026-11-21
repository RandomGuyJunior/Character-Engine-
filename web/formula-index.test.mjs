import test from 'node:test';
import assert from 'node:assert/strict';
import { FormulaSuggestionIndex } from './formula-index.mjs';
function fixture() {
  const data = new Map([
    [
      'hp_id',
      { name: 'Hit Points', fields: { value: { type: 'number' }, current: { type: 'number' } } }
    ],
    [
      'mana_id',
      { name: 'Mana', fields: { value: { type: 'number' }, current: { type: 'number' } } }
    ],
    ['might_id', { name: 'Might', fields: { value: { type: 'number' } } }]
  ]);
  const reads = { ids: 0, descriptors: 0 };
  const engine = {
    propertyIds() {
      reads.ids++;
      return [...data.keys()];
    },
    hasProperty(id) {
      return data.has(id);
    },
    require(id) {
      reads.descriptors++;
      return data.get(id);
    }
  };
  return { data, reads, engine };
}
test('autocomplete loads once and uses binary prefix search without any Engine reads', () => {
  const { engine, reads } = fixture();
  const index = new FormulaSuggestionIndex();
  index.load(engine, 'character-one');
  assert.equal(reads.ids, 1);
  assert.equal(reads.descriptors, 3);
  for (let i = 0; i < 1000; i++) {
    assert.equal(index.search('mana.c')[0].path, 'Mana.current');
    assert.equal(index.search('`hit points`')[0].path, '`Hit Points`');
    assert.equal(index.search('hp_id.c')[0].path, 'hp_id.current');
  }
  assert.equal(reads.ids, 1);
  assert.equal(reads.descriptors, 3, 'typing must not enumerate properties or subvalues');
  assert.deepEqual(index.search('missing'), []);
  assert.equal(index.characterId, 'character-one');
});
test('value changes are not indexed, only structural changes refresh affected property', () => {
  const { engine, reads, data } = fixture(),
    index = new FormulaSuggestionIndex();
  index.load(engine, 'character-one');
  const before = index.generation;
  assert.equal(
    index.update(engine, [
      { kind: 'property.value.set', id: 'mana_id', field: 'value', value: 42 }
    ]),
    false
  );
  assert.equal(index.generation, before);
  assert.equal(reads.descriptors, 3);
  data.get('mana_id').fields.maximum = { type: 'number' };
  assert.equal(
    index.update(engine, [{ kind: 'property.field.add', id: 'mana_id', field: 'maximum' }]),
    true
  );
  assert.equal(reads.descriptors, 4, 'only changed property is re-read');
  assert.equal(index.search('mana.max')[0].path, 'Mana.maximum');
  delete data.get('mana_id').fields.current;
  index.update(engine, [{ kind: 'property.field.remove', id: 'mana_id', field: 'current' }]);
  assert.deepEqual(index.search('Mana.current'), []);
});
test('rename, deletion, addition, and duplicate-name collisions stay consistent', () => {
  const { engine, data } = fixture(),
    index = new FormulaSuggestionIndex();
  index.load(engine, 'c');
  data.get('mana_id').name = 'Might';
  index.update(engine, [{ kind: 'property.rename', id: 'mana_id', name: 'Might' }]);
  const dup = index.search('might').filter(x => x.field === 'value');
  assert.equal(dup.length, 2);
  assert.deepEqual(dup.map(x => x.path).sort(), ['mana_id', 'might_id']);
  data.delete('mana_id');
  index.update(engine, [{ kind: 'property.remove', id: 'mana_id' }]);
  assert.equal(index.search('might')[0].path, 'Might');
  data.set('new_id', { name: 'Resolve', fields: { value: { type: 'number' } } });
  index.update(engine, [{ kind: 'property.add', property: { id: 'new_id' } }]);
  assert.equal(index.search('reso')[0].path, 'Resolve');
});

test('existing formula references retain stable identity when names collide', async () => {
  const { engine, data } = fixture();
  const index = new FormulaSuggestionIndex();
  index.load(engine, 'character-one');
  assert.equal(index.formatReference('might_id'), 'Might');
  data.get('mana_id').name = 'Might';
  index.update(engine, [{ kind: 'property.rename', id: 'mana_id' }]);
  assert.equal(index.formatReference('might_id'), 'might_id');
  assert.equal(index.formatReference('mana_id', 'current'), 'mana_id.current');
  const { compileFormula } = await import('./formula-language.mjs');
  const bridge = { ...engine, getPropertyName: id => data.get(id)?.name };
  assert.deepEqual(compileFormula(index.formatReference('might_id') + ' + 1', bridge), {
    op: 'add',
    args: [{ ref: 'might_id.value' }, { const: 1 }]
  });
  assert.deepEqual(compileFormula(index.formatReference('mana_id', 'current'), bridge), {
    ref: 'mana_id.current'
  });
  data.get('mana_id').name = 'Wisdom';
  index.update(engine, [{ kind: 'property.rename', id: 'mana_id' }]);
  assert.equal(index.formatReference('might_id'), 'Might');
});
