import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, R, E, P } from '../src/engine.js';
import { createDemo } from '../examples/fire-strike.js';

const prop = (id: string, value = 0) => ({
  id,
  fields: { value: { type: 'number' as const, value } }
});
test('incremental derived cache and batching: only affected values notify', () => {
  const engine = new Engine();
  engine.add(prop('might', 12));
  engine.add(prop('deftness', 9));
  engine.add({
    id: 'modifier',
    fields: {
      value: {
        type: 'number',
        formula: E('floor', E('div', E('sub', R('might.value'), C(10)), C(2)))
      }
    }
  });
  assert.equal(engine.read('modifier.value'), 1);
  assert.equal(engine.read('deftness.value'), 9);
  const paths: string[] = [];
  engine.subscribeChanges(cs => paths.push(...cs.map(c => c.path)));
  engine.transaction(() => {
    engine.set('might.value', 14);
    engine.set('might.value', 16);
  });
  assert.equal(engine.read('modifier.value'), 3);
  assert.deepEqual(paths.sort(), ['might.value', 'modifier.value']);
});
test('early cutoff: unchanged derived output does not notify its observer', () => {
  const e = new Engine();
  e.add(prop('x', 10));
  e.add({
    id: 'rounded',
    fields: { value: { type: 'number', formula: E('floor', E('div', R('x.value'), C(10))) } }
  });
  assert.equal(e.read('rounded.value'), 1);
  const changes: string[] = [];
  e.subscribeChanges(c => changes.push(...c.map(x => x.path)));
  e.set('x.value', 11);
  assert.deepEqual(changes, ['x.value']);
  assert.equal(e.read('rounded.value'), 1);
});
test('selectors index intersections and metadata mutation; max resolver is not additive', () => {
  const e = new Engine();
  e.add(prop('aura', 2));
  e.add({
    id: 'armor',
    metadata: { category: 'armor', origin: 'mundane' },
    fields: { defense: { type: 'number', value: 5 } }
  });
  e.add({
    id: 'cloak',
    metadata: { category: 'armor', origin: 'arcane' },
    fields: { defense: { type: 'number', value: 5 } }
  });
  e.addModifier({
    id: 'betterDefense',
    source: 'aura',
    selector: { where: { category: 'armor', origin: 'mundane' } },
    field: 'defense',
    mode: 'max',
    amount: C(6)
  });
  e.addModifier({
    id: 'extraDefense',
    source: 'aura',
    selector: { where: { category: 'armor', origin: 'mundane' } },
    field: 'defense',
    mode: 'add',
    amount: R('aura.value'),
    order: 10
  });
  assert.deepEqual(e.select({ where: { category: 'armor', origin: 'mundane' } }), ['armor']);
  assert.equal(e.read('armor.defense'), 8);
  assert.equal(e.read('cloak.defense'), 5);
  e.setMetadata('cloak', 'origin', 'mundane');
  assert.equal(e.read('cloak.defense'), 8);
  e.setMetadata('armor', 'origin', 'arcane');
  assert.equal(e.read('armor.defense'), 5);
  e.activate('aura', false);
  assert.equal(e.read('cloak.defense'), 5);
});
test('multiple suppression reasons retain last visible snapshot and no effective value', () => {
  const e = new Engine();
  e.add(prop('skill', 7));
  assert.equal(e.read('skill.value'), 7);
  e.activate('skill', false, 'anti_magic');
  e.activate('skill', false, 'choice_locked');
  assert.equal(e.read('skill.value'), undefined);
  assert.equal(e.inspect('skill.value').value, 7);
  e.activate('skill', true, 'anti_magic');
  assert.equal(e.active('skill'), false);
  e.activate('skill', true, 'choice_locked');
  assert.equal(e.active('skill'), true);
});
test('formula cycle is attributed, suppressed and recovers when edge changes', () => {
  const e = new Engine();
  e.add(prop('a', 1));
  e.add(prop('b', 2));
  e.read('b.value');
  e.setFormula('a.value', R('b.value'));
  e.setFormula('b.value', R('a.value'));
  assert.equal(e.active('b'), false);
  assert.equal(e.inspect('b.value').value, 2);
  assert.ok(e.diagnostics.some(d => d.code === 'dependency_cycle'));
  e.setFormula('b.value', undefined);
  assert.equal(e.active('b'), true);
  assert.equal(e.read('b.value'), 2);
});
test('dependent formulas observe source deactivation without computing inactive fields', () => {
  const e = new Engine();
  e.add(prop('x', 4));
  e.add({ id: 'y', fields: { value: { type: 'number', formula: E('add', R('x.value'), C(2)) } } });
  assert.equal(e.read('y.value'), 6);
  e.activate('x', false);
  assert.equal(e.read('x.value'), undefined);
  assert.equal(e.read('y.value'), undefined);
  assert.equal(e.inspect('y.value').value, 6);
  e.activate('x', true);
  assert.equal(e.read('y.value'), 6);
});
test('event every N, event registration owned by event and assigned property actions', () => {
  const e = new Engine();
  e.add(prop('hp', 10));
  e.add(prop('rage', 0));
  e.add(prop('perception', 0));
  e.registerEvent({
    id: 'hurt',
    triggers: [{ kind: 'field', path: 'hp.value', test: 'decreased' }],
    policy: { kind: 'everyN', n: 2 },
    actions: [{ kind: 'add', path: 'rage.value', value: C(2) }]
  });
  e.registerEventHandler({
    id: 'perceiveHurt',
    event: 'hurt',
    owner: 'perception',
    order: 1,
    actions: [{ kind: 'add', path: 'perception.value', value: C(1) }]
  });
  e.set('hp.value', 9);
  assert.equal(e.read('rage.value'), 0);
  e.set('hp.value', 8);
  assert.equal(e.read('rage.value'), 2);
  assert.equal(e.read('perception.value'), 1);
  e.activate('perception', false);
  e.set('hp.value', 7);
  e.set('hp.value', 6);
  assert.equal(e.read('rage.value'), 4);
  assert.equal(e.inspect('perception.value').value, 1);
});
test('event threshold crossing, magnitude accumulation, rearm policies', () => {
  const e = new Engine();
  e.add(prop('hp', 20));
  e.add(prop('cross', 0));
  e.add(prop('times', 0));
  e.add(prop('rearm', 0));
  e.registerEvent({
    id: 'low',
    triggers: [{ kind: 'field', path: 'hp.value', test: 'crossesBelow', value: 10 }],
    actions: [{ kind: 'add', path: 'cross.value', value: C(1) }]
  });
  e.registerEvent({
    id: 'magnitude',
    triggers: [{ kind: 'field', path: 'hp.value', test: 'decreased' }],
    policy: { kind: 'magnitude', n: 4, path: 'hp.value' },
    actions: [{ kind: 'add', path: 'times.value', value: C(1) }]
  });
  e.registerEvent({
    id: 'once',
    triggers: [{ kind: 'field', path: 'hp.value', test: 'crossesBelow', value: 10 }],
    policy: {
      kind: 'rearm',
      rearm: { kind: 'field', path: 'hp.value', test: 'crossesAbove', value: 14 }
    },
    actions: [{ kind: 'add', path: 'rearm.value', value: C(1) }]
  });
  e.set('hp.value', 9);
  assert.equal(e.read('cross.value'), 1);
  assert.equal(e.read('times.value'), 2);
  assert.equal(e.read('rearm.value'), 1);
  e.set('hp.value', 17);
  e.set('hp.value', 9);
  assert.equal(e.read('rearm.value'), 2);
});
test('choice library + subtree instantiated under chosen parent, no partial duplicate', () => {
  const e = new Engine();
  e.add(prop('abilities'));
  e.library.add({
    id: 'fire_skill',
    metadata: { origin: 'arcane', category: 'ability' },
    root: {
      key: 'root',
      name: 'Fire Skill',
      fields: { potency: { type: 'number', value: 1 } },
      children: [{ key: 'effect', fields: { duration: { type: 'number', value: 2 } } }]
    }
  });
  e.library.add({
    id: 'water_skill',
    metadata: { origin: 'primal' },
    root: { key: 'root', fields: { value: { type: 'number', value: 3 } } }
  });
  e.registerChoice({
    id: 'learn',
    count: 1,
    eligibility: { where: { origin: 'arcane' } },
    placement: 'chosenParent'
  });
  assert.deepEqual(e.optionsForChoice('learn'), ['fire_skill']);
  assert.throws(
    () => e.choose('learn', ['water_skill'], ['mySkill'], undefined, 'abilities'),
    /Ineligible/
  );
  assert.deepEqual(e.choose('learn', ['fire_skill'], ['mySkill'], undefined, 'abilities'), [
    'mySkill',
    'mySkill/effect'
  ]);
  assert.equal(e.require('mySkill').parent, 'abilities');
  assert.equal(e.require('mySkill/effect').parent, 'mySkill');
  assert.throws(
    () => e.choose('learn', ['fire_skill'], ['mySkill'], undefined, 'abilities'),
    /Duplicate/
  );
});
test('UI hierarchy and character hierarchy independent: move parent without changing values', () => {
  const e = new Engine();
  e.add(prop('first'));
  e.add(prop('second'));
  e.add({ ...prop('child', 4), parent: 'first' });
  const snap = e.read('child.value');
  e.move('child', 'second');
  assert.equal(e.read('child.value'), snap);
  assert.equal(e.require('child').parent, 'second');
  assert.throws(() => e.move('second', 'child'), /Parent cycle/);
});
test('selector one-time set or add versus ongoing modifier', () => {
  const e = new Engine();
  e.add({
    id: 'a',
    metadata: { category: 'armor' },
    fields: { defense: { type: 'number', value: 4 } }
  });
  e.add({
    id: 'b',
    metadata: { category: 'armor' },
    fields: { defense: { type: 'number', value: 2 } }
  });
  e.command({
    kind: 'selectAdd',
    selector: { where: { category: 'armor' } },
    field: 'defense',
    value: C(2)
  });
  assert.equal(e.read('a.defense'), 6);
  assert.equal(e.read('b.defense'), 4);
  e.add({
    id: 'c',
    metadata: { category: 'armor' },
    fields: { defense: { type: 'number', value: 2 } }
  });
  assert.equal(e.read('c.defense'), 2);
});
test('Fire Strike reaction is faster and parent resumes at exactly next target-owned handler', () => {
  const { engine: e, presentation: p } = createDemo();
  assert.deepEqual(
    [...(e.groups.get('defender')?.get('damage') ?? [])],
    ['counter_reaction', 'heat_resistance', 'third_handler']
  );
  const op = e.submit({
    definition: 'fire_strike',
    source: 'attacker',
    target: 'defender',
    speed: 5,
    payload: {
      type: 'heat',
      potency: 1,
      amount: 10,
      hpPath: 'defender.hp',
      attackerHpPath: 'attacker.hp'
    }
  });
  assert.equal(e.run().status, 'waiting');
  assert.equal(op.handlerIndex, 1);
  e.decide(op.id, 'yes');
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('attacker.hp'), 27);
  assert.equal(e.read('defender.hp'), 25);
  assert.equal(e.read('afterCounter.times'), 1);
  assert.equal(op.payload.amount, 5);
  assert.ok(
    e.log.indexOf('Completed counter_strike op_2') < e.log.indexOf('Completed fire_strike op_1')
  );
  p.dispose();
});
test('lower-Speed child queues behind the parent, equal-Speed tie uses creation order', () => {
  const e = new Engine({ retainCompletedOperations: true });
  e.add(prop('source'));
  e.add(prop('target'));
  e.add(prop('handler'));
  e.registerOperationDefinition({
    id: 'main',
    triggers: [{ on: 'target', group: 'g' }],
    apply: [{ kind: 'fieldAdd', path: C('target.value'), value: C(1) }]
  });
  e.registerOperationDefinition({
    id: 'child',
    triggers: [],
    apply: [{ kind: 'fieldAdd', path: C('source.value'), value: C(1) }]
  });
  e.registerHandler({
    id: 'h',
    owner: 'handler',
    target: 'target',
    group: 'g',
    order: 1,
    effects: [
      {
        kind: 'submit',
        definition: 'child',
        source: { actor: 'target' },
        target: { actor: 'source' },
        speed: C(3),
        payload: {}
      }
    ]
  });
  e.submit({ definition: 'main', source: 'source', target: 'target', speed: 5, payload: {} });
  assert.equal(e.run().status, 'idle');
  assert.ok(e.log.indexOf('Completed main op_1') < e.log.indexOf('Completed child op_2'));
});
test('explicit setup barrier prevents scheduling partially prepared operations', () => {
  const e = new Engine();
  e.registerOperationDefinition({ id: 'one', triggers: [], apply: [] });
  const pending = e.beginOperation({
    definition: 'one',
    source: 'a',
    target: 'b',
    speed: 1,
    payload: {}
  });
  assert.equal(pending.state, 'setup');
  assert.equal(e.run().status, 'setup');
  e.sealOperation(pending.id);
  assert.equal(e.run().status, 'idle');
});
test('direct property trigger does not scan entire handler group', () => {
  const e = new Engine();
  e.add(prop('owner'));
  e.add(prop('save'));
  e.add(prop('other'));
  e.add(prop('test'));
  e.registerOperationDefinition({
    id: 'saveThrow',
    triggers: [{ on: 'target', property: 'save' }],
    apply: []
  });
  e.registerHandler({
    id: 'specific',
    owner: 'save',
    target: 'owner',
    group: 'saving',
    order: 1,
    effects: [{ kind: 'fieldAdd', path: C('test.value'), value: C(1) }]
  });
  e.registerHandler({
    id: 'unrelated',
    owner: 'other',
    target: 'owner',
    group: 'saving',
    order: 2,
    effects: [{ kind: 'fieldAdd', path: C('test.value'), value: C(100) }]
  });
  e.submit({ definition: 'saveThrow', source: 'other', target: 'owner', speed: 1, payload: {} });
  e.run();
  assert.equal(e.read('test.value'), 1);
});
test('inactive property cannot contribute an operation handler', () => {
  const e = new Engine();
  e.add(prop('owner'));
  e.add(prop('resist'));
  e.add(prop('hp', 10));
  e.registerOperationDefinition({
    id: 'hit',
    triggers: [{ on: 'target', group: 'damage' }],
    apply: [{ kind: 'fieldAdd', path: C('hp.value'), value: E('neg', P('amount')) }]
  });
  e.registerHandler({
    id: 'r',
    owner: 'resist',
    target: 'owner',
    group: 'damage',
    order: 1,
    effects: [{ kind: 'payloadSet', key: 'amount', value: C(0) }]
  });
  e.activate('resist', false);
  e.submit({
    definition: 'hit',
    source: 'owner',
    target: 'owner',
    speed: 1,
    payload: { amount: 3 }
  });
  e.run();
  assert.equal(e.read('hp.value'), 7);
});
test('cancelled handler prevents final application', () => {
  const e = new Engine();
  e.add(prop('a'));
  e.add(prop('cancel'));
  e.registerOperationDefinition({
    id: 'hit',
    triggers: [{ on: 'target', group: 'g' }],
    apply: [{ kind: 'fieldAdd', path: C('a.value'), value: C(10) }]
  });
  e.registerHandler({
    id: 'stop',
    owner: 'cancel',
    target: 'a',
    group: 'g',
    order: 1,
    effects: [{ kind: 'cancel' }]
  });
  e.submit({ definition: 'hit', source: 'a', target: 'a', speed: 2, payload: {} });
  e.run();
  assert.equal(e.read('a.value'), 0);
});
test('exports character without layout or runtime operation history', () => {
  const { engine, presentation } = createDemo();
  const exported = engine.exportCharacter();
  assert.equal(exported.version, 1);
  assert.equal(exported.properties.length, 10);
  assert.equal('tabs' in exported, false);
  assert.equal('operations' in exported, false);
  presentation.dispose();
});
test('a modifier-created cycle suppresses its SOURCE, not the modified target', () => {
  const e = new Engine();
  e.add(prop('aura', 3));
  e.add({ id: 'armor', fields: { defense: { type: 'number', value: 6 } } });
  e.read('armor.defense');
  e.addModifier({
    id: 'badBoost',
    source: 'aura',
    target: 'armor.defense',
    mode: 'add',
    amount: R('armor.defense')
  });
  assert.equal(e.active('aura'), false);
  assert.equal(e.active('armor'), true);
  assert.equal(e.read('armor.defense'), 6);
  e.removeModifier('badBoost');
  assert.equal(e.active('aura'), true);
  assert.equal(e.read('armor.defense'), 6);
});
test('deep linear dependency graphs avoid call stack exhaustion', () => {
  const e = new Engine({ maxLog: 0 });
  const n = 2000;
  for (let i = 0; i < n; i++) {
    e.add({
      id: `n${i}`,
      fields: {
        value:
          i === 0
            ? { type: 'number', value: 1 }
            : { type: 'number', formula: E('add', R(`n${i - 1}.value`), C(1)) }
      }
    });
  }
  assert.equal(e.read(`n${n - 1}.value`), n);
  e.set('n0.value', 4);
  assert.equal(e.read(`n${n - 1}.value`), n + 3);
});
test('creating and removing properties generates appears/disappears field events', () => {
  const e = new Engine();
  e.add(prop('notifier'));
  e.registerEvent({
    id: 'appeared',
    triggers: [{ kind: 'field', path: 'new.value', test: 'appears' }],
    actions: [{ kind: 'add', path: 'notifier.value', value: C(1) }]
  });
  e.add(prop('new', 8));
  assert.equal(e.read('notifier.value'), 1);
  e.remove('new');
  assert.equal(e.read('notifier.value'), 1);
});
test('metadata-triggered selector attachment detects and suppresses modifier cycles', () => {
  const e = new Engine();
  e.add(prop('aura'));
  e.add({
    id: 'armor',
    metadata: { category: 'ordinary' },
    fields: { defense: { type: 'number', value: 6 } }
  });
  e.addModifier({
    id: 'risky',
    source: 'aura',
    selector: { where: { category: 'armor' } },
    field: 'defense',
    mode: 'add',
    amount: R('armor.defense')
  });
  assert.equal(e.active('aura'), true);
  e.setMetadata('armor', 'category', 'armor');
  assert.equal(e.active('aura'), false);
  assert.equal(e.read('armor.defense'), 6);
  e.setMetadata('armor', 'category', 'ordinary');
  assert.equal(e.active('aura'), true);
});
test('character snapshot round trip preserves modifiers, handlers and inactive suppression', () => {
  const a = new Engine();
  a.add(prop('aura', 3));
  a.add({ id: 'armor', fields: { defense: { type: 'number', value: 6 } } });
  a.addModifier({
    id: 'boost',
    source: 'aura',
    target: 'armor.defense',
    mode: 'add',
    amount: R('aura.value')
  });
  a.registerEvent({ id: 'save', triggers: [{ kind: 'manual' }], actions: [] });
  a.activate('aura', false, 'magic_blocked');
  const b = Engine.fromCharacter(JSON.parse(JSON.stringify(a.exportCharacter())));
  assert.equal(b.read('armor.defense'), 6);
  assert.equal(b.active('aura'), false);
  assert.equal(b.events.has('save'), true);
  b.activate('aura', true, 'magic_blocked');
  assert.equal(b.read('armor.defense'), 9);
});
test('choice property consumption retains it visibly inactive', () => {
  const e = new Engine();
  e.add(prop('choice'));
  e.library.add({
    id: 'skill',
    root: { key: 'ability', fields: { value: { type: 'number', value: 1 } } }
  });
  e.registerChoice({ id: 'learn', choiceProperty: 'choice', options: ['skill'] });
  e.choose('learn', ['skill'], ['learned']);
  assert.equal(e.active('choice'), false);
  assert.equal(e.read('learned.value'), 1);
  assert.throws(() => e.choose('learn', ['skill'], ['another']), /consumed/);
});
test('dynamic field creation and name edits are structural, not a whole-sheet recalculation', () => {
  const e = new Engine();
  e.add(prop('character'));
  e.addField('character', 'current', { type: 'number', value: 20 });
  assert.equal(e.read('character.current'), 20);
  e.rename('character', 'Hero');
  assert.equal(e.require('character').name, 'Hero');
  e.removeField('character', 'current');
  assert.equal(e.read('character.current'), undefined);
});

test('slower reaction does not suspend the active faster operation at a handler boundary', () => {
  const e = new Engine({ retainCompletedOperations: true });
  e.add(prop('source'));
  e.add(prop('target'));
  e.add(prop('reaction_owner'));
  e.registerOperationDefinition({
    id: 'primary',
    triggers: [{ on: 'target', group: 'responses' }],
    apply: []
  });
  e.registerOperationDefinition({
    id: 'reaction',
    triggers: [],
    apply: [{ kind: 'fieldAdd', path: C('source.value'), value: C(100) }]
  });
  e.registerHandler({
    id: 'spawn',
    owner: 'reaction_owner',
    target: 'target',
    group: 'responses',
    order: 1,
    effects: [
      {
        kind: 'submit',
        definition: 'reaction',
        source: { actor: 'source' },
        target: { actor: 'target' },
        speed: C(2),
        payload: {}
      }
    ]
  });
  e.registerHandler({
    id: 'followup',
    owner: 'reaction_owner',
    target: 'target',
    group: 'responses',
    order: 2,
    effects: [{ kind: 'fieldAdd', path: C('target.value'), value: C(1) }]
  });
  e.submit({ definition: 'primary', source: 'source', target: 'target', speed: 8, payload: {} });
  assert.equal(e.run(2).status, 'limit');
  assert.equal(e.read('target.value'), 1, 'parent must continue directly to its next handler');
  assert.equal(e.read('source.value'), 0, 'slower reaction should not run during this slice');
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('source.value'), 100);
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed primary')) <
      e.log.findIndex(x => x.startsWith('Completed reaction'))
  );
});
test('faster child reaction interrupts the parent at the next handler boundary', () => {
  const e = new Engine({ retainCompletedOperations: true });
  e.add(prop('source'));
  e.add(prop('target'));
  e.add(prop('reaction_owner'));
  e.registerOperationDefinition({
    id: 'primary',
    triggers: [{ on: 'target', group: 'responses' }],
    apply: []
  });
  e.registerOperationDefinition({
    id: 'reaction',
    triggers: [],
    apply: [{ kind: 'fieldAdd', path: C('source.value'), value: C(100) }]
  });
  e.registerHandler({
    id: 'spawn',
    owner: 'reaction_owner',
    target: 'target',
    group: 'responses',
    order: 1,
    effects: [
      {
        kind: 'submit',
        definition: 'reaction',
        source: { actor: 'source' },
        target: { actor: 'target' },
        speed: C(10),
        payload: {}
      }
    ]
  });
  e.registerHandler({
    id: 'followup',
    owner: 'reaction_owner',
    target: 'target',
    group: 'responses',
    order: 2,
    effects: [{ kind: 'fieldAdd', path: C('target.value'), value: C(1) }]
  });
  e.submit({ definition: 'primary', source: 'source', target: 'target', speed: 8, payload: {} });
  assert.equal(e.run(2).status, 'limit');
  assert.equal(e.read('target.value'), 0, 'parent next handler must wait for faster reaction');
  assert.equal(e.read('source.value'), 100, 'faster reaction should execute first');
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('target.value'), 1);
});
