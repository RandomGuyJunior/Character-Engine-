import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../src/engine.js';
import { Library, normalizeLibraryTags } from '../src/library.js';

const definition = (id: string, tags: string[], category = 'ability') => ({
  id,
  name: 'Choice ' + id,
  icon: '✦',
  description: 'A reusable game ability',
  tags,
  metadata: { category },
  root: {
    key: 'root',
    name: 'Ability ' + id,
    fields: { power: { type: 'number' as const, value: 1 } }
  }
});

test('tag cache intersects the smallest relevant buckets and agrees with independent scan', () => {
  const library = new Library();
  const entries: ReturnType<typeof definition>[] = [];
  for (let i = 0; i < 2000; i++) {
    const tags = [
      i % 2 === 0 ? 'martial' : 'arcane',
      i % 3 === 0 ? 'rare' : 'common',
      i % 5 === 0 ? 'defensive' : 'offensive',
      i % 7 === 0 ? 'light' : 'heavy'
    ];
    const item = definition('ability_' + i, tags);
    entries.push(item);
    library.add(item);
  }
  const queries = [
    ['martial'],
    ['rare'],
    ['martial', 'rare'],
    ['martial', 'rare', 'defensive'],
    ['arcane', 'common', 'offensive'],
    ['LIGHT', 'DEFENSIVE'],
    ['unknown'],
    []
  ];
  for (const tags of queries) {
    const normalized = normalizeLibraryTags(tags);
    const expected = entries
      .filter(item => normalized.every(tag => item.tags.includes(tag)))
      .map(item => item.id);
    assert.deepEqual(library.idsByTags(tags), expected);
    assert.deepEqual(
      library.searchByTags(tags, 7).map(x => x.id),
      expected.slice(0, 7)
    );
  }
  const results = library.searchByTags(['martial', 'rare']);
  assert.equal(results[0].icon, '✦');
  assert.equal(results[0].description, 'A reusable game ability');
  assert.equal('root' in results[0], false, 'the search never copies the property tree');
  results[0].tags.push('corrupted');
  assert.equal(library.searchByTags(['martial', 'rare'])[0].tags.includes('corrupted'), false);
  assert.throws(() => library.searchByTags(['rare'], 0), /limit/);
});

test('updating or removing a library entry updates only its indexed tag and metadata buckets', () => {
  const library = new Library();
  const first = definition('a', ['old', 'Shared'], 'before');
  library.add(first);
  library.add(definition('b', ['shared'], 'before'));
  assert.deepEqual(library.idsByTags(['old']), ['a']);
  assert.deepEqual(library.select({ where: { category: 'before' } }), ['a', 'b']);
  const edited = definition('a', ['new', 'SHARED'], 'after');
  library.update(edited);
  assert.deepEqual(library.idsByTags(['old']), []);
  assert.deepEqual(library.idsByTags(['shared']), ['b', 'a']);
  assert.deepEqual(library.idsByTags(['new']), ['a']);
  assert.deepEqual(library.select({ where: { category: 'after' } }), ['a']);
  assert.deepEqual(library.select({ where: { category: 'before' } }), ['b']);
  library.remove('b');
  assert.deepEqual(library.idsByTags(['shared']), ['a']);
  assert.throws(() => library.update(definition('b', ['old'])), /Unknown definition/);
  assert.throws(() => library.add(definition('a', [])), /Duplicate library definition/);
  assert.throws(() => library.update(definition('a', [''])), /tags/);
  assert.deepEqual(library.idsByTags(['new']), ['a'], 'invalid updates do not corrupt indexes');
});

test('tag-based player choices instantiate only matching definitions and persist across saves', () => {
  const engine = new Engine();
  engine.library.add(definition('ember', ['arcane', 'fire']));
  engine.library.add(definition('frost', ['arcane', 'cold']));
  engine.library.add(definition('blaze', ['arcane', 'fire']));
  engine.registerChoice({ id: 'levelup', count: 1, tags: ['ARCANE', 'FIRE'], placement: 'root' });
  assert.deepEqual(engine.optionsForChoice('levelup'), ['ember', 'blaze']);
  assert.throws(() => engine.choose('levelup', ['frost'], ['learned_frost']), /Ineligible choice/);
  const ids = engine.choose('levelup', ['ember'], ['learned_ember']);
  assert.deepEqual(ids, ['learned_ember']);
  assert.equal(engine.read('learned_ember.power'), 1);
  const restored = Engine.fromGame(JSON.parse(JSON.stringify(engine.exportGame())));
  assert.deepEqual(restored.optionsForChoice('levelup'), ['ember', 'blaze']);
});

test('bounded player choices offer the requested number from an indexed tag pool', () => {
  const engine = new Engine();
  for (let i = 0; i < 8; i++) {
    engine.library.add(definition('skill_' + i, ['skill']));
  }
  engine.registerChoice({ id: 'select_one_of_three', tags: ['skill'], count: 1, offerCount: 3 });
  assert.deepEqual(engine.optionsForChoice('select_one_of_three'), [
    'skill_0',
    'skill_1',
    'skill_2'
  ]);
  assert.throws(
    () => engine.choose('select_one_of_three', ['skill_5'], ['unoffered']),
    /Ineligible choice/
  );
  assert.deepEqual(engine.choose('select_one_of_three', ['skill_1'], ['learned']), ['learned']);
  assert.throws(
    () => engine.registerChoice({ id: 'invalid', count: 2, offerCount: 1 }),
    /offer count/
  );

  engine.registerChoice({
    id: 'explicit_priority',
    tags: ['skill'],
    options: ['skill_6', 'skill_4', 'missing', 'skill_1'],
    count: 1,
    offerCount: 2
  });
  assert.deepEqual(engine.optionsForChoice('explicit_priority'), ['skill_6', 'skill_4']);
  const saved = Engine.fromGame(JSON.parse(JSON.stringify(engine.exportGame())));
  assert.deepEqual(saved.optionsForChoice('select_one_of_three'), [
    'skill_0',
    'skill_1',
    'skill_2'
  ]);
});
