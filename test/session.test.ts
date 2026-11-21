import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C, P, validateExpr } from '../src/engine.js';
import { createDemo } from '../examples/fire-strike.js';

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}
function setupFire() {
  const { engine, presentation } = createDemo();
  presentation.dispose();
  return engine;
}
function fire(e: Engine) {
  return e.submit({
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
}

test('save and resume a waiting Fire Strike with identical results and intact handler cursor', () => {
  const a = setupFire();
  const first = fire(a);
  assert.equal(a.run().status, 'waiting');
  assert.equal(first.handlerIndex, 1);
  const bundle = clone(a.exportGame());
  assert.equal(bundle.session.operations.length, 1);
  assert.equal(bundle.session.operations[0].state, 'waiting');
  const b = Engine.fromGame(bundle);
  assert.equal(b.operations.get(first.id)?.handlerIndex, 1);
  a.decide(first.id, 'yes');
  b.decide(first.id, 'yes');
  assert.equal(a.run().status, 'idle');
  assert.equal(b.run().status, 'idle');
  for (const field of ['attacker.hp', 'defender.hp', 'afterCounter.times']) {
    assert.equal(b.read(field), a.read(field));
  }
  assert.equal(b.read('attacker.hp'), 27);
  assert.equal(b.read('defender.hp'), 25);
  assert.deepEqual(b.exportSession().operations, []);
});

test('suspended operation and faster child survive save/restore without repeating prior handler', () => {
  const a = setupFire();
  const op = fire(a);
  assert.equal(a.run().status, 'waiting');
  a.decide(op.id, 'yes');
  const before = clone(a.exportGame());
  assert.equal(before.session.operations.length, 2);
  const b = Engine.fromGame(before);
  assert.equal(a.run().status, 'idle');
  assert.equal(b.run().status, 'idle');
  assert.equal(b.read('attacker.hp'), 27);
  assert.equal(b.read('defender.hp'), 25);
  assert.equal(b.read('afterCounter.times'), 1);
  assert.ok(
    b.log.findIndex(x => x.startsWith('Completed counter_strike')) <
      b.log.findIndex(x => x.startsWith('Completed fire_strike'))
  );
});

test('setup barrier and partially-filled payload survive a game snapshot', () => {
  const a = new Engine();
  a.registerOperationDefinition({
    id: 'test',
    triggers: [],
    payloadSchema: { amount: 'number' },
    apply: []
  });
  const x = a.beginOperation({
    definition: 'test',
    source: 'attacker',
    target: 'defender',
    speed: 2,
    payload: {}
  });
  assert.equal(a.run().status, 'setup');
  const b = Engine.fromGame(clone(a.exportGame()));
  assert.equal(b.run().status, 'setup');
  assert.throws(() => b.sealOperation(x.id), /Missing operation payload field/);
  b.reviseOperation(x.id, { payload: { amount: 10 } });
  b.sealOperation(x.id);
  assert.equal(b.run().status, 'idle');
});

test('event counters survive persistence and preserve every-N trigger progress', () => {
  const a = new Engine();
  a.add({ id: 'hp', fields: { value: { type: 'number', value: 20 } } });
  a.add({ id: 'rage', fields: { value: { type: 'number', value: 0 } } });
  a.registerEvent({
    id: 'anger',
    triggers: [{ kind: 'field', path: 'hp.value', test: 'decreased' }],
    policy: { kind: 'everyN', n: 3 },
    actions: [{ kind: 'add', path: 'rage.value', value: C(1) }]
  });
  a.set('hp.value', 19);
  a.set('hp.value', 18);
  const b = Engine.fromGame(clone(a.exportGame()));
  b.set('hp.value', 17);
  assert.equal(b.read('rage.value'), 1);
  b.set('hp.value', 16);
  assert.equal(b.read('rage.value'), 1);
});

test('snapshot rejects changed handler plans without corrupting fresh engine', () => {
  const a = setupFire();
  fire(a);
  a.run();
  const game = clone(a.exportGame());
  const fresh = Engine.fromCharacter(game.character, { queueOrder: game.session.queueOrder });
  for (const def of game.definitions.operations) {
    fresh.registerOperationDefinition(def);
  }
  const original = clone(game.session);
  original.operations[0].plan = ['not-a-handler'];
  assert.throws(() => fresh.restoreSession(original), /handler plan changed/);
  assert.equal(fresh.pendingOperations, 0);
  fresh.restoreSession(game.session);
  assert.equal(fresh.pendingOperations, 1);
});

test('snapshot rejects unknown operation definitions and duplicate IDs before mutating anything', () => {
  const a = setupFire();
  fire(a);
  const snapshot = clone(a.exportGame());
  snapshot.session.operations[0].definition = 'unknown';
  assert.throws(() => Engine.fromGame(snapshot), /Unknown session operation/);
  snapshot.session.operations[0].definition = 'fire_strike';
  snapshot.session.operations.push(clone(snapshot.session.operations[0]));
  assert.throws(() => Engine.fromGame(snapshot), /Invalid operation in session/);
});

test('session snapshots do not alias mutable runtime payload or choices', () => {
  const a = setupFire();
  const op = fire(a);
  a.run();
  const session = a.exportSession();
  const original = op.payload.amount;
  session.operations[0].payload.amount = 999;
  assert.equal(op.payload.amount, original);
});

test('rule validation rejects malformed expression operators before mutating formula', () => {
  const e = new Engine();
  e.add({ id: 'a', fields: { value: { type: 'number', value: 5 } } });
  assert.throws(
    () => e.setFormula('a.value', { op: 'eval' as any, args: [] }),
    /Unknown expression operator/
  );
  assert.equal(e.read('a.value'), 5);
  assert.throws(
    () => e.setFormula('a.value', { op: 'if', args: [C(true), C(10)] } as any),
    /Invalid arity/
  );
  assert.equal(e.read('a.value'), 5);
  assert.throws(() => validateExpr({ ref: '' }), /Invalid ref/);
});

test('typed payload schema validates at seal and refuses incorrect damage types', () => {
  const e = new Engine();
  e.registerOperationDefinition({
    id: 'flame',
    payloadSchema: { amount: 'number', type: 'string', potency: 'number' },
    triggers: [],
    apply: []
  });
  assert.throws(
    () =>
      e.submit({
        definition: 'flame',
        source: 'a',
        target: 'b',
        speed: 1,
        payload: { amount: 'not-a-number', type: 'heat', potency: 1 }
      }),
    /Invalid payload type/
  );
  const op = e.beginOperation({
    definition: 'flame',
    source: 'a',
    target: 'b',
    speed: 1,
    payload: {}
  });
  assert.equal(e.run().status, 'setup');
  op.payload.amount = 10;
  op.payload.type = 'heat';
  op.payload.potency = 1;
  e.sealOperation(op.id);
  assert.equal(e.run().status, 'idle');
});

test('nested operation rules reject malformed onChoice effect before registration', () => {
  const e = new Engine();
  e.add({ id: 'reaction', fields: { value: { type: 'number', value: 1 } } });
  assert.throws(
    () =>
      e.registerHandler({
        id: 'bad',
        owner: 'reaction',
        target: 'target',
        group: 'damage',
        order: 1,
        effects: [
          {
            kind: 'decision',
            prompt: 'Respond?',
            choices: ['yes'],
            onChoice: { yes: [{ kind: 'illegal' } as any] }
          }
        ]
      }),
    /Unknown operation effect/
  );
  assert.equal(e.handlers.size, 0);
});

test('revising a queued operation repairs speed ordering and can roll back', () => {
  const e = new Engine({ retainCompletedOperations: true });
  e.add({ id: 'result', fields: { value: { type: 'string', value: '' } } });
  e.registerOperationDefinition({
    id: 'record',
    triggers: [],
    payloadSchema: { label: 'string' },
    apply: [{ kind: 'fieldSet', path: C('result.value'), value: P('label') }]
  });
  e.submit({
    definition: 'record',
    source: 'x',
    target: 'y',
    speed: 1,
    payload: { label: 'slow' },
    id: 'slow'
  });
  e.submit({
    definition: 'record',
    source: 'x',
    target: 'y',
    speed: 5,
    payload: { label: 'fast' },
    id: 'fast'
  });
  e.reviseOperation('slow', { speed: 9 });
  assert.throws(
    () =>
      e.transaction(() => {
        e.reviseOperation('slow', { speed: 0 });
        throw Error('undo');
      }),
    /undo/
  );
  e.run();
  assert.ok(
    e.log.findIndex(x => x.startsWith('Completed record slow')) <
      e.log.findIndex(x => x.startsWith('Completed record fast'))
  );
  assert.equal(e.read('result.value'), 'fast');
});

test('cancelling a queued operation in a failed transaction restores queue membership and ordering', () => {
  const e = new Engine({ retainCompletedOperations: true });
  e.add({ id: 'counter', fields: { value: { type: 'number', value: 0 } } });
  e.registerOperationDefinition({
    id: 'count',
    triggers: [],
    apply: [{ kind: 'fieldAdd', path: C('counter.value'), value: C(1) }]
  });
  const op = e.submit({ definition: 'count', source: 'a', target: 'b', speed: 8, payload: {} });
  assert.throws(
    () =>
      e.transaction(() => {
        e.cancelOperation(op.id);
        throw Error('abort');
      }),
    /abort/
  );
  assert.equal(op.state, 'ready');
  assert.equal(e.pendingOperations, 1);
  assert.equal(e.run().status, 'idle');
  assert.equal(e.read('counter.value'), 1);
});

test('JSON property fields reject non-serializable values', () => {
  const e = new Engine();
  const circular: any = {};
  circular.self = circular;
  assert.throws(
    () => e.add({ id: 'malformed', fields: { data: { type: 'json', value: circular } } }),
    /cycle/
  );
  assert.equal(e.properties.size, 0);
});
