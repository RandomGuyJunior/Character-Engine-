import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, E, P, S } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';
import { createEncounterDemo, lifeSiphonInput } from '../examples/encounter-life-siphon.js';
import type { EncounterAction } from '../src/encounter.js';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hp = (e: Encounter, id: string) => e.actor(id).read('stats.hp');
function simpleActor(hp = 20) {
  const e = new Engine();
  e.add({ id: 'stats', fields: { hp: { type: 'number', value: hp } } });
  return e;
}

// Target roles and group IDs are independent of target-side response groups.
test('one action targets an enemy and an ally without copying character state', () => {
  const e = createEncounterDemo();
  const original = e.actor('goblin1');
  const op = e.submit(lifeSiphonInput);
  assert.equal(e.actor('goblin1'), original);
  assert.deepEqual(op.targets, { victim: ['goblin1'], recipient: ['knight'] });
  assert.equal(e.run().status, 'waiting');
  e.decide(op.id, 'no');
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'goblin1'), 25);
  assert.equal(hp(e, 'knight'), 35);
  assert.equal(hp(e, 'mage'), 30);
  assert.equal(e.operations.size, 0);
});

test('target-side counterattack preempts a slower multi-role action and parent resumes at resistance', () => {
  const e = createEncounterDemo(),
    op = e.submit(lifeSiphonInput);
  assert.equal(e.run().status, 'waiting');
  e.decide(op.id, 'yes');
  assert.equal(e.operations.size, 2);
  assert.equal(e.run().status, 'idle');
  assert.deepEqual([hp(e, 'mage'), hp(e, 'knight'), hp(e, 'goblin1')], [27, 35, 25]);
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed counter_strike')) <
      e.log.findIndex(x => x.startsWith('Completed life_siphon'))
  );
  assert.equal(e.log.filter(x => x.includes('waiting:')).length, 1);
});

test('eligible character lookup uses named group membership and optional source exclusion', () => {
  const e = createEncounterDemo();
  assert.deepEqual(e.eligible('life_siphon', 'victim', 'mage'), ['goblin1', 'goblin2']);
  assert.deepEqual(e.eligible('life_siphon', 'recipient', 'mage'), ['mage', 'knight']);
  e.leave('enemies', 'goblin2');
  assert.deepEqual(e.eligible('life_siphon', 'victim', 'mage'), ['goblin1']);
  e.join('enemies', 'mage');
  assert.deepEqual(e.eligible('life_siphon', 'victim', 'mage'), ['goblin1']);
});

test('reject missing targets, incorrect groups, unsupported extra roles, and duplicates', () => {
  const e = createEncounterDemo();
  const base = lifeSiphonInput;
  for (const targets of [
    { victim: ['goblin1'] },
    { victim: ['knight'], recipient: ['mage'] },
    { victim: ['goblin1'], recipient: ['knight'], unexpected: ['goblin2'] },
    { victim: ['goblin1', 'goblin2'], recipient: ['knight'] },
    { victim: ['goblin1'], recipient: ['knight', 'mage'] },
    { victim: ['goblin1'], recipient: ['goblin1'] },
    { victim: ['goblin1'], recipient: ['nobody'] },
    { victim: ['goblin1', 'goblin1'], recipient: ['mage'] }
  ]) {
    assert.throws(
      () => e.submit({ ...base, targets: targets as Record<string, string[]> }),
      /target|character|slot|group|count|selection|Duplicate|Character/i
    );
  }
  assert.equal(e.operations.size, 0);
});

test('configurable sharing permits same character in different target slots', () => {
  const e = new Encounter('shared');
  e.addCharacter('solo', simpleActor());
  e.registerAction({
    id: 'echo',
    allowSharedTargets: true,
    targets: [
      { id: 'first', min: 1, max: 1 },
      { id: 'second', min: 1, max: 1 }
    ],
    stages: [
      { slot: 'first', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-2) }] },
      { slot: 'second', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(1) }] }
    ]
  });
  e.submit({
    definition: 'echo',
    source: 'solo',
    targets: { first: ['solo'], second: ['solo'] },
    speed: 1,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'solo'), 19);
});

test('one target slot supports a variable number of selected characters', () => {
  const e = new Encounter('area');
  e.addCharacter('caster', simpleActor());
  for (let i = 0; i < 5; i++) {
    e.addCharacter(`creature_${i}`, simpleActor());
    e.join('hostiles', `creature_${i}`);
  }
  const action: EncounterAction = {
    id: 'wave',
    targets: [{ id: 'affected', group: 'hostiles', min: 2, max: 4 }],
    stages: [
      { slot: 'affected', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-3) }] }
    ]
  };
  e.registerAction(action);
  e.submit({
    definition: 'wave',
    source: 'caster',
    targets: { affected: ['creature_0', 'creature_2', 'creature_4'] },
    speed: 4,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  for (let i = 0; i < 5; i++) {
    assert.equal(hp(e, `creature_${i}`), i % 2 === 0 ? 17 : 20);
  }
});

test('no group restriction targets any character and an empty optional slot is skipped', () => {
  const e = new Encounter('open');
  e.addCharacter('caster', simpleActor());
  e.addCharacter('friend', simpleActor());
  e.registerAction({
    id: 'optional',
    targets: [
      { id: 'primary', min: 1, max: 1 },
      { id: 'extra', min: 0, max: 2 }
    ],
    stages: [
      { slot: 'primary', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-2) }] },
      { slot: 'extra', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-2) }] }
    ]
  });
  e.submit({
    definition: 'optional',
    source: 'caster',
    targets: { primary: ['friend'] },
    speed: 1,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'friend'), 18);
});

test('session restore at a pending decision yields same result as uninterrupted execution', () => {
  const a = createEncounterDemo(),
    op = a.submit(lifeSiphonInput);
  assert.equal(a.run().status, 'waiting');
  const characterSnapshots = Object.fromEntries(
    [...a.characters].map(([id, engine]) => [id, engine.exportGame()])
  );
  const session = clone(a.exportSession());
  const b = createEncounterDemo();
  // Independent character snapshots can be restored without the Encounter copying them.
  for (const [id, engine] of Object.entries(characterSnapshots)) {
    const restored = Engine.fromGame(engine);
    b.removeCharacter(id);
    b.addCharacter(id, restored);
    b.join(id.startsWith('goblin') ? 'enemies' : 'allies', id);
  }
  b.restoreSession(session);
  a.decide(op.id, 'yes');
  b.decide(op.id, 'yes');
  assert.equal(a.run().status, 'idle');
  assert.equal(b.run().status, 'idle');
  for (const id of a.characters.keys()) {
    assert.equal(hp(b, id), hp(a, id));
  }
  assert.deepEqual(b.exportSession().operations, []);
});

test('session restore after a reaction was queued keeps Speed order and handler cursor', () => {
  const a = createEncounterDemo(),
    op = a.submit(lifeSiphonInput);
  a.run();
  a.decide(op.id, 'yes');
  const b = createEncounterDemo();
  b.restoreSession(clone(a.exportSession()));
  assert.equal(b.run().status, 'idle');
  assert.deepEqual([hp(b, 'mage'), hp(b, 'goblin1'), hp(b, 'knight')], [27, 25, 35]);
  assert.ok(
    b.log.findIndex(x => x.startsWith('Completed counter_strike')) <
      b.log.findIndex(x => x.startsWith('Completed life_siphon'))
  );
});

test('restoration rejects altered actor groups or missing response handlers before mutating queue', () => {
  const a = createEncounterDemo(),
    op = a.submit(lifeSiphonInput);
  a.run();
  const saved = clone(a.exportSession());
  const b = createEncounterDemo();
  b.leave('allies', 'knight');
  assert.throws(() => b.restoreSession(saved), /groups changed/);
  assert.equal(b.operations.size, 0);
  b.join('allies', 'knight');
  b.actor('goblin1').unregisterHandler('heat_resistance');
  assert.throws(() => b.restoreSession(saved), /handler plan changed/);
  assert.equal(b.operations.size, 0);
  assert.equal(a.operations.get(op.id)?.state, 'waiting');
});

test('direct target property response triggers are distinct from character group selection', () => {
  const e = new Encounter('direct');
  const defender = simpleActor();
  defender.add({ id: 'shield', fields: { times: { type: 'number', value: 0 } } });
  defender.registerHandler({
    id: 'shield_response',
    owner: 'shield',
    target: '@character',
    group: 'unused',
    order: 0,
    effects: [{ kind: 'fieldAdd', path: C('shield.times'), value: C(1) }]
  });
  e.addCharacter('defender', defender);
  e.addCharacter('attacker', simpleActor());
  e.registerAction({
    id: 'touch',
    targets: [{ id: 'recipient', min: 1, max: 1 }],
    stages: [{ slot: 'recipient', property: 'shield', effects: [] }]
  });
  e.submit({
    definition: 'touch',
    source: 'attacker',
    targets: { recipient: ['defender'] },
    speed: 3,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(defender.read('shield.times'), 1);
});

test('target and source field expressions read distinct character stores', () => {
  const e = new Encounter('cross');
  e.addCharacter('source', simpleActor(20));
  e.addCharacter('target', simpleActor(7));
  e.registerAction({
    id: 'copy',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [
      {
        slot: 'to',
        effects: [
          {
            kind: 'fieldSet',
            path: C('stats.hp'),
            value: E('add', { source: 'stats.hp' }, { target: 'stats.hp' })
          }
        ]
      }
    ]
  });
  e.submit({
    definition: 'copy',
    source: 'source',
    targets: { to: ['target'] },
    speed: 1,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'source'), 20);
  assert.equal(hp(e, 'target'), 27);
});

test('source-directed effects edit only the source character engine', () => {
  const e = new Encounter('self');
  e.addCharacter('source', simpleActor());
  e.addCharacter('target', simpleActor());
  e.registerAction({
    id: 'cost',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [
      {
        slot: 'to',
        effects: [
          { kind: 'fieldAdd', actor: 'source', path: C('stats.hp'), value: C(-4) },
          { kind: 'fieldAdd', path: C('stats.hp'), value: C(2) }
        ]
      }
    ]
  });
  e.submit({
    definition: 'cost',
    source: 'source',
    targets: { to: ['target'] },
    speed: 1,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'source'), 16);
  assert.equal(hp(e, 'target'), 22);
});

test('failed multi-character effect list rolls back both value writes', () => {
  const e = new Encounter('rollback');
  e.addCharacter('source', simpleActor());
  e.addCharacter('target', simpleActor());
  e.registerAction({
    id: 'bad',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [
      {
        slot: 'to',
        effects: [
          { kind: 'fieldAdd', actor: 'source', path: C('stats.hp'), value: C(-4) },
          { kind: 'fieldAdd', path: C('stats.hp'), value: C(2) },
          { kind: 'fieldAdd', path: C('missing.hp'), value: C(2) }
        ]
      }
    ]
  });
  const op = e.submit({
    definition: 'bad',
    source: 'source',
    targets: { to: ['target'] },
    speed: 1,
    payload: {}
  });
  assert.equal(e.run().status, 'error');
  assert.equal(e.operations.get(op.id)?.state, 'failed');
  assert.equal(hp(e, 'source'), 20);
  assert.equal(hp(e, 'target'), 20);
});

test('queued operation revision repairs Speed order and produces correct result', () => {
  const e = new Encounter('priority', { retainCompletedOperations: true });
  e.addCharacter('a', simpleActor());
  e.registerAction({
    id: 'hit',
    targets: [{ id: 'one', min: 1, max: 1 }],
    stages: [
      { slot: 'one', effects: [{ kind: 'fieldSet', path: C('stats.hp'), value: P('amount') }] }
    ]
  });
  const slow = e.submit({
    definition: 'hit',
    source: 'a',
    targets: { one: ['a'] },
    speed: 1,
    payload: { amount: 1 }
  });
  e.submit({
    definition: 'hit',
    source: 'a',
    targets: { one: ['a'] },
    speed: 5,
    payload: { amount: 5 }
  });
  e.revise(slow.id, { speed: 10 });
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'a'), 5);
});

test('setup barrier blocks incomplete operations until sealed', () => {
  const e = new Encounter('setup');
  e.addCharacter('a', simpleActor());
  e.registerAction({
    id: 'hit',
    targets: [{ id: 'one', min: 1, max: 1 }],
    stages: [],
    payloadSchema: { amount: 'number' }
  });
  const op = e.begin({ definition: 'hit', source: 'a', targets: {}, speed: 1, payload: {} });
  assert.equal(e.run().status, 'setup');
  assert.throws(() => e.seal(op.id), /target count/);
  op.targets.one = ['a'];
  op.payload.amount = 2;
  e.seal(op.id);
  assert.equal(e.run().status, 'idle');
});

test('invalid stage specifications and targets are rejected at registration or submission', () => {
  const e = new Encounter('validation');
  e.addCharacter('a', simpleActor());
  assert.throws(
    () => e.registerAction({ id: 'bad', targets: [{ id: 'to', min: 2, max: 1 }], stages: [] }),
    /Invalid target count/
  );
  assert.throws(
    () =>
      e.registerAction({
        id: 'bad',
        targets: [{ id: 'to', min: 1, max: 1 }],
        stages: [{ slot: 'missing' }]
      }),
    /Unknown stage target slot/
  );
  assert.throws(
    () =>
      e.registerAction({
        id: 'bad',
        targets: [{ id: 'to', min: 1, max: 1 }],
        stages: [{ slot: 'to', group: 'damage', property: 'defense' }]
      }),
    /at most one response/
  );
});

test('per-step revalidation notices character leaving its configured group', () => {
  const e = new Encounter('revalidate');
  e.addCharacter('a', simpleActor());
  e.addCharacter('b', simpleActor());
  e.join('enemies', 'b');
  e.registerAction({
    id: 'hit',
    targetValidation: 'per-step',
    targets: [{ id: 'one', group: 'enemies', min: 1, max: 1 }],
    stages: [{ slot: 'one', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-1) }] }]
  });
  e.submit({ definition: 'hit', source: 'a', targets: { one: ['b'] }, speed: 1, payload: {} });
  e.leave('enemies', 'b');
  assert.equal(e.run().status, 'error');
  assert.equal(hp(e, 'b'), 20);
});

test('reaction can submit a second action with several named targets', () => {
  const e = new Encounter('reactions');
  for (const id of ['a', 'b', 'c']) {
    e.addCharacter(id, simpleActor());
  }
  const source = e.actor('b');
  source.add({ id: 'counter', fields: { value: { type: 'number', value: 1 } } });
  e.registerAction({
    id: 'trigger',
    targets: [{ id: 'enemy', min: 1, max: 1 }],
    stages: [{ slot: 'enemy', group: 'damage', effects: [] }]
  });
  e.registerAction({
    id: 'combo',
    targets: [
      { id: 'victim', min: 1, max: 1 },
      { id: 'recipient', min: 1, max: 1 }
    ],
    stages: [
      { slot: 'victim', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-3) }] },
      { slot: 'recipient', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(3) }] }
    ]
  });
  source.registerHandler({
    id: 'reaction',
    owner: 'counter',
    target: '@character',
    group: 'damage',
    order: 1,
    effects: [
      {
        kind: 'submitTargets',
        definition: 'combo',
        source: { actor: 'target' },
        speed: C(9),
        targets: {
          victim: [{ actor: 'source' }],
          recipient: [{ selection: { slot: 'enemy' } }]
        },
        payload: {}
      }
    ]
  });
  // Sharing across distinct slots is not automatic, so source b is a different target than recipient b?
  // Make the receiver a distinct actor c by adding a second role to the triggering operation.
  const action = e.actions.get('trigger')!;
  // Create a separate trigger action with a support recipient that can be selected in the reaction.
  e.registerAction({
    id: 'trigger_two',
    targets: [
      { id: 'enemy', min: 1, max: 1 },
      { id: 'support', min: 1, max: 1 }
    ],
    stages: [{ slot: 'enemy', group: 'damage' }]
  });
  source.unregisterHandler('reaction');
  source.registerHandler({
    id: 'reaction',
    owner: 'counter',
    target: '@character',
    group: 'damage',
    order: 1,
    effects: [
      {
        kind: 'submitTargets',
        definition: 'combo',
        source: { actor: 'target' },
        speed: C(9),
        targets: {
          victim: [{ actor: 'source' }],
          recipient: [{ selection: { slot: 'support', index: 0 } }]
        },
        payload: {}
      }
    ]
  });
  const op = e.submit({
    definition: 'trigger_two',
    source: 'a',
    targets: { enemy: ['b'], support: ['c'] },
    speed: 2,
    payload: {}
  });
  assert.equal(e.run().status, 'idle');
  assert.deepEqual([hp(e, 'a'), hp(e, 'b'), hp(e, 'c')], [17, 20, 23]);
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed combo')) <
      e.log.findIndex(x => x.startsWith('Completed trigger_two'))
  );
  assert.equal(e.operations.size, 0);
  assert.ok(op.id);
});

test('encounter saves only IDs and unfinished operations, never full character fields', () => {
  const e = createEncounterDemo();
  const op = e.submit(lifeSiphonInput);
  const data = e.exportSession();
  assert.equal(data.roster.length, 4);
  assert.equal(data.operations.length, 1);
  assert.ok(!JSON.stringify(data).includes('maxHp'));
  assert.ok(!Object.prototype.hasOwnProperty.call(data, 'characters'));
  assert.equal(data.operations[0].id, op.id);
});

test('cannot remove a character referenced by an unresolved operation', () => {
  const e = createEncounterDemo();
  const op = e.submit(lifeSiphonInput);
  assert.throws(() => e.removeCharacter('goblin1'), /pending operation/);
  e.cancel(op.id);
  e.removeCharacter('goblin1');
  assert.equal(e.characters.has('goblin1'), false);
});

test('encounter session stores compact action fingerprints rather than full action definitions', () => {
  const e = createEncounterDemo();
  const session = e.exportSession();
  const signature = session.actionSignatures.life_siphon;
  assert.ok(/^fnv64:[0-9a-f]{16}$/.test(signature));
  assert.ok(!JSON.stringify(session).includes('fieldAdd'));
  const b = createEncounterDemo();
  const changed = b.actions.get('life_siphon')!;
  changed.stages[0].group = 'other';
  b.replaceAction(changed);
  assert.throws(() => b.restoreSession(session), /action definitions changed/);
});

test('restoration refuses a different scheduler configuration', () => {
  const e = createEncounterDemo();
  const snap = e.exportSession();
  const b = createEncounterDemo();
  snap.queueOrder[0].direction = 'asc';
  assert.throws(() => b.restoreSession(snap), /scheduling policy changed/);
  assert.equal(b.operations.size, 0);
});

test('bounded pending operations reject unbounded reaction storms', () => {
  const e = new Encounter('limit', { maxPendingOperations: 2 });
  e.addCharacter('a', simpleActor());
  e.registerAction({ id: 'none', targets: [{ id: 'to', min: 1, max: 1 }], stages: [] });
  const i = { definition: 'none', source: 'a', targets: { to: ['a'] }, speed: 1, payload: {} };
  e.submit(i);
  e.submit(i);
  assert.throws(() => e.submit(i), /pending operation limit/);
  assert.equal(e.operations.size, 2);
  assert.equal(e.run().status, 'idle');
  e.submit(i);
  assert.equal(e.run().status, 'idle');
});

test('failed effects cancel an already submitted child operation and restore their payload', () => {
  const e = new Encounter('rollback-child', { retainCompletedOperations: true });
  e.addCharacter('a', simpleActor());
  e.addCharacter('b', simpleActor());
  e.registerAction({
    id: 'child',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-4) }] }]
  });
  e.registerAction({
    id: 'parent',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [
      {
        slot: 'to',
        effects: [
          { kind: 'payloadSet', key: 'amount', value: C(42) },
          {
            kind: 'submit',
            definition: 'child',
            source: { actor: 'source' },
            target: { actor: 'target' },
            speed: C(9),
            payload: {}
          },
          { kind: 'fieldAdd', path: C('unknown.value'), value: C(1) }
        ]
      }
    ]
  });
  const parent = e.submit({
    definition: 'parent',
    source: 'a',
    targets: { to: ['b'] },
    speed: 1,
    payload: { amount: 1 }
  });
  assert.equal(e.run().status, 'error');
  assert.equal(parent.payload.amount, 1);
  assert.equal(
    [...e.operations.values()].filter(o => o.definition === 'child' && o.state !== 'cancelled')
      .length,
    0
  );
  assert.equal(hp(e, 'b'), 20);
});

test('pending limit does not count retained completed operations', () => {
  const e = new Encounter('retained', { retainCompletedOperations: true, maxPendingOperations: 1 });
  e.addCharacter('a', simpleActor());
  e.registerAction({ id: 'none', targets: [{ id: 'to', min: 1, max: 1 }], stages: [] });
  const input = { definition: 'none', source: 'a', targets: { to: ['a'] }, speed: 1, payload: {} };
  for (let i = 0; i < 5; i++) {
    e.submit(input);
    assert.equal(e.run().status, 'idle');
  }
  assert.equal(e.operations.size, 5);
});

test('slower reaction remains queued while its faster Encounter parent continues', () => {
  const e = new Encounter('slow-reaction', { retainCompletedOperations: true });
  const attacker = simpleActor(),
    defender = simpleActor();
  defender.add({ id: 'reactor', fields: { value: { type: 'number', value: 0 } } });
  defender.registerHandler({
    id: 'spawn',
    owner: 'reactor',
    target: '@character',
    group: 'on_hit',
    order: 1,
    effects: [
      {
        kind: 'submit',
        definition: 'reaction',
        source: { actor: 'target' },
        target: { actor: 'source' },
        speed: C(2),
        payload: {}
      }
    ]
  });
  defender.registerHandler({
    id: 'followup',
    owner: 'reactor',
    target: '@character',
    group: 'on_hit',
    order: 2,
    effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-1) }]
  });
  e.addCharacter('attacker', attacker);
  e.addCharacter('defender', defender);
  e.registerAction({
    id: 'primary',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', group: 'on_hit', effects: [] }]
  });
  e.registerAction({
    id: 'reaction',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-3) }] }]
  });
  e.submit({
    definition: 'primary',
    source: 'attacker',
    targets: { to: ['defender'] },
    speed: 8,
    payload: {}
  });
  assert.equal(e.run(2).status, 'limit');
  assert.equal(hp(e, 'defender'), 19, 'current faster parent processes next response handler');
  assert.equal(hp(e, 'attacker'), 20, 'slower reaction remains queued');
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'attacker'), 17);
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed primary')) <
      e.log.findIndex(x => x.startsWith('Completed reaction'))
  );
});
test('higher-speed Encounter reaction interrupts at the handler boundary', () => {
  const e = new Encounter('fast-reaction', { retainCompletedOperations: true });
  const attacker = simpleActor(),
    defender = simpleActor();
  defender.add({ id: 'reactor', fields: { value: { type: 'number', value: 0 } } });
  defender.registerHandler({
    id: 'spawn',
    owner: 'reactor',
    target: '@character',
    group: 'on_hit',
    order: 1,
    effects: [
      {
        kind: 'submit',
        definition: 'reaction',
        source: { actor: 'target' },
        target: { actor: 'source' },
        speed: C(10),
        payload: {}
      }
    ]
  });
  defender.registerHandler({
    id: 'followup',
    owner: 'reactor',
    target: '@character',
    group: 'on_hit',
    order: 2,
    effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-1) }]
  });
  e.addCharacter('attacker', attacker);
  e.addCharacter('defender', defender);
  e.registerAction({
    id: 'primary',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', group: 'on_hit', effects: [] }]
  });
  e.registerAction({
    id: 'reaction',
    targets: [{ id: 'to', min: 1, max: 1 }],
    stages: [{ slot: 'to', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-3) }] }]
  });
  e.submit({
    definition: 'primary',
    source: 'attacker',
    targets: { to: ['defender'] },
    speed: 8,
    payload: {}
  });
  assert.equal(e.run(2).status, 'limit');
  assert.equal(hp(e, 'defender'), 20, 'parent followup waits');
  assert.equal(hp(e, 'attacker'), 17, 'fast reaction has already run');
  assert.equal(e.run().status, 'idle');
  assert.equal(hp(e, 'defender'), 19);
});
