import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  path,
  parts,
  isNumber,
  number,
  text,
  equal,
  expressionRefs,
  checkType,
  matches
} from '../src/engine-utils.js';

test('Engine path and value helpers retain strict validation semantics', () => {
  assert.equal(path('spell/fire', 'damage'), 'spell/fire.damage');
  assert.deepEqual(parts('spell/fire.damage'), ['spell/fire', 'damage']);
  assert.throws(() => parts('.damage'), /Expected property.field/);
  assert.throws(() => parts('spell.'), /Expected property.field/);

  assert.equal(isNumber(3), true);
  assert.equal(isNumber(Infinity), false);
  assert.equal(number(2.5), 2.5);
  assert.throws(() => number(NaN), /Expected finite number/);
  assert.equal(text('Mana'), 'Mana');
  assert.throws(() => text(4), /Expected string/);
  assert.equal(equal(NaN, NaN), true);

  assert.doesNotThrow(() => checkType({ type: 'number' }, 3));
  assert.doesNotThrow(() => checkType({ type: 'json' }, { nested: [1, 2] }));
  assert.throws(() => checkType({ type: 'number' }, 'invalid'), /Type mismatch/);
  assert.throws(() => checkType({ type: 'number' }, Infinity), /Non-finite/);
});

test('Expression reference extraction includes explicit and local fields', () => {
  const refs = new Set<string>();
  expressionRefs(
    {
      op: 'add',
      args: [{ ref: 'stats.hp' }, { op: 'max', args: [{ self: 'bonus' }, { ref: 'stats.hp' }] }]
    },
    refs,
    'spell/fire'
  );

  assert.deepEqual([...refs], ['stats.hp', 'spell/fire.bonus']);
});

test('Change trigger matching remains independent of engine event dispatch', () => {
  const change = { kind: 'value' as const, path: 'stats.hp', old: 9, value: 11 };
  const trigger = (
    test:
      | 'changed'
      | 'increased'
      | 'decreased'
      | 'crossesAbove'
      | 'crossesBelow'
      | 'becomes'
      | 'appears'
      | 'disappears',
    value?: number
  ) => ({ kind: 'field' as const, path: 'stats.hp', test, value });

  assert.equal(matches(trigger('changed'), change), true);
  assert.equal(matches(trigger('increased'), change), true);
  assert.equal(matches(trigger('decreased'), change), false);
  assert.equal(matches(trigger('crossesAbove', 10), change), true);
  assert.equal(matches(trigger('crossesBelow', 10), change), false);
  assert.equal(matches(trigger('becomes', 11), change), true);
  assert.equal(matches(trigger('appears'), change), false);
  assert.equal(matches(trigger('disappears'), change), false);
  assert.equal(matches(trigger('changed'), { ...change, path: 'other.hp' }), false);
});
