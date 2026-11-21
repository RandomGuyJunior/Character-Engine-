import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';
import { validateSnapshotInput } from '../src/validate.js';

function character() {
  const e = new Engine();
  e.add({ id: 'stats', fields: { hp: { type: 'number', value: 20 } } });
  e.registerEvent({
    id: 'tick',
    triggers: [{ kind: 'manual' }],
    actions: [{ kind: 'add', path: 'stats.hp', value: C(1) }]
  });
  return e;
}
test('valid direct and JSON round-trip snapshots restore unchanged', () => {
  const e = character();
  const game = e.exportGame();
  const direct = Engine.fromGame(game),
    serialized = Engine.fromGame(JSON.parse(JSON.stringify(game)));
  assert.equal(direct.read('stats.hp'), 20);
  assert.equal(serialized.read('stats.hp'), 20);
  direct.fireEvent('tick');
  assert.equal(direct.read('stats.hp'), 21);
});
test('snapshot preflight rejects cycles, custom prototypes, unsafe keys and functions', () => {
  const e = character();
  const good = e.exportGame();
  const cyclic: any = { ...good };
  cyclic.extra = cyclic;
  assert.throws(() => Engine.fromGame(cyclic), /cycle or repeated object/);
  const exotic: any = { ...good, custom: new Date() };
  assert.throws(() => Engine.fromGame(exotic), /unsupported prototype/);
  const unsafe: any = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.throws(() => validateSnapshotInput(unsafe), /unsafe object key/);
  assert.equal(({} as any).polluted, undefined);
  const withFunction: any = { ...good, fn: () => 1 };
  assert.throws(() => Engine.fromGame(withFunction), /unsupported data/);
});
test('snapshot preflight rejects extreme depth and oversized primitive data without recursion', () => {
  const nested: any = {};
  let node = nested;
  for (let i = 0; i < 140; i++) {
    node = node.next = {};
  }
  assert.throws(() => validateSnapshotInput(nested), /nesting limit/);
  assert.throws(() => validateSnapshotInput({ x: 'x'.repeat(1_000_001) }), /oversized string/);
  assert.throws(() => validateSnapshotInput({ x: Infinity }), /nonfinite number/);
});
test('malformed character and game structures fail before any restore is attempted', () => {
  const e = character();
  assert.throws(
    () => Engine.fromCharacter({ version: 1, properties: null } as any),
    /Invalid character property records/
  );
  assert.throws(
    () =>
      Engine.fromGame({
        version: 1,
        character: e.exportCharacter(),
        definitions: null,
        session: {}
      } as any),
    /Malformed game snapshot/
  );
});
test('failed local session snapshot does not consume any queued operation', () => {
  const e = character();
  e.registerOperationDefinition({ id: 'noop', triggers: [], apply: [] });
  const snapshot = e.exportSession();
  const bad: any = { ...snapshot, extra: { deep: { value: NaN } } };
  assert.throws(() => e.restoreSession(bad), /nonfinite number/);
  assert.equal(e.pendingOperations, 0);
  e.submit({ definition: 'noop', source: 'a', target: 'b', speed: 2, payload: {} });
  assert.equal(e.run().status, 'idle');
});
test('Encounter import rejects poison input without changing current roster or session', () => {
  const e = new Encounter('game');
  e.addCharacter('actor', character());
  e.registerAction({ id: 'noop', targets: [{ id: 'one', min: 1, max: 1 }], stages: [] });
  const base = e.exportSession();
  const hostile: any = { ...base, poison: JSON.parse('{"constructor":true}') };
  assert.throws(() => e.restoreSession(hostile), /unsafe object key/);
  assert.equal(e.operations.size, 0);
  assert.equal(e.exportSession().opSequence, base.opSequence);
  const valid = JSON.parse(JSON.stringify(base));
  e.restoreSession(valid);
  assert.equal(e.operations.size, 0);
});
test('Encounter snapshot depth limit rejects malicious nested payload without mutating queue', () => {
  const e = new Encounter('game');
  e.addCharacter('actor', character());
  e.registerAction({ id: 'noop', targets: [{ id: 'one', min: 1, max: 1 }], stages: [] });
  const op = e.submit({
    definition: 'noop',
    source: 'actor',
    targets: { one: ['actor'] },
    speed: 3,
    payload: {}
  });
  const snapshot = e.exportSession();
  const copy = new Encounter('game');
  copy.addCharacter('actor', character());
  copy.registerAction({ id: 'noop', targets: [{ id: 'one', min: 1, max: 1 }], stages: [] });
  let depth: any = {};
  const inner = depth;
  for (let i = 0; i < 135; i++) {
    depth = depth.value = {};
  }
  (snapshot as any).unsafe = inner;
  assert.throws(() => copy.restoreSession(snapshot), /nesting limit/);
  assert.equal(copy.operations.size, 0);
  assert.equal(copy.exportSession().opSequence, 0);
});
