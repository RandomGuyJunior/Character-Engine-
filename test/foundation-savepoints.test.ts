import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Encounter } from '../src/encounter.js';
import { ContainerRuntime } from '../src/containers.js';

const item = (id: string, value = 0, parent?: string) => ({
  id,
  parent,
  fields: { value: { type: 'number' as const, value } }
});
test('aborted transaction restores revision, property graph, and observer silence', () => {
  const e = new Engine();
  e.addMany([item('root'), item('left', 5, 'root'), item('right', 7)]);
  const before = e.revision;
  let notifications = 0;
  e.subscribeChanges(() => notifications++);
  assert.throws(
    () =>
      e.transaction(() => {
        e.set('left.value', 18);
        e.move('left', 'right');
        e.add(item('created', 4, 'right'));
        throw Error('abort');
      }),
    /abort/
  );
  assert.equal(e.revision, before);
  assert.equal(e.read('left.value'), 5);
  assert.equal(e.require('left').parent, 'root');
  assert.equal(e.properties.has('created'), false);
  assert.deepEqual([...e.require('root').children], ['left']);
  assert.equal(notifications, 0);
});
test('nested savepoint restores its version while outer commits retained edits', () => {
  const e = new Engine();
  e.addMany([item('a'), item('b')]);
  const initial = e.revision;
  e.transaction(() => {
    e.set('a.value', 1);
    const checkpoint = e.revision;
    assert.throws(
      () =>
        e.transaction(() => {
          e.set('a.value', 100);
          e.move('b', 'a');
          throw Error('nested failure');
        }),
      /nested failure/
    );
    assert.equal(e.revision, checkpoint);
    assert.equal(e.read('a.value'), 1);
    assert.equal(e.require('b').parent, undefined);
    e.set('b.value', 2);
  });
  assert.equal(e.read('a.value'), 1);
  assert.equal(e.read('b.value'), 2);
  assert.equal(e.revision, initial + 2);
});
test('commit-time event error rolls back value, revision and publications', () => {
  const e = new Engine();
  e.add(item('hp', 10));
  e.registerEvent({
    id: 'fail',
    triggers: [{ kind: 'field', path: 'hp.value', test: 'decreased' }],
    actions: [{ kind: 'set', path: 'missing.field', value: C(1) }]
  });
  const before = e.revision;
  const observed: string[] = [];
  e.subscribeChanges(cs => observed.push(...cs.map(x => x.path)));
  assert.throws(() => e.set('hp.value', 9), /Missing property/);
  assert.equal(e.read('hp.value'), 10);
  assert.equal(e.revision, before);
  assert.deepEqual(observed, []);
  e.set('hp.value', 11);
  assert.equal(e.read('hp.value'), 11);
  assert.ok(e.revision > before);
});
test('duplicate local operation ID does not consume the sequence number', () => {
  const e = new Engine();
  e.registerOperationDefinition({ id: 'nothing', triggers: [], apply: [] });
  e.submit({ id: 'fixed', definition: 'nothing', source: 'a', target: 'b', speed: 1, payload: {} });
  const sequence = e.exportSession().opSequence;
  assert.throws(
    () =>
      e.beginOperation({
        id: 'fixed',
        definition: 'nothing',
        source: 'a',
        target: 'b',
        speed: 1,
        payload: {}
      }),
    /Duplicate operation/
  );
  assert.equal(e.exportSession().opSequence, sequence);
  const second = e.submit({
    definition: 'nothing',
    source: 'a',
    target: 'b',
    speed: 1,
    payload: {}
  });
  assert.equal(second.sequence, sequence + 1);
  assert.equal(second.id, 'op_' + (sequence + 1));
});
test('duplicate Encounter operation ID cannot change queue sequence ordering', () => {
  const encounter = new Encounter('sequence-check');
  const a = new Engine();
  a.add(item('hp', 10));
  encounter.addCharacter('a', a);
  encounter.registerAction({
    id: 'noop',
    targets: [{ id: 't', min: 1, max: 1 }],
    stages: [{ slot: 't', effects: [] }]
  });
  const input = { definition: 'noop', source: 'a', targets: { t: ['a'] }, speed: 1, payload: {} };
  const first = encounter.submit({ ...input, id: 'custom' });
  const sequence = encounter.exportSession().opSequence;
  assert.throws(
    () => encounter.submit({ ...input, id: 'custom' }),
    /Duplicate encounter operation/
  );
  assert.equal(encounter.exportSession().opSequence, sequence);
  const second = encounter.submit(input);
  assert.equal(second.sequence, sequence + 1);
  assert.equal(second.id, 'enc_op_' + (sequence + 1));
  assert.ok(first.sequence < second.sequence);
});
test('container cache restores correctness after nested and outer rollback', () => {
  const e = new Engine();
  e.addMany([
    { id: 'cart', fields: { mass: { type: 'number', value: 0 } } },
    { id: 'bag', parent: 'cart', fields: { mass: { type: 'number', value: 3 } } },
    { id: 'stone', parent: 'bag', fields: { mass: { type: 'number', value: 7 } } },
    { id: 'other', fields: { mass: { type: 'number', value: 2 } } }
  ]);
  const c = new ContainerRuntime(e, {
    version: 1,
    aggregates: [{ id: 'mass', sourceField: 'mass' }],
    constraints: []
  });
  const original = e.revision;
  assert.throws(
    () =>
      e.transaction(() => {
        e.move('stone', 'other');
        assert.equal(c.total('cart', 'mass'), 3);
        assert.throws(
          () =>
            e.transaction(() => {
              e.set('bag.mass', 50);
              assert.equal(c.total('cart', 'mass'), 50);
              throw Error('nested');
            }),
          /nested/
        );
        assert.equal(c.total('cart', 'mass'), 3);
        throw Error('outer');
      }),
    /outer/
  );
  assert.equal(e.revision, original);
  assert.equal(c.total('cart', 'mass'), 10);
  assert.equal(c.total('other', 'mass'), 2);
  e.move('stone', 'other');
  assert.equal(c.total('cart', 'mass'), 3);
  c.dispose();
});
test('randomized failing savepoints preserve reference model and revision', () => {
  const e = new Engine();
  const ids = Array.from({ length: 40 }, (_, i) => 'v' + i);
  for (const id of ids) {
    e.add(item(id, 0));
  }
  const values = new Map(ids.map(id => [id, 0]));
  let state = 0x5eed42;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  for (let n = 0; n < 350; n++) {
    const changes = Array.from({ length: 3 }, () => ({
      id: ids[next() % ids.length],
      value: (next() % 1000) - 500
    }));
    const fail = n % 3 === 0;
    const version = e.revision;
    if (fail) {
      assert.throws(
        () =>
          e.transaction(() => {
            for (const change of changes) {
              e.set(change.id + '.value', change.value);
            }
            throw Error('injected');
          }),
        /injected/
      );
    } else {
      e.transaction(() => {
        for (const change of changes) {
          e.set(change.id + '.value', change.value);
        }
      });
      for (const change of changes) {
        values.set(change.id, change.value);
      }
    }
    if (fail) {
      assert.equal(e.revision, version);
    }
    for (const id of ids) {
      assert.equal(e.read(id + '.value'), values.get(id), 'step ' + n + ': ' + id);
    }
  }
});
