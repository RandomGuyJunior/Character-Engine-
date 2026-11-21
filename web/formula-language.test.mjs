import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileFormula,
  parseAuthoredValue,
  resolveFormulaReference
} from './formula-language.mjs';
const engine = {
  propertyIds: () => ['hp1', 'mana1', 'end1', 'level1'],
  getPropertyName: id => ({ hp1: 'HP', mana1: 'Mana', end1: 'Endurance', level1: 'Level' })[id],
  require: id => ({
    fields: {
      hp1: { value: { type: 'number' } },
      mana1: { value: { type: 'number' }, current: { type: 'number' } },
      end1: { value: { type: 'number' } },
      level1: { value: { type: 'number' } }
    }[id]
  })
};
test('reference resolution uses stable ID paths and aliases', () => {
  assert.equal(resolveFormulaReference('HP', engine), 'hp1.value');
  assert.equal(resolveFormulaReference('mana.current', engine), 'mana1.current');
  assert.equal(resolveFormulaReference('mana1.current', engine), 'mana1.current');
  const named = {
    ...engine,
    getPropertyName: id => (id === 'hp1' ? 'Hit Points' : engine.getPropertyName(id))
  };
  assert.equal(resolveFormulaReference('`Hit Points`', named), 'hp1.value');
  assert.deepEqual(compileFormula('`Hit Points` + 3', named), {
    op: 'add',
    args: [{ ref: 'hp1.value' }, { const: 3 }]
  });
});
test('formula compiler honors precedence, unary operators and functions', () => {
  assert.deepEqual(compileFormula('Endurance + Level * 4', engine), {
    op: 'add',
    args: [{ ref: 'end1.value' }, { op: 'mul', args: [{ ref: 'level1.value' }, { const: 4 }] }]
  });
  assert.deepEqual(compileFormula('=max(0, mana.current - 5)', engine), {
    op: 'max',
    args: [{ const: 0 }, { op: 'sub', args: [{ ref: 'mana1.current' }, { const: 5 }] }]
  });
  assert.deepEqual(compileFormula('!(HP <= 0)', engine), {
    op: 'not',
    args: [{ op: 'lte', args: [{ ref: 'hp1.value' }, { const: 0 }] }]
  });
});
test('literal and formula modes are distinct', () => {
  assert.deepEqual(parseAuthoredValue('21', 'number', engine), { kind: 'literal', value: 21 });
  assert.deepEqual(parseAuthoredValue('=21', 'number', engine), {
    kind: 'formula',
    formula: { const: 21 }
  });
  assert.deepEqual(parseAuthoredValue('HP', 'string', engine), { kind: 'literal', value: 'HP' });
  assert.deepEqual(parseAuthoredValue('=HP', 'number', engine), {
    kind: 'formula',
    formula: { ref: 'hp1.value' }
  });
});
test('ambiguous and unknown references are rejected', () => {
  const names = {
    ...engine,
    getPropertyName: id => (id === 'level1' ? 'Mana' : engine.getPropertyName(id))
  };
  assert.throws(() => compileFormula('mana', names), /Ambiguous/);
  assert.throws(() => compileFormula('missing + 1', engine), /Unknown/);
  assert.throws(() => compileFormula('process.exit()', engine));
  assert.throws(() => compileFormula('HP + (', engine));
  assert.throws(() => compileFormula('HP + 1'.repeat(200), engine), /too many tokens|too long/);
});
