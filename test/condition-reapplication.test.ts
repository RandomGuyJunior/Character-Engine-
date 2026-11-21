import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';

function character() {
  const engine = new Engine();
  engine.addMany([
    { id: 'ward', fields: { potency: { type: 'number', value: 0 } } },
    { id: 'character', fields: { speed: { type: 'number', value: 10 } } },
    { id: 'target', fields: { defense: { type: 'number', value: 3 } } }
  ]);
  engine.registerMergeGroup({ id: 'ward-group', output: 'ward.potency', strategy: 'binary' });
  return engine;
}
function definition(
  id: string,
  reapply: 'reject' | 'refresh' | 'extend' | 'replace',
  effects = false
) {
  return {
    id,
    reapply,
    contributions: [{ group: 'ward-group', potency: 2 }],
    duration: { event: 'round', ticks: 3 },
    effects: effects
      ? [
          {
            kind: 'modifier' as const,
            target: 'character.speed',
            mode: 'add' as const,
            amount: C(2)
          }
        ]
      : []
  };
}
test('default policy preserves old duplicate-instance rejection and independent source stacking', () => {
  const engine = character();
  engine.registerCondition({
    id: 'ward',
    contributions: [{ group: 'ward-group', potency: 2 }],
    duration: { event: 'round', ticks: 2 }
  });
  engine.applyCondition({ id: 'ward-1', definition: 'ward', source: 'spell' });
  engine.applyCondition({ id: 'ward-2', definition: 'ward', source: 'trap' });
  assert.equal(engine.read('ward.potency'), 3);
  assert.throws(
    () => engine.applyCondition({ id: 'ward-1', definition: 'ward', source: 'spell' }),
    /Duplicate condition instance/
  );
  assert.equal(engine.merging.getCondition('ward-1')?.remaining, 2);
  assert.equal(engine.merging.count('ward-group'), 2);
  engine.removeCondition('ward-1');
  assert.equal(engine.read('ward.potency'), 2);
});
test('refresh resets remaining duration without duplicating contributions or temporary effects', () => {
  const e = character();
  e.registerCondition(definition('ward', 'refresh', true));
  e.applyCondition({ id: 'x', definition: 'ward', source: 'caster' });
  e.advanceConditions('round');
  assert.equal(e.merging.getCondition('x')?.remaining, 2);
  const revision = e.revision;
  e.applyCondition({ id: 'x', definition: 'ward', source: 'caster' });
  assert.equal(e.merging.getCondition('x')?.remaining, 3);
  assert.equal(e.merging.count('ward-group'), 1);
  assert.equal(e.read('character.speed'), 12);
  assert.equal(e.revision, revision, 'renewal must not publish unchanged effective fields');
  e.advanceConditions('round');
  e.advanceConditions('round');
  assert.equal(e.merging.getCondition('x')?.remaining, 1);
  e.advanceConditions('round');
  assert.equal(e.merging.getCondition('x'), undefined);
  assert.equal(e.read('character.speed'), 10);
});
test('extend adds new ticks to the current duration, preserves inactive effects, and expires once', () => {
  const e = character();
  e.registerCondition(definition('ward', 'extend', true));
  e.applyCondition({ id: 'x', definition: 'ward', source: 'caster' });
  e.setConditionActive('x', false);
  assert.equal(e.read('ward.potency'), 0);
  assert.equal(e.read('character.speed'), 10);
  e.advanceConditions('round');
  e.applyCondition({ id: 'x', definition: 'ward', source: 'caster', remaining: 4 });
  assert.equal(e.merging.getCondition('x')?.remaining, 6);
  assert.equal(e.merging.getCondition('x')?.active, false);
  e.setConditionActive('x', true);
  assert.equal(e.read('ward.potency'), 2);
  assert.equal(e.read('character.speed'), 12);
  for (let i = 0; i < 6; i++) {
    e.advanceConditions('round');
  }
  assert.equal(e.merging.getCondition('x'), undefined);
  assert.equal(e.read('ward.potency'), 0);
  assert.equal(e.read('character.speed'), 10);
});
test('replace changes source, resets lifetime and reinstalls effects exactly once', () => {
  const e = character();
  e.registerCondition(definition('ward', 'replace', true));
  e.applyCondition({ id: 'x', definition: 'ward', source: 'first' });
  e.advanceConditions('round');
  e.applyCondition({ id: 'x', definition: 'ward', source: 'second', remaining: 5 });
  assert.equal(e.merging.getCondition('x')?.source, 'second');
  assert.equal(e.merging.getCondition('x')?.remaining, 5);
  assert.equal(e.merging.count('ward-group'), 1);
  assert.equal(e.read('character.speed'), 12);
  for (let i = 0; i < 5; i++) {
    e.advanceConditions('round');
  }
  assert.equal(e.read('character.speed'), 10);
  assert.equal(e.read('ward.potency'), 0);
});
test('replace failure after uninstallation restores the original condition, source, timer and effects', () => {
  const e = character();
  e.registerCondition(definition('ward', 'replace', true));
  e.applyCondition({ id: 'x', definition: 'ward', source: 'first' });
  e.advanceConditions('round');
  assert.throws(
    () => e.applyCondition({ id: 'x', definition: 'ward', source: 'second', remaining: 0 }),
    /Remaining duration must be a positive safe integer/
  );
  assert.deepEqual(e.merging.getCondition('x'), {
    id: 'x',
    definition: 'ward',
    source: 'first',
    remaining: 2,
    active: true
  });
  assert.equal(e.merging.count('ward-group'), 1);
  assert.equal(e.read('character.speed'), 12);
  assert.equal(e.read('ward.potency'), 2);
});
test('renewal failure does not mutate duration or source identity', () => {
  const e = character();
  e.registerCondition(definition('ward', 'extend'));
  e.applyCondition({ id: 'x', definition: 'ward', source: 'caster' });
  assert.throws(
    () => e.applyCondition({ id: 'x', definition: 'ward', source: 'other' }),
    /source mismatch/
  );
  assert.throws(
    () =>
      e.applyCondition({
        id: 'x',
        definition: 'ward',
        source: 'caster',
        remaining: Number.MAX_SAFE_INTEGER
      }),
    /Resulting duration must be a positive safe integer/
  );
  assert.equal(e.merging.getCondition('x')?.remaining, 3);
});
test('invalid reapplication configurations reject at registration before any effects are installed', () => {
  const e = character();
  assert.throws(
    () => e.registerCondition({ ...definition('a', 'refresh'), duration: undefined }),
    /requires a duration/
  );
  assert.throws(
    () => e.registerCondition({ ...definition('b', 'extend'), duration: undefined }),
    /requires a duration/
  );
  assert.throws(
    () => e.registerCondition({ ...definition('c', 'refresh'), reapply: 'invalid' as 'refresh' }),
    /Unsupported/
  );
  assert.equal(e.merging.getCondition('x'), undefined);
});
test('save and restore preserve the renewal policy and expiration schedule', () => {
  const e = character();
  e.registerCondition(definition('ward', 'refresh'));
  e.applyCondition({ id: 'x', definition: 'ward', source: 'caster' });
  e.advanceConditions('round');
  const restored = Engine.fromGame(JSON.parse(JSON.stringify(e.exportGame())));
  restored.applyCondition({ id: 'x', definition: 'ward', source: 'caster' });
  assert.equal(restored.merging.getCondition('x')?.remaining, 3);
  restored.advanceConditions('round');
  restored.advanceConditions('round');
  restored.advanceConditions('round');
  assert.equal(restored.merging.getCondition('x'), undefined);
});
test('operation effect uses definition reapplication when target instance already exists', () => {
  const e = character();
  e.registerCondition(definition('ward', 'refresh'));
  e.registerOperationDefinition({
    id: 'cast',
    triggers: [],
    apply: [
      {
        kind: 'applyCondition',
        definition: 'ward',
        id: C('x'),
        source: C('caster')
      }
    ]
  });
  const submit = () =>
    e.submit({ definition: 'cast', source: 'character', target: 'target', speed: 1, payload: {} });
  submit();
  assert.equal(e.run().status, 'idle');
  e.advanceConditions('round');
  assert.equal(e.merging.getCondition('x')?.remaining, 2);
  submit();
  assert.equal(e.run().status, 'idle');
  assert.equal(e.merging.getCondition('x')?.remaining, 3);
  assert.equal(e.merging.count('ward-group'), 1);
});
