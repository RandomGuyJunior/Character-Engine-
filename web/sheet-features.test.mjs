import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../dist/src/engine.js';
import {
  FEATURES,
  linkedProperties,
  elementFeatures,
  fieldSuggestions,
  interpolate,
  valueForLinkedPath,
  addFeature,
  removeFeature,
  isChangedValue
} from './sheet-features.mjs';
function example() {
  const engine = new Engine();
  engine.addMany([
    {
      id: 'hp',
      name: 'Health',
      fields: {
        current: { type: 'number', value: 13 },
        maximum: { type: 'number', value: 20 }
      }
    },
    { id: 'might', name: 'Might', fields: { score: { type: 'number', value: 16 } } },
    { id: 'secret', name: 'Secret', fields: { value: { type: 'string', value: 'private' } } }
  ]);
  return engine;
}
test('UI links are explicit property references, not Engine calculation nodes', () => {
  const engine = example();
  const spec = { id: 'widget', props: { linkedProperties: ['hp', 'might', 'hp'], features: [] } };
  assert.deepEqual(linkedProperties(spec), ['hp', 'might']);
  assert.deepEqual(
    fieldSuggestions(engine, linkedProperties(spec)).map(x => x.path),
    ['Health.current', 'Health.maximum', 'Might.score']
  );
  assert.equal(
    interpolate(
      'HP {{hp.current}} / {{hp.maximum}} · Might {{might.score}}',
      engine,
      linkedProperties(spec)
    ),
    'HP 13 / 20 · Might 16'
  );
  assert.equal(interpolate('Hidden {{secret.value}}', engine, linkedProperties(spec)), 'Hidden —');
  assert.equal(interpolate('Unknown {{hp.missing}}', engine, linkedProperties(spec)), 'Unknown —');
  assert.equal(valueForLinkedPath('hp.current', engine, linkedProperties(spec)), 13);
  assert.equal(valueForLinkedPath('secret.value', engine, linkedProperties(spec)), undefined);
  const before = engine.revision;
  engine.set('hp.current', 15);
  assert.equal(interpolate('{{hp.current}}', engine, linkedProperties(spec)), '15');
  assert.equal(engine.revision, before + 1);
  assert.deepEqual(engine.propertyIds(), ['hp', 'might', 'secret']);
  assert.equal(interpolate('{{Health.current}} / {{Health.maximum}}', engine, ['hp']), '15 / 20');
  assert.equal(interpolate('{{Might.score}}', engine, ['might']), '16');
  assert.equal(interpolate('{{Health.current}}', engine, ['might']), '—');
  assert.equal(valueForLinkedPath('Health.maximum', engine, ['hp']), 20);
});
test('opt-in features preserve order and make no default or phantom feature fields', () => {
  const original = {
    id: 'widget',
    type: 'text',
    props: { linkedProperties: ['hp'], features: [] }
  };
  assert.deepEqual(elementFeatures(original), []);
  const bar = addFeature(original, 'bar');
  assert.deepEqual(elementFeatures(bar), ['bar']);
  const tooltip = addFeature(bar, 'tooltip');
  assert.deepEqual(elementFeatures(tooltip), ['bar', 'tooltip']);
  assert.deepEqual(elementFeatures(addFeature(tooltip, 'bar')), ['bar', 'tooltip']);
  assert.deepEqual(elementFeatures(removeFeature(tooltip, 'bar')), ['tooltip']);
  assert.deepEqual(original.props.features, []);
  assert.equal(Object.hasOwn(FEATURES, 'comparison'), false);
  assert.throws(() => addFeature(original, 'unknown'), /Unsupported UI feature/);
});
test('UI only treats actual field-value changes as display refreshes', () => {
  assert.equal(isChangedValue({ kind: 'value', old: 10, value: 10 }), false);
  assert.equal(isChangedValue({ kind: 'value', old: 10, value: 11 }), true);
  assert.equal(isChangedValue({ kind: 'structure', old: 10, value: 11 }), false);
  assert.equal(isChangedValue({ kind: 'metadata', old: 'a', value: 'b' }), false);
  assert.equal(
    isChangedValue({
      kind: 'value',
      old: { hp: 10, tags: ['a', 'b'] },
      value: { tags: ['a', 'b'], hp: 10 }
    }),
    false
  );
  assert.equal(isChangedValue({ kind: 'value', old: { hp: 10 }, value: { hp: 11 } }), true);
});
test('an empty property has no implicit subvalue and can be linked without modifying it', () => {
  const engine = new Engine();
  engine.add({ id: 'empty', name: 'Nothing assigned', fields: {} });
  assert.deepEqual(engine.require('empty').fields, {});
  assert.deepEqual(fieldSuggestions(engine, ['empty']), []);
  assert.deepEqual(linkedProperties({ props: { linkedProperties: ['empty'] } }), ['empty']);
  engine.addField('empty', 'score', { type: 'number', value: 9 });
  assert.equal(interpolate('{{empty.score}}', engine, ['empty']), '9');
});

test('a primary property is referenced by its unique display name without a .value suffix', () => {
  const engine = new Engine();
  engine.add({
    id: 'prop_1',
    name: 'Mana',
    fields: { value: { type: 'number', value: 8 }, current: { type: 'number', value: 5 } }
  });
  assert.equal(interpolate('{{Mana}} / {{Mana.current}}', engine, ['prop_1']), '8 / 5');
  assert.equal(interpolate('{{prop_1}}', engine, ['prop_1']), '8');
  assert.equal(valueForLinkedPath('Mana', engine, ['prop_1']), 8);
  assert.deepEqual(
    fieldSuggestions(engine, ['prop_1']).map(x => x.path),
    ['Mana', 'Mana.current']
  );
  engine.add({ id: 'prop_2', name: 'Mana', fields: { value: { type: 'number', value: 42 } } });
  assert.equal(interpolate('{{Mana}}', engine, ['prop_1', 'prop_2']), '—');
  assert.equal(interpolate('{{prop_1.value}}', engine, ['prop_1', 'prop_2']), '8');
});
