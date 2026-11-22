import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../dist/src/engine.js';
import {
  PROPERTY_VALUE_TYPES,
  nativeValueType,
  defaultPropertyValue,
  authoredFieldConfig
} from './value-input.mjs';

test('list and dictionary are explicit authoring types but retain native Engine JSON semantics', () => {
  const engine = new Engine();
  assert.ok(PROPERTY_VALUE_TYPES.list.includes('array'));
  assert.ok(PROPERTY_VALUE_TYPES.dictionary.includes('named'));
  assert.equal(nativeValueType('list'), 'json');
  assert.equal(nativeValueType('dictionary'), 'json');
  assert.deepEqual(defaultPropertyValue('list'), []);
  assert.deepEqual(defaultPropertyValue('dictionary'), {});
  assert.deepEqual(authoredFieldConfig('["Sword", "Shield"]', 'list', engine), {
    type: 'json',
    value: ['Sword', 'Shield']
  });
  assert.deepEqual(authoredFieldConfig('{"Might":14}', 'dictionary', engine), {
    type: 'json',
    value: { Might: 14 }
  });
  assert.throws(() => authoredFieldConfig('{"bad":true}', 'list', engine), /must be a JSON array/);
  assert.throws(() => authoredFieldConfig('[1,2]', 'dictionary', engine), /must be a JSON object/);
  assert.deepEqual(authoredFieldConfig('', 'list', engine, { optional: true }), { type: 'json' });
  engine.add({
    id: 'inventory',
    fields: { value: authoredFieldConfig('["Sword"]', 'list', engine) }
  });
  assert.deepEqual(engine.read('inventory.value'), ['Sword']);
  engine.set('inventory.value', ['Sword', 'Shield']);
  assert.deepEqual(engine.read('inventory.value'), ['Sword', 'Shield']);
});
