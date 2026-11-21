import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, P } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';

function create(options: ConstructorParameters<typeof Encounter>[1] = {}) {
  const e = new Encounter('policy', options);
  for (const id of ['a', 'b']) {
    const actor = new Engine();
    actor.add({ id: 'stats', fields: { hp: { type: 'number', value: 20 } } });
    e.addCharacter(id, actor);
  }
  e.registerAction({
    id: 'hit',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [{ slot: 'victim', effects: [{ kind: 'fieldAdd', path: C('stats.hp'), value: C(-1) }] }]
  });
  e.registerAction({
    id: 'ask',
    targets: [{ id: 'victim', min: 1, max: 1 }],
    stages: [
      {
        slot: 'victim',
        effects: [
          {
            kind: 'decision',
            prompt: 'React?',
            choices: ['yes', 'no'],
            onChoice: { yes: [], no: [] }
          }
        ]
      }
    ]
  });
  return e;
}
test('queue-wide predicates retain blocked operations and are independent from Speed ordering', () => {
  const e = create({ queueFilters: [{ id: 'ready', when: P('allowed') }] });
  const high = e.submit({
    id: 'high',
    definition: 'hit',
    source: 'a',
    targets: { victim: ['b'] },
    speed: 10,
    payload: { allowed: false }
  });
  e.submit({
    id: 'low',
    definition: 'hit',
    source: 'a',
    targets: { victim: ['b'] },
    speed: 2,
    payload: { allowed: true }
  });
  assert.equal(e.run().status, 'blocked');
  assert.equal(e.actor('b').read('stats.hp'), 19);
  assert.equal(e.operations.get(high.id)?.state, 'ready');
  e.revise(high.id, { payload: { allowed: true } });
  assert.equal(e.run().status, 'idle');
  assert.equal(e.actor('b').read('stats.hp'), 18);
});
test('queue filter add/remove is runtime-configurable and resumes blocked operations', () => {
  const e = create();
  e.registerQueueFilter({ id: 'restricted', when: P('enabled') });
  const op = e.submit({
    definition: 'hit',
    source: 'a',
    targets: { victim: ['b'] },
    speed: 3,
    payload: { enabled: false }
  });
  assert.equal(e.run().status, 'blocked');
  e.unregisterQueueFilter('restricted');
  assert.equal(e.run().status, 'idle');
  assert.equal(e.actor('b').read('stats.hp'), 19);
  assert.equal(e.operations.has(op.id), false);
});
test('waitingPolicy continue resolves independent eligible operations while reaction awaits input', () => {
  const e = create({ waitingPolicy: 'continue' });
  const reaction = e.submit({
    definition: 'ask',
    source: 'a',
    targets: { victim: ['b'] },
    speed: 7,
    payload: {}
  });
  e.submit({ definition: 'hit', source: 'a', targets: { victim: ['b'] }, speed: 2, payload: {} });
  assert.equal(e.run().status, 'waiting');
  assert.equal(e.actor('b').read('stats.hp'), 19);
  assert.equal(e.operations.get(reaction.id)?.state, 'waiting');
  e.decide(reaction.id, 'no');
  assert.equal(e.run().status, 'idle');
});
test('waitingPolicy halt preserves other queued operations until decision', () => {
  const e = create({ waitingPolicy: 'halt' });
  const reaction = e.submit({
    definition: 'ask',
    source: 'a',
    targets: { victim: ['b'] },
    speed: 7,
    payload: {}
  });
  e.submit({ definition: 'hit', source: 'a', targets: { victim: ['b'] }, speed: 2, payload: {} });
  assert.equal(e.run().status, 'waiting');
  assert.equal(e.actor('b').read('stats.hp'), 20);
  e.decide(reaction.id, 'no');
  assert.equal(e.run().status, 'idle');
  assert.equal(e.actor('b').read('stats.hp'), 19);
});
test('restoring a snapshot refuses changed queue filtering or waiting policy', () => {
  const base = create({
    queueFilters: [{ id: 'ready', when: P('enabled') }],
    waitingPolicy: 'continue'
  });
  base.submit({
    definition: 'hit',
    source: 'a',
    targets: { victim: ['b'] },
    speed: 1,
    payload: { enabled: false }
  });
  const saved = JSON.parse(JSON.stringify(base.exportSession()));
  const identical = create({
    queueFilters: [{ id: 'ready', when: P('enabled') }],
    waitingPolicy: 'continue'
  });
  identical.restoreSession(saved);
  assert.equal(identical.run().status, 'blocked');
  const altered = create({
    queueFilters: [{ id: 'other', when: P('enabled') }],
    waitingPolicy: 'continue'
  });
  assert.throws(() => altered.restoreSession(saved), /filters changed/);
  const halted = create({
    queueFilters: [{ id: 'ready', when: P('enabled') }],
    waitingPolicy: 'halt'
  });
  assert.throws(() => halted.restoreSession(saved), /waiting policy changed/);
});
