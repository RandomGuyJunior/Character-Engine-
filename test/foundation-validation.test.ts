import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { validateEventSpec, validateCommands } from '../src/validate.js';

const make = () => {
  const e = new Engine();
  e.add({ id: 'actor', fields: { hp: { type: 'number', value: 10 } } });
  return e;
};

test('reject malformed event policies before binding any triggers', () => {
  const invalid: any[] = [
    { id: 'bad', triggers: [{ kind: 'field', path: 'actor.hp', test: 'unknown' }], actions: [] },
    { id: 'bad', triggers: [], policy: { kind: 'everyN', n: 0 }, actions: [] },
    { id: 'bad', triggers: [], policy: { kind: 'everyN', n: 0.5 }, actions: [] },
    {
      id: 'bad',
      triggers: [],
      policy: { kind: 'magnitude', n: Infinity, path: 'actor.hp' },
      actions: []
    },
    { id: 'bad', triggers: [], policy: { kind: 'mystery' }, actions: [] },
    {
      id: 'bad',
      triggers: [{ kind: 'field', path: 'actor.hp', test: 'crossesBelow' }],
      actions: []
    },
    {
      id: 'bad',
      triggers: [{ kind: 'manual' }],
      policy: { kind: 'rearm', rearm: { kind: 'manual' } },
      actions: []
    }
  ];
  const e = make();
  const previous = e.revision;
  for (const bad of invalid) {
    assert.throws(() => e.registerEvent(bad));
  }
  assert.equal(e.events.size, 0);
  assert.equal(e.revision, previous);
  assert.equal(e.read('actor.hp'), 10);
});
test('reject malformed event commands rather than partially registering them', () => {
  const invalid: any[] = [
    { kind: 'set', path: 'actor.hp', value: { op: 'not-a-valid-operator', args: [] } },
    { kind: 'activate', property: 'actor', active: 'false' },
    {
      kind: 'operation',
      input: { definition: 'test', source: 'actor', target: 'actor', speed: NaN, payload: {} }
    },
    {
      kind: 'operation',
      input: {
        definition: 'test',
        source: 'actor',
        target: 'actor',
        speed: 1,
        payload: { invalid: undefined }
      }
    },
    {
      kind: 'selectAdd',
      selector: { where: { category: { arbitrary: 'object' } } },
      field: 'hp',
      value: C(2)
    },
    { kind: 'selectSet', selector: { where: {} }, field: '', value: C(2) },
    { kind: 'unexpected' }
  ];
  const e = make();
  let counter = 0;
  for (const action of invalid) {
    assert.throws(() =>
      e.registerEvent({
        id: 'invalid' + counter,
        triggers: [{ kind: 'manual' }],
        actions: [action]
      } as any)
    );
    counter++;
  }
  assert.equal(e.events.size, 0);
  assert.equal(e.eventHandlers.size, 0);
});
test('invalid handlers do not change handler ordering or registered state', () => {
  const e = make();
  e.registerEvent({ id: 'tick', triggers: [{ kind: 'manual' }], actions: [] });
  const before = e.revision;
  assert.throws(
    () =>
      e.registerEventHandler({
        id: 'invalid',
        event: 'tick',
        owner: 'actor',
        actions: [{ kind: 'set', path: 'actor.hp', value: { op: 'unknown', args: [] } }]
      } as any),
    /Unknown expression operator/
  );
  assert.equal(e.eventHandlers.size, 0);
  assert.equal(e.revision, before);
  e.registerEventHandler({
    id: 'valid',
    event: 'tick',
    owner: 'actor',
    order: 0,
    actions: [{ kind: 'add', path: 'actor.hp', value: C(2) }]
  });
  e.fireEvent('tick');
  assert.equal(e.read('actor.hp'), 12);
});
test('reject oversized event programs before installing any registration', () => {
  const e = make();
  assert.throws(
    () =>
      e.registerEvent({
        id: 'huge',
        triggers: [],
        actions: Array.from({ length: 4097 }, () => ({ kind: 'event' as const, id: 'a' }))
      }),
    /Invalid event command list/
  );
  assert.equal(e.events.size, 0);
});
test('ordinary data-defined selector and operation commands remain supported', () => {
  const e = make();
  e.add({
    id: 'weapon',
    metadata: { category: 'blade' },
    fields: { damage: { type: 'number', value: 1 } }
  });
  e.registerOperationDefinition({ id: 'noop', triggers: [], apply: [] });
  e.registerEvent({
    id: 'enhance',
    triggers: [{ kind: 'manual' }],
    actions: [
      {
        kind: 'selectAdd',
        selector: { where: { category: 'blade' } },
        field: 'damage',
        value: C(3)
      },
      {
        kind: 'operation',
        input: { definition: 'noop', source: 'actor', target: 'actor', speed: 5, payload: {} }
      }
    ]
  });
  e.fireEvent('enhance');
  assert.equal(e.read('weapon.damage'), 4);
  assert.equal(e.pendingOperations, 1);
  assert.equal(e.run().status, 'idle');
});
test('standalone validation rejects invalid commands without mutating inputs', () => {
  const actions = [{ kind: 'set', path: 'actor.hp', value: C(10) }];
  const original = JSON.stringify(actions);
  validateCommands(actions);
  assert.equal(JSON.stringify(actions), original);
  assert.throws(
    () =>
      validateEventSpec({
        id: 'bad',
        triggers: [{ kind: 'field', path: 'actor.hp', test: 'becomes', value: () => 42 }]
      }),
    /non-JSON/
  );
});
