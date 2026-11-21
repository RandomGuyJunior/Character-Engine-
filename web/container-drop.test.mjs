import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from './serve.mjs';

test('server enforces saved container rules and UI nesting without moving game state', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ajourney-drop-test-'));
  const server = createAppServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const request = async (path, method = 'GET', body, cookie) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie ? { cookie } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return {
      status: res.status,
      data: await res.json(),
      cookie: res.headers.get('set-cookie')?.split(';')[0]
    };
  };
  try {
    const user = await request('register', 'POST', {
      username: 'DropTester',
      password: 'local-only-drop-test-password'
    });
    assert.equal(user.status, 201);
    const cookie = user.cookie;
    const created = await request('characters', 'POST', { name: 'Container tests' }, cookie);
    assert.equal(created.status, 201);
    const id = created.data.character.id;
    const first = await request(
      'characters/' + id,
      'PATCH',
      {
        revision: 1,
        mutations: [
          {
            kind: 'property.add',
            property: {
              id: 'bag',
              name: 'Bag',
              fields: {
                weight: { type: 'number', value: 0 },
                maxLoad: { type: 'number', value: 10 }
              }
            }
          },
          {
            kind: 'property.add',
            property: {
              id: 'stone',
              name: 'Stone',
              fields: { weight: { type: 'number', value: 15 } }
            }
          },
          {
            kind: 'property.add',
            property: {
              id: 'feather',
              name: 'Feather',
              fields: { weight: { type: 'number', value: 2 } }
            }
          },
          {
            kind: 'element.add',
            tab: 'overview',
            element: {
              id: 'slot',
              type: 'text',
              props: {
                parts: [],
                linkedProperties: [],
                dropTargetEnabled: true,
                acceptedElementTypes: ['text'],
                dropWhen: { op: 'lte', args: [{ ref: 'container.nextCount' }, { const: 1 }] }
              }
            }
          },
          {
            kind: 'element.add',
            tab: 'overview',
            element: { id: 'note', type: 'text', props: { parts: [], linkedProperties: [] } }
          },
          {
            kind: 'element.add',
            tab: 'overview',
            element: { id: 'note2', type: 'text', props: { parts: [], linkedProperties: [] } }
          },
          {
            kind: 'element.add',
            tab: 'overview',
            element: { id: 'stat', type: 'resource', props: { parts: [], linkedProperties: [] } }
          }
        ]
      },
      cookie
    );
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const config = {
      version: 1,
      aggregates: [{ id: 'load', sourceField: 'weight' }],
      constraints: [
        {
          id: 'bag-capacity',
          container: 'bag',
          phase: 'state',
          allowWhen: { op: 'lte', args: [{ ref: 'proposed.load' }, { ref: 'container.maxLoad' }] },
          message: 'Bag cannot hold this weight'
        }
      ]
    };
    const configured = await request(
      'characters/' + id,
      'PATCH',
      { revision: 2, mutations: [], containerConfig: config },
      cookie
    );
    assert.equal(configured.status, 200, JSON.stringify(configured.data));
    const tooHeavy = await request(
      'characters/' + id,
      'PATCH',
      { revision: 3, mutations: [{ kind: 'property.move', id: 'stone', parent: 'bag' }] },
      cookie
    );
    assert.equal(tooHeavy.status, 400);
    const unchanged = await request('characters/' + id, 'GET', undefined, cookie);
    assert.equal(unchanged.data.character.revision, 3);
    assert.deepEqual(unchanged.data.character.containerConfig, config);
    const allowed = await request(
      'characters/' + id,
      'PATCH',
      {
        revision: 3,
        mutations: [
          { kind: 'property.move', id: 'feather', parent: 'bag' },
          { kind: 'element.nest', id: 'note', parent: 'slot' }
        ]
      },
      cookie
    );
    assert.equal(allowed.status, 200, JSON.stringify(allowed.data));
    const bag = allowed.data.character.game.character.properties.find(p => p.id === 'feather');
    assert.equal(bag.parent, 'bag');
    const slot = allowed.data.character.sheet.elements.find(x => x.id === 'slot');
    assert.deepEqual(slot.children, ['note']);
    const tab = allowed.data.character.sheet.tabs.find(x => x.id === 'overview');
    assert.ok(!tab.elements.includes('note'));
    const denied = await request(
      'characters/' + id,
      'PATCH',
      { revision: 4, mutations: [{ kind: 'element.nest', id: 'stat', parent: 'slot' }] },
      cookie
    );
    assert.equal(denied.status, 400);
    const deniedByCondition = await request(
      'characters/' + id,
      'PATCH',
      { revision: 4, mutations: [{ kind: 'element.nest', id: 'note2', parent: 'slot' }] },
      cookie
    );
    assert.equal(deniedByCondition.status, 400, 'server must enforce UI capacity rule');
    const out = await request(
      'characters/' + id,
      'PATCH',
      { revision: 4, mutations: [{ kind: 'element.move', id: 'note', tab: 'overview', index: 0 }] },
      cookie
    );
    assert.equal(out.status, 200, JSON.stringify(out.data));
    assert.equal(out.data.character.sheet.elements.find(x => x.id === 'slot').children.length, 0);
    assert.ok(out.data.character.sheet.tabs[0].elements.includes('note'));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});
