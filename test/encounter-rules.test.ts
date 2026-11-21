import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ruleFingerprint, validateAction } from '../src/encounter-rules.js';
import type { EncounterAction } from '../src/encounter.js';

const action = (): EncounterAction => ({
  id: 'strike',
  targets: [{ id: 'victim', min: 1, max: 1 }],
  stages: [{ slot: 'victim', effects: [] }]
});

test('Encounter action fingerprint is stable and changes with rule semantics', () => {
  const definition = action();
  assert.equal(ruleFingerprint(definition), ruleFingerprint(structuredClone(definition)));
  const other = action();
  other.stages[0].effects = [
    { kind: 'fieldAdd', path: { const: 'hp.value' }, value: { const: -2 } }
  ];
  assert.notEqual(ruleFingerprint(definition), ruleFingerprint(other));
});

test('Encounter action validation rejects invalid slots and scheduler controls', () => {
  assert.doesNotThrow(() => validateAction(action()));
  const duplicate = action();
  duplicate.targets.push({ id: 'victim', min: 0, max: 1 });
  assert.throws(() => validateAction(duplicate), /Duplicate target slot/);

  const targetCount = action();
  targetCount.targets[0].min = -1;
  assert.throws(() => validateAction(targetCount), /Invalid target count/);

  const unknownSlot = action();
  unknownSlot.stages[0].slot = 'another';
  assert.throws(() => validateAction(unknownSlot), /Unknown stage target slot/);

  const atomic = action();
  atomic.transaction = 'atomic';
  atomic.stages[0].effects = [
    {
      kind: 'decision',
      prompt: 'Proceed?',
      choices: ['yes'],
      onChoice: { yes: [] }
    }
  ];
  assert.throws(() => validateAction(atomic), /Atomic action cannot contain scheduler control/);

  const conditional = action();
  conditional.queueWhen = { op: 'gt', args: [{ payload: 'speed' }, { const: 0 }] };
  assert.doesNotThrow(() => validateAction(conditional));
});
