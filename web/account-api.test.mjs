import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from './serve.mjs';

test('local accounts own characters; mutations are revisioned, validated and persistent', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ajourney-account-test-'));
  const server = createAppServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (path, method = 'GET', body, cookie, headers = {}) => {
    const response = await fetch(base + '/api/' + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie ? { cookie } : {}),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return {
      status: response.status,
      data: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0]
    };
  };
  const password = 'local-not-a-real-password-2030';
  try {
    const guest = await call('characters');
    assert.equal(guest.status, 401);
    const registration = await call('register', 'POST', { username: 'Theodore', password });
    assert.equal(registration.status, 201);
    assert.match(registration.cookie, /^ajourney_session=[a-f0-9]{64}$/);
    assert.equal(registration.data.user.username, 'theodore');
    const userCookie = registration.cookie;
    const content = await readFile(join(dataDir, 'accounts.json'), 'utf8');
    assert.ok(!content.includes(password), 'plaintext password must never be stored');
    assert.match(content, /"passwordHash":"[a-f0-9]{128}"/);
    const who = await call('session', 'GET', undefined, userCookie);
    assert.equal(who.data.user.username, 'theodore');
    const made = await call('characters', 'POST', { name: 'Theodore Vale' }, userCookie);
    assert.equal(made.status, 201);
    const id = made.data.character.id;
    assert.equal(made.data.character.revision, 1);
    assert.equal(made.data.character.sheet.tabs[0].id, 'overview');
    const edits = await call(
      'characters/' + id,
      'PATCH',
      {
        revision: 1,
        mutations: [
          {
            kind: 'property.add',
            property: {
              id: 'might',
              name: 'Might',
              fields: {
                value: { type: 'number', value: 14 },
                maximum: { type: 'number', value: 20 }
              }
            }
          },
          {
            kind: 'property.add',
            property: {
              id: 'modifier',
              name: 'Might modifier',
              fields: {
                value: {
                  type: 'number',
                  formula: {
                    op: 'floor',
                    args: [
                      {
                        op: 'div',
                        args: [
                          { op: 'sub', args: [{ ref: 'might.value' }, { const: 10 }] },
                          { const: 2 }
                        ]
                      }
                    ]
                  }
                }
              }
            }
          },
          {
            kind: 'element.add',
            tab: 'overview',
            element: {
              id: 'might-card',
              type: 'resource',
              text: 'Might',
              bind: { property: 'might', field: 'value' },
              bindings: { maximum: { property: 'might', field: 'maximum' } },
              props: {
                tooltip: 'A strength-like score',
                expandable: true,
                displayOrder: ['label', 'value', 'bar', 'details']
              }
            }
          }
        ]
      },
      userCookie
    );
    assert.equal(edits.status, 200, JSON.stringify(edits.data));
    assert.equal(edits.data.character.revision, 2);
    const edit2 = await call(
      'characters/' + id,
      'PATCH',
      {
        revision: 2,
        mutations: [
          { kind: 'property.value.set', id: 'might', field: 'value', value: 16 },
          { kind: 'property.metadata.set', id: 'might', key: 'category', value: 'attribute' }
        ]
      },
      userCookie
    );
    assert.equal(edit2.status, 200, JSON.stringify(edit2.data));
    assert.equal(edit2.data.character.revision, 3);
    const stale = await call(
      'characters/' + id,
      'PATCH',
      { revision: 2, mutations: [] },
      userCookie
    );
    assert.equal(stale.status, 409);
    const failure = await call(
      'characters/' + id,
      'PATCH',
      {
        revision: 3,
        mutations: [
          { kind: 'property.value.set', id: 'might', field: 'value', value: 30 },
          { kind: 'property.value.set', id: 'missing', field: 'value', value: 3 }
        ]
      },
      userCookie
    );
    assert.equal(failure.status, 400);
    const after = await call('characters/' + id, 'GET', undefined, userCookie);
    assert.equal(after.data.character.revision, 3);
    const savedProps = after.data.character.game.character.properties;
    const might = savedProps.find(p => p.id === 'might');
    assert.equal(might.fields.value.value, 16);
    assert.equal(after.data.character.sheet.elements[0].props.tooltip, 'A strength-like score');
    const tabAdd = await call(
      'characters/' + id,
      'PATCH',
      { revision: 3, mutations: [{ kind: 'tab.add', id: 'inventory', title: 'Inventory' }] },
      userCookie
    );
    assert.equal(tabAdd.status, 200);
    assert.equal(tabAdd.data.character.sheet.tabs.length, 2);
    const tabRename = await call(
      'characters/' + id,
      'PATCH',
      { revision: 4, mutations: [{ kind: 'tab.rename', id: 'inventory', title: 'Equipment' }] },
      userCookie
    );
    assert.equal(tabRename.status, 200);
    assert.equal(tabRename.data.character.sheet.tabs[1].title, 'Equipment');
    const tabRemove = await call(
      'characters/' + id,
      'PATCH',
      { revision: 5, mutations: [{ kind: 'tab.remove', id: 'inventory' }] },
      userCookie
    );
    assert.equal(tabRemove.status, 200);
    const modular = await call(
      'characters/' + id,
      'PATCH',
      {
        revision: 6,
        mutations: [
          {
            kind: 'property.add',
            property: { id: 'empty', name: 'Optional subvalues', fields: {} }
          },
          {
            kind: 'element.add',
            tab: 'overview',
            element: {
              id: 'linked-display',
              type: 'text',
              text: 'Stat display',
              props: {
                linkedProperties: ['might', 'empty'],
                features: ['text', 'bar', 'tooltip'],
                textContent: 'Health {{might.value}}',
                barCurrent: 'might.value',
                barMaximum: 'might.maximum',
                tooltip: 'Linked Might is {{might.value}}'
              }
            }
          }
        ]
      },
      userCookie
    );
    assert.equal(modular.status, 200, JSON.stringify(modular.data));
    assert.equal(modular.data.character.revision, 7);
    const emptyProperty = modular.data.character.game.character.properties.find(
      p => p.id === 'empty'
    );
    assert.deepEqual(emptyProperty.fields, {});
    const linkedElement = modular.data.character.sheet.elements.find(
      e => e.id === 'linked-display'
    );
    assert.deepEqual(linkedElement.props.linkedProperties, ['might', 'empty']);
    assert.deepEqual(linkedElement.props.features, ['text', 'bar', 'tooltip']);
    const layout = await call(
      'characters/' + id,
      'PATCH',
      {
        revision: 7,
        mutations: [
          { kind: 'tab.columns.set', id: 'overview', columns: 3 },
          {
            kind: 'element.add',
            tab: 'overview',
            element: {
              id: 'book-card',
              type: 'text',
              text: 'Ash Remembered, Not Spoken',
              icon: '📚',
              grid: { span: 2, column: 2 },
              props: {
                linkedProperties: ['might'],
                detailMode: 'focus',
                appearance: {
                  header: true,
                  headerBackground: '#659638',
                  headerForeground: '#ffffff',
                  border: true,
                  borderColor: '#374147'
                },
                parts: [
                  {
                    id: 'quantity',
                    kind: 'text',
                    slot: 'display',
                    title: 'Quantity',
                    text: '1',
                    span: 1,
                    column: 1
                  },
                  {
                    id: 'progress',
                    kind: 'bar',
                    slot: 'display',
                    current: 'might.value',
                    maximum: 'might.maximum',
                    span: 1,
                    column: 2
                  },
                  {
                    id: 'long-text',
                    kind: 'text',
                    slot: 'focus',
                    text: 'PyrraK history',
                    condition: { path: 'might.value', op: 'gte', value: 10 },
                    span: 3,
                    column: 1
                  }
                ]
              }
            }
          }
        ]
      },
      userCookie
    );
    assert.equal(layout.status, 200, JSON.stringify(layout.data));
    assert.equal(layout.data.character.sheet.tabs[0].columns, 3);
    const book = layout.data.character.sheet.elements.find(e => e.id === 'book-card');
    assert.equal(book.props.parts.length, 3);
    assert.equal(book.grid.column, 2);
    assert.equal(book.props.detailMode, 'focus');
    const invalid = structuredClone(book);
    invalid.props.appearance.headerBackground = 'red;background:url(https://hostile)';
    const refused = await call(
      'characters/' + id,
      'PATCH',
      { revision: 8, mutations: [{ kind: 'element.update', element: invalid }] },
      userCookie
    );
    assert.equal(refused.status, 400);
    const afterInvalid = await call('characters/' + id, 'GET', undefined, userCookie);
    assert.equal(afterInvalid.data.character.revision, 8);
    assert.equal(afterInvalid.data.character.sheet.tabs[0].columns, 3);
    const second = await call('register', 'POST', {
      username: 'Mira',
      password: 'another-local-test-password'
    });
    assert.equal(second.status, 201);
    const otherCookie = second.cookie;
    assert.deepEqual((await call('characters', 'GET', undefined, otherCookie)).data.characters, []);
    assert.equal((await call('characters/' + id, 'GET', undefined, otherCookie)).status, 404);
    assert.equal(
      (await call('characters/' + id, 'PATCH', { revision: 8, mutations: [] }, otherCookie)).status,
      404
    );
    const badOrigin = await call('characters', 'POST', { name: 'Attack' }, userCookie, {
      origin: 'https://evil.example'
    });
    assert.equal(badOrigin.status, 403);
    const rootPage = await fetch(base + '/');
    assert.equal(rootPage.status, 200);
    assert.match(await rootPage.text(), /CHARACTER STUDIO/);
    for (const secretPath of [
      '/web/account-api.mjs',
      '/web/serve.mjs',
      '/.ajourney-dev-data/accounts.json'
    ]) {
      assert.equal((await fetch(base + secretPath)).status, 404);
    }
    const logout = await call('logout', 'POST', {}, userCookie);
    assert.equal(logout.status, 200);
    assert.equal((await call('characters', 'GET', undefined, userCookie)).status, 401);
    const login = await call('login', 'POST', { username: 'THEODORE', password });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(
      (await call('characters', 'GET', undefined, login.cookie)).data.characters.length,
      1
    );
    const wrongRevision = await call(
      'characters/' + id,
      'DELETE',
      { revision: 7, confirm: true },
      login.cookie
    );
    assert.equal(wrongRevision.status, 409);
    const withoutConfirmation = await call(
      'characters/' + id,
      'DELETE',
      { revision: 8, confirm: false },
      login.cookie
    );
    assert.equal(withoutConfirmation.status, 400);
    assert.equal(
      (await call('characters/' + id, 'DELETE', { revision: 8, confirm: true }, otherCookie))
        .status,
      404
    );
    const removed = await call(
      'characters/' + id,
      'DELETE',
      { revision: 8, confirm: true },
      login.cookie
    );
    assert.equal(removed.status, 200);
    assert.equal(removed.data.deleted, id);
    assert.deepEqual(
      (await call('characters', 'GET', undefined, login.cookie)).data.characters,
      []
    );
    assert.equal((await call('characters/' + id, 'GET', undefined, login.cookie)).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});
test('local authentication rejects weak secrets and does not return password hashes in API responses', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ajourney-auth-test-'));
  const server = createAppServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = async (url, body) => {
    const res = await fetch(base + '/api/' + url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: res.status, value: await res.text() };
  };
  try {
    const short = await request('register', { username: 'test', password: 'short' });
    assert.equal(short.status, 400);
    const good = await request('register', {
      username: 'tester',
      password: 'a-secure-local-example-password'
    });
    assert.equal(good.status, 201);
    assert.ok(!good.value.includes('passwordHash'));
    assert.ok(!good.value.includes('salt'));
    const wrong = await request('login', { username: 'tester', password: 'not-correct' });
    assert.equal(wrong.status, 401);
  } finally {
    await new Promise(r => server.close(r));
    await rm(dataDir, { recursive: true, force: true });
  }
});
