import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';
import { PartyRegistry } from '../src/parties.js';
import { EncounterRounds } from '../src/rounds.js';

function character(hp = 20, initiative = 0, deftness = 10) {
  const engine = new Engine();
  engine.add({
    id: 'stats',
    fields: {
      hp: { type: 'number', value: hp },
      maxHp: { type: 'number', value: 20 },
      initiative: { type: 'number', value: initiative },
      deftness: { type: 'number', value: deftness }
    }
  });
  engine.registerCondition({
    id: 'burning',
    contributions: [],
    duration: { event: 'round', ticks: 3 }
  });
  return engine;
}
const makeResolver = () => {
  const characters = new Map<string, Engine>([
    ['a', character(17, 4, 14)],
    ['b', character(12, 9, 12)],
    ['c', character(20, 7, 16)],
    ['d', character(19, 3, 10)],
    ['e', character(11, 6, 9)]
  ]);
  return (id: string) => {
    const e = characters.get(id);
    if (!e) {
      throw Error('Unknown ' + id);
    }
    return e;
  };
};
function setup() {
  const byId = makeResolver();
  const parties = new PartyRegistry();
  parties.create({
    id: 'heroes',
    name: 'Heroes',
    initiative: 'party',
    members: ['a', 'b'],
    overview: [{ id: 'health', label: 'Health', path: 'stats.hp', maximumPath: 'stats.maxHp' }]
  });
  parties.create({
    id: 'enemies',
    name: 'Enemies',
    initiative: 'party',
    members: ['c', 'd'],
    overview: []
  });
  const encounter = new Encounter('arena');
  const rounds = new EncounterRounds(encounter);
  rounds.attachParty(parties.require('heroes'), byId);
  rounds.attachParty(parties.require('enemies'), byId);
  return { parties, encounter, rounds, byId };
}
test('party overview reads chosen fields only and changes never duplicate character state', () => {
  const { parties, byId } = setup();
  assert.deepEqual(parties.overview('heroes', byId), [
    { id: 'a', values: { health: { value: 17, maximum: 20 } } },
    { id: 'b', values: { health: { value: 12, maximum: 20 } } }
  ]);
  const before = parties.export();
  byId('a').set('stats.hp', 6);
  assert.equal(parties.overview('heroes', byId)[0].values.health.value, 6);
  assert.deepEqual(parties.export(), before, 'party snapshot must contain no duplicated HP state');
  parties.setOverview('heroes', [{ id: 'init', label: 'Initiative', path: 'stats.initiative' }]);
  assert.equal(parties.overview('heroes', byId)[1].values.init.value, 9);
});
test('registry validates membership and overview, preserves identities and restores', () => {
  const r = new PartyRegistry();
  r.create({
    id: 'group',
    name: 'Explorers',
    initiative: 'individual',
    members: ['a'],
    overview: [{ id: 'hp', label: 'HP', path: 'stats.hp' }]
  });
  r.addMember('group', 'b');
  r.addMember('group', 'b');
  assert.deepEqual(r.partiesFor('b'), ['group']);
  r.removeMember('group', 'a');
  assert.deepEqual(r.require('group').members, ['b']);
  const saved = r.export(),
    restored = PartyRegistry.restore(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored.export(), saved);
  const supplied = r.require('group');
  supplied.members.length = 0;
  assert.deepEqual(r.require('group').members, ['b'], 'returned party must be detached');
  assert.throws(
    () =>
      r.create({
        id: 'invalid',
        name: 'X',
        initiative: 'party',
        members: ['a', 'a'],
        overview: []
      }),
    /duplicate/i
  );
  assert.throws(
    () => r.setOverview('group', [{ id: 'x', label: 'X', path: 'not-a-field' }]),
    /requires property.field/
  );
  r.remove('group');
  assert.deepEqual(r.partiesFor('b'), []);
});
test('Ajourney party-owned slots are ranked by individual rolls but reassigned each round', () => {
  const { rounds } = setup();
  const slots = rounds.start(
    { source: { kind: 'provided' }, order: 'highest' },
    {
      a: 18,
      b: 22,
      c: 15,
      d: 8
    }
  );
  assert.deepEqual(
    slots.map(s => [s.score, s.owner.kind, s.owner.id]),
    [
      [22, 'party', 'heroes'],
      [18, 'party', 'heroes'],
      [15, 'party', 'enemies'],
      [8, 'party', 'enemies']
    ]
  );
  assert.equal(rounds.round, 1);
  assert.throws(() => rounds.completeTurn(), /Assign/);
  rounds.assign('a');
  assert.throws(() => rounds.assign('c'), /not in/);
  rounds.completeTurn();
  assert.throws(() => rounds.assign('a'), /already been assigned/);
  rounds.assign('b');
  rounds.completeTurn();
  rounds.assign('c');
  rounds.completeTurn();
  rounds.assign('d');
  rounds.completeTurn();
  assert.equal(rounds.nextRound(), 2);
  assert.equal(rounds.currentTurn()?.assigned, undefined, 'party spots must reset');
  rounds.assign('b');
  rounds.completeTurn();
  rounds.assign('a');
  rounds.completeTurn();
  rounds.assign('d');
  rounds.completeTurn();
  rounds.assign('c');
  rounds.completeTurn();
  assert.equal(rounds.nextRound(), 3);
  assert.equal(rounds.turns()[0].rolledBy, 'b', 'initiative order remains stable');
});
test('normal initiative pins actors to their rolled positions; configurable low-first and tie break', () => {
  const byId = makeResolver();
  const encounter = new Encounter('normal');
  const rounds = new EncounterRounds(encounter);
  rounds.attachCharacter('a', byId('a'));
  rounds.attachCharacter('b', byId('b'));
  rounds.attachCharacter('c', byId('c'));
  const slots = rounds.start({
    source: { kind: 'field', path: 'stats.initiative' },
    order: 'lowest'
  });
  assert.deepEqual(
    slots.map(s => s.rolledBy),
    ['a', 'c', 'b']
  );
  assert.deepEqual(
    slots.map(s => s.assigned),
    ['a', 'c', 'b']
  );
  assert.throws(() => rounds.assign('b'), /owns this initiative slot/);
  rounds.completeTurn();
  rounds.completeTurn();
  rounds.completeTurn();
  rounds.nextRound();
  assert.equal(rounds.currentTurn()?.assigned, 'a');
  const different = new Encounter('ties');
  const tieRounds = new EncounterRounds(different);
  const tieById = makeResolver();
  tieRounds.attachCharacter('a', tieById('a'));
  tieRounds.attachCharacter('b', tieById('b'));
  const ties = tieRounds.start(
    {
      source: { kind: 'provided' },
      order: 'highest',
      ties: [{ path: 'stats.deftness', order: 'highest' }]
    },
    { a: 12, b: 12 }
  );
  assert.deepEqual(
    ties.map(s => s.rolledBy),
    ['a', 'b']
  );
});
test('mixed party and individual initiative in one encounter', () => {
  const { rounds, encounter, byId } = setup();
  rounds.attachCharacter('e', byId('e'));
  const slots = rounds.start(
    { source: { kind: 'provided' }, order: 'highest' },
    {
      a: 10,
      b: 20,
      c: 15,
      d: 5,
      e: 17
    }
  );
  assert.deepEqual(
    slots.map(s => s.owner.kind),
    ['party', 'character', 'party', 'party', 'party']
  );
  assert.equal(encounter.characters.size, 5);
  assert.equal(slots[1].assigned, 'e');
});
test('round ticks conditions exactly once per actor and only at full round boundary', () => {
  const { rounds, byId } = setup();
  const e = byId('a');
  e.applyCondition({ id: 'test_round_a', definition: 'burning', source: 'fire' });
  rounds.start({ source: { kind: 'provided' }, order: 'highest' }, { a: 4, b: 3, c: 2, d: 1 });
  assert.equal(e.merging.getCondition('test_round_a')?.remaining, 3);
  assert.throws(() => rounds.nextRound(), /Finish all/);
  for (const actor of ['a', 'b', 'c', 'd']) {
    rounds.assign(actor);
    rounds.completeTurn();
  }
  assert.equal(e.merging.getCondition('test_round_a')?.remaining, 3);
  rounds.nextRound();
  assert.equal(e.merging.getCondition('test_round_a')?.remaining, 2);
  for (const actor of ['b', 'a', 'd', 'c']) {
    rounds.assign(actor);
    rounds.completeTurn();
  }
  rounds.nextRound();
  assert.equal(e.merging.getCondition('test_round_a')?.remaining, 1);
  for (const actor of ['a', 'b', 'c', 'd']) {
    rounds.assign(actor);
    rounds.completeTurn();
  }
  rounds.nextRound();
  assert.equal(e.merging.getCondition('test_round_a'), undefined);
});
test('pending operation blocks finishing a turn and advancing round', () => {
  const e = new Engine();
  e.add({ id: 'health', fields: { value: { type: 'number', value: 10 } } });
  const encounter = new Encounter('ops');
  const rounds = new EncounterRounds(encounter);
  rounds.attachCharacter('actor', e);
  encounter.registerAction({
    id: 'nothing',
    targets: [{ id: 'target', min: 1, max: 1 }],
    stages: [{ slot: 'target', effects: [] }]
  });
  rounds.start({ source: { kind: 'provided' }, order: 'highest' }, { actor: 2 });
  encounter.submit({
    definition: 'nothing',
    source: 'actor',
    targets: { target: ['actor'] },
    speed: 5,
    payload: {}
  });
  assert.throws(() => rounds.completeTurn(), /Resolve pending/);
  assert.equal(encounter.run().status, 'idle');
  rounds.completeTurn();
  assert.equal(rounds.nextRound(), 2);
});
test('round snapshot restores mid-round assignment and strict participant ownership', () => {
  const { rounds } = setup();
  rounds.start({ source: { kind: 'provided' }, order: 'highest' }, { a: 30, b: 20, c: 10, d: 0 });
  rounds.assign('b');
  rounds.completeTurn();
  rounds.assign('a');
  const snapshot = rounds.snapshot();
  const encounter2 = new Encounter('arena'),
    rounds2 = new EncounterRounds(encounter2);
  const p = new PartyRegistry();
  p.create({
    id: 'heroes',
    name: 'Heroes',
    initiative: 'party',
    members: ['a', 'b'],
    overview: []
  });
  p.create({
    id: 'enemies',
    name: 'Enemies',
    initiative: 'party',
    members: ['c', 'd'],
    overview: []
  });
  const restoreById = makeResolver();
  rounds2.attachParty(p.require('heroes'), restoreById);
  rounds2.attachParty(p.require('enemies'), restoreById);
  rounds2.restore(JSON.parse(JSON.stringify(snapshot)));
  assert.equal(rounds2.round, 1);
  assert.equal(rounds2.currentTurn()?.assigned, 'a');
  assert.throws(() => rounds2.assign('b'), /already been assigned/);
  rounds2.completeTurn();
  rounds2.assign('c');
  rounds2.completeTurn();
  rounds2.assign('d');
  rounds2.completeTurn();
  assert.equal(rounds2.nextRound(), 2);
  const bad = structuredClone(snapshot);
  bad.slots[1].owner = { kind: 'party', id: 'enemies' };
  const third = new Encounter('arena'),
    rounds3 = new EncounterRounds(third);
  const thirdById = makeResolver();
  rounds3.attachParty(p.require('heroes'), thirdById);
  rounds3.attachParty(p.require('enemies'), thirdById);
  assert.throws(() => rounds3.restore(bad), /Invalid round slot/);
  assert.equal(rounds3.started, false);
});
test('all-party attachment is atomic on a failing participant and no duplicates in one Encounter', () => {
  const byId = makeResolver();
  const registry = new PartyRegistry();
  registry.create({
    id: 'first',
    name: 'First',
    initiative: 'party',
    members: ['a', 'missing'],
    overview: []
  });
  registry.create({
    id: 'second',
    name: 'Second',
    initiative: 'party',
    members: ['a'],
    overview: []
  });
  const encounter = new Encounter('atomic-attach'),
    rounds = new EncounterRounds(encounter);
  assert.throws(() => rounds.attachParty(registry.require('first'), byId), /Unknown missing/);
  assert.equal(encounter.characters.size, 0);
  rounds.attachParty(registry.require('second'), byId);
  assert.throws(
    () =>
      rounds.attachParty(
        { id: 'third', name: 'Third', initiative: 'individual', members: ['a'], overview: [] },
        byId
      ),
    /already belongs/
  );
});

test('a failing round clock rolls back every actor and leaves initiative cursor unchanged', () => {
  const first = character(),
    second = character();
  first.applyCondition({ id: 'x', definition: 'burning', source: 'fire' });
  second.applyCondition({ id: 'y', definition: 'burning', source: 'fire' });
  const encounter = new Encounter('rollback-round');
  const rounds = new EncounterRounds(encounter);
  rounds.attachCharacter('first', first);
  rounds.attachCharacter('second', second);
  rounds.start({ source: { kind: 'provided' }, order: 'highest' }, { first: 2, second: 1 });
  rounds.completeTurn();
  rounds.completeTurn();
  const old = second.advanceConditions.bind(second);
  second.advanceConditions = ((event: string) => {
    const expired = old(event);
    if (event === 'round') {
      throw Error('injected clock failure');
    }
    return expired;
  }) as Engine['advanceConditions'];
  assert.throws(() => rounds.nextRound(), /injected clock failure/);
  assert.equal(first.merging.getCondition('x')?.remaining, 3);
  assert.equal(second.merging.getCondition('y')?.remaining, 3);
  assert.equal(rounds.round, 1);
  assert.equal(rounds.currentTurn(), undefined);
  second.advanceConditions = old;
  assert.equal(rounds.nextRound(), 2);
  assert.equal(first.merging.getCondition('x')?.remaining, 2);
  assert.equal(second.merging.getCondition('y')?.remaining, 2);
});
test('party membership also registers named Encounter targeting groups', () => {
  const { encounter } = setup();
  assert.deepEqual(encounter.members('party:heroes'), ['a', 'b']);
  assert.deepEqual(encounter.members('party:enemies'), ['c', 'd']);
});

test('round restore rejects malformed initiative rule without starting the clock', () => {
  const byId = makeResolver(),
    encounter = new Encounter('validate-round');
  const rounds = new EncounterRounds(encounter);
  rounds.attachCharacter('a', byId('a'));
  const source = new Encounter('validate-round'),
    prepared = new EncounterRounds(source);
  prepared.attachCharacter('a', makeResolver()('a'));
  prepared.start({ source: { kind: 'provided' }, order: 'highest' }, { a: 10 });
  const bad = prepared.snapshot();
  bad.initiative.order = 'nonsense' as 'highest';
  assert.throws(() => rounds.restore(bad), /Invalid initiative rule/);
  assert.equal(rounds.round, 0);
});

test('party and round snapshot preflight reject hostile object keys and cyclic inputs', () => {
  const { parties, rounds } = setup();
  const polluted = JSON.parse('{"version":1,"parties":[],"__proto__":{"malicious":true}}');
  assert.throws(() => PartyRegistry.restore(polluted), /unsafe.*key/);
  const cyclic: any = { version: 1, parties: [] };
  cyclic.loop = cyclic;
  assert.throws(() => PartyRegistry.restore(cyclic), /cycle/);
  rounds.start({ source: { kind: 'provided' }, order: 'highest' }, { a: 4, b: 3, c: 2, d: 1 });
  const snap = rounds.snapshot();
  const hostile = JSON.parse(
    JSON.stringify(snap).replace('"cursor":0', '"cursor":0,"__proto__":{"x":true}')
  );
  const encounter = new Encounter('arena'),
    fresh = new EncounterRounds(encounter);
  const other = makeResolver();
  fresh.attachParty(parties.require('heroes'), other);
  fresh.attachParty(parties.require('enemies'), other);
  assert.throws(() => fresh.restore(hostile), /unsafe.*key/);
  assert.equal(fresh.started, false);
});
