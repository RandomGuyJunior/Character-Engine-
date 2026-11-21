import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, E, R } from '../dist/src/engine.js';
import { FormulaSuggestionIndex } from './formula-index.mjs';
import { formatFormula } from './formula-display.mjs';
import { compileFormula } from './formula-language.mjs';

function fixture() {
  const engine = new Engine();
  engine.add({
    id: 'hp_id',
    name: 'Health',
    fields: {
      value: { type: 'number', value: 12 },
      maximum: { type: 'number', value: 20 }
    }
  });
  engine.add({
    id: 'armor_id',
    name: 'Armor',
    fields: {
      value: { type: 'number', value: 3 }
    }
  });
  const index = new FormulaSuggestionIndex();
  index.load(engine, 'character_one');
  return { engine, index };
}

test('formatted formulas compile back to their stable Engine references', () => {
  const { engine, index } = fixture();
  const original = E('add', R('hp_id.value'), E('mul', C(2), R('armor_id.value')));
  const shown = formatFormula(original, engine, index);
  assert.equal(shown, '(Health + (2 * Armor))');
  assert.deepEqual(compileFormula(shown, engine), original);
  assert.equal(formatFormula(E('neg', R('hp_id.maximum')), engine, index), '-(Health.maximum)');
  assert.equal(formatFormula(E('max', R('hp_id.value'), C(8)), engine, index), 'max(Health, 8)');
});

test('duplicate display names do not rewrite formulas to the wrong properties', () => {
  const { engine, index } = fixture();
  engine.rename('armor_id', 'Health');
  index.update(engine, [{ kind: 'property.rename', id: 'armor_id' }]);
  const formula = E('sub', R('hp_id.value'), R('armor_id.value'));
  const shown = formatFormula(formula, engine, index);
  assert.equal(shown, '(hp_id - armor_id)');
  assert.deepEqual(compileFormula(shown, engine), formula);
  assert.equal(formatFormula(R('missing.value'), engine, index), 'missing.value');
});
