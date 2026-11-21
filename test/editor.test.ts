import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../src/engine.js';
import { Presentation, Theme } from '../src/presentation.js';

const theme: Theme = {
  id: 'light',
  tokens: { surface: '#f6f6f6' },
  components: { stat: { color: 'surface' } }
};
const make = () => {
  const e = new Engine();
  e.add({ id: 'might', fields: { value: { type: 'number', value: 16 } } });
  e.add({ id: 'deftness', fields: { value: { type: 'number', value: 12 } } });
  const p = new Presentation(
    e,
    {
      id: 'combat',
      tabs: [
        { id: 'overview', title: 'Overview', elements: ['might'] },
        { id: 'stats', title: 'Statistics', elements: ['deftness'] }
      ],
      elements: [
        { id: 'might', type: 'stat', bind: { property: 'might', field: 'value' } },
        { id: 'deftness', type: 'stat', bind: { property: 'deftness', field: 'value' } }
      ]
    },
    theme
  );
  return { e, p };
};

test('moving UI elements between tabs has no effect on character data or revisions', () => {
  const { e, p } = make();
  const revision = e.revision;
  p.moveElement('might', 'stats', 0);
  assert.deepEqual(
    p.exportLayout().tabs.map(t => t.elements),
    [[], ['might', 'deftness']]
  );
  assert.equal(e.revision, revision);
  assert.equal(p.view('might').value, 16);
  assert.equal(e.require('might').parent, undefined);
  p.dispose();
});

test('adding and deleting a visual element never deletes or changes the bound property', () => {
  const { e, p } = make();
  const revision = e.revision;
  p.addElement(
    { id: 'might_copy', type: 'stat', bind: { property: 'might', field: 'value' } },
    'overview'
  );
  assert.equal(p.view('might_copy').value, 16);
  e.set('might.value', 18);
  assert.equal(p.view('might_copy').value, 18);
  p.removeElement('might_copy');
  assert.equal(e.read('might.value'), 18);
  assert.equal(p.elements.has('might_copy'), false);
  assert.equal(e.revision, revision + 1);
  p.dispose();
});

test('invalid visual nesting edit rolls back layout but does not affect engine', () => {
  const { e, p } = make();
  const before = JSON.stringify(p.exportLayout()),
    revision = e.revision;
  assert.throws(
    () => p.addElement({ id: 'bad', type: 'text', children: ['missing'] }, 'overview'),
    /Unknown UI child/
  );
  assert.equal(JSON.stringify(p.exportLayout()), before);
  assert.equal(e.revision, revision);
  p.dispose();
});

test('layout subscribers are notified for editor changes, but not ordinary numeric values', () => {
  const { e, p } = make();
  let edits = 0;
  const off = p.subscribeLayout(() => edits++);
  p.moveElement('might', 'stats', 1);
  p.addElement({ id: 'label', type: 'text', text: 'Spellbook' }, 'overview');
  p.removeElement('label');
  assert.equal(edits, 3);
  e.set('might.value', 19);
  assert.equal(edits, 3);
  off();
  p.dispose();
});

test('visual layout works without any property hierarchy and supports conditional text', () => {
  const { e, p } = make();
  p.addElement(
    {
      id: 'message',
      type: 'text',
      text: 'Strong!',
      visibleWhen: {
        kind: 'field',
        bind: { property: 'might', field: 'value' },
        op: 'gt',
        value: 15
      }
    },
    'overview'
  );
  assert.equal(p.view('message').visible, true);
  e.set('might.value', 14);
  assert.equal(p.view('message').visible, false);
  p.dispose();
});
