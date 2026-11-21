import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Presentation } from '../src/presentation.js';
import { createDemo, light, dark, sheet } from '../examples/fire-strike.js';

test('stable UI element binds to character field even when property hierarchy changes', () => {
  const { engine: e, presentation: p } = createDemo();
  assert.equal(p.view('might').value, 12);
  e.add({ id: 'otherParent', fields: { value: { type: 'number', value: 0 } } });
  e.move('might', 'otherParent');
  assert.equal(p.view('might').value, 12);
  p.dispose();
});
test('indirect binding tracks equipped property, rebinds dynamically and drops old subscription', () => {
  const { engine: e, presentation: p } = createDemo();
  assert.equal(p.view('equippedWeapon').value, 6);
  let calls = 0;
  p.subscribe('equippedWeapon', () => calls++);
  e.set('ironSword.damage', 7);
  assert.equal(calls, 1);
  e.set('equipment.weapon', 'steelSword');
  assert.equal(p.view('equippedWeapon').value, 9);
  assert.equal(calls, 2);
  e.set('ironSword.damage', 8);
  assert.equal(calls, 2);
  e.set('steelSword.damage', 10);
  assert.equal(calls, 3);
  p.dispose();
});
test('multiple UI instances may show same property but only corresponding subscribers refresh', () => {
  const { engine: e, presentation: p } = createDemo();
  let health = 0,
    editor = 0,
    might = 0;
  p.subscribe('healthBar', () => health++);
  p.subscribe('healthNumber', () => editor++);
  p.subscribe('might', () => might++);
  e.set('defender.hp', 26);
  assert.equal(health, 1);
  assert.equal(editor, 1);
  assert.equal(might, 0);
  p.dispose();
});
test('conditional hidden text appears after threshold, independent from engine state', () => {
  const { engine: e, presentation: p } = createDemo();
  assert.equal(p.view('warning').visible, false);
  e.set('defender.hp', 12);
  assert.equal(p.view('warning').visible, true);
  p.dispose();
});
test('expanded fields are UI-only and do not change engine revision', () => {
  const { engine: e, presentation: p } = createDemo();
  const rev = e.revision;
  assert.equal(p.view('extraInfo').visible, false);
  p.setExpanded('resistance', true);
  assert.equal(p.view('extraInfo').visible, true);
  assert.equal(e.revision, rev);
  assert.equal(p.view('extraInfo').text, 'Potency 1 resistance');
  p.dispose();
});
test('light and dark modes change shared style tokens without modifying properties', () => {
  const { engine: e, presentation: p } = createDemo();
  const old = e.revision;
  let called = 0;
  p.subscribe('might', () => called++);
  p.setTheme(dark);
  assert.equal(e.revision, old);
  assert.equal(called, 1);
  assert.equal(p.view('might').style.background, 'var(--surface)');
  p.dispose();
});
test('inactive values display stored snapshot while controls are disabled', () => {
  const e = new Engine();
  e.add({ id: 'ability', fields: { value: { type: 'number', value: 7 } } });
  const p = new Presentation(
    e,
    {
      id: 'x',
      tabs: [{ id: 'main', title: 'Main', elements: ['b'] }],
      elements: [
        {
          id: 'b',
          type: 'stat',
          bind: { property: 'ability', field: 'value' },
          commands: { click: [{ kind: 'set', path: 'ability.value', value: C(99) }] }
        }
      ]
    },
    light
  );
  assert.equal(p.view('b').value, 7);
  e.activate('ability', false);
  assert.equal(p.view('b').active, false);
  assert.equal(p.view('b').value, 7);
  assert.equal(p.dispatch('b', 'click'), false);
  assert.equal(e.inspect('ability.value').value, 7);
  p.dispose();
});
test('selector collection follows indexed metadata changes and activation', () => {
  const e = new Engine();
  e.add({
    id: 'sword',
    metadata: { category: 'weapon' },
    fields: { damage: { type: 'number', value: 4 } }
  });
  const p = new Presentation(
    e,
    {
      id: 'collection',
      tabs: [{ id: 'main', title: 'Main', elements: ['gear'] }],
      elements: [{ id: 'gear', type: 'collection', selector: { where: { category: 'weapon' } } }]
    },
    light
  );
  assert.deepEqual(p.view('gear').members, ['sword']);
  e.add({
    id: 'axe',
    metadata: { category: 'weapon' },
    fields: { damage: { type: 'number', value: 6 } }
  });
  assert.deepEqual(p.view('gear').members, ['sword', 'axe']);
  e.setMetadata('axe', 'category', 'armor');
  assert.deepEqual(p.view('gear').members, ['sword']);
  p.dispose();
});
test('layout edit reindexes a binding and does not touch character revision', () => {
  const { engine: e, presentation: p } = createDemo();
  const original = e.revision;
  let calls = 0;
  p.subscribe('might', () => calls++);
  p.updateElement({
    id: 'might',
    type: 'stat',
    text: 'My new stat',
    bind: { property: 'deftness', field: 'value' }
  });
  assert.equal(e.revision, original);
  assert.equal(p.view('might').value, 10);
  assert.equal(calls, 1);
  e.set('might.value', 19);
  assert.equal(calls, 1);
  e.set('deftness.value', 11);
  assert.equal(calls, 2);
  p.dispose();
});
test('layout export includes UI state but no character fields', () => {
  const { engine: e, presentation: p } = createDemo();
  p.setExpanded('resistance', true);
  const saved = p.exportLayout();
  assert.equal(saved.elements.find(el => el.id === 'resistance')?.expanded, true);
  assert.equal('properties' in saved, false);
  p.dispose();
});
test('template-style text, conditions and UI element ID independent of property', () => {
  const { engine: e, presentation: p } = createDemo();
  assert.equal(p.view('equippedWeapon').value, 6);
  e.set('equipment.weapon', 'steelSword');
  assert.equal(p.view('equippedWeapon').value, 9);
  p.dispose();
});

test('nested UI cards preserve bindings and do not change character hierarchy', () => {
  const e = new Engine();
  e.add({ id: 'hp', name: 'HP', fields: { value: { type: 'number', value: 21 } } });
  const p = new Presentation(
    e,
    {
      id: 'sheet',
      tabs: [{ id: 'overview', title: 'Overview', elements: ['container', 'child'] }],
      elements: [
        {
          id: 'container',
          type: 'text',
          props: { dropTargetEnabled: true, acceptedElementTypes: ['resource'] }
        },
        { id: 'child', type: 'resource', bind: { property: 'hp', field: 'value' } }
      ]
    },
    light
  );
  const before = e.revision;
  assert.throws(() => p.nestElement('container', 'container'), /cycle|nesting/i);
  p.nestElement('child', 'container');
  assert.equal(e.revision, before);
  assert.deepEqual(p.exportLayout().tabs[0].elements, ['container']);
  assert.deepEqual(p.exportLayout().elements.find(x => x.id === 'container')?.children, ['child']);
  let calls = 0;
  p.subscribe('child', () => calls++);
  e.set('hp.value', 13);
  assert.equal(p.view('child').value, 13);
  assert.equal(calls, 1);
  p.moveElement('child', 'overview', 0);
  assert.deepEqual(p.exportLayout().elements.find(x => x.id === 'container')?.children, []);
  assert.deepEqual(p.exportLayout().tabs[0].elements, ['child', 'container']);
  p.dispose();
});

test('UI drop admission uses declarative limits without modifying character state', () => {
  const e = new Engine();
  e.add({ id: 'hp', fields: { value: { type: 'number', value: 21 } } });
  const p = new Presentation(
    e,
    {
      id: 'drop-policy',
      tabs: [{ id: 'overview', title: 'Overview', elements: ['slot', 'a', 'b', 'c'] }],
      elements: [
        {
          id: 'slot',
          type: 'panel',
          props: {
            dropTargetEnabled: true,
            dropWhen: {
              op: 'and',
              args: [
                { op: 'eq', args: [{ ref: 'drag.type' }, { const: 'text' }] },
                { op: 'lte', args: [{ ref: 'container.nextCount' }, { const: 1 }] }
              ]
            }
          }
        },
        { id: 'a', type: 'text' },
        { id: 'b', type: 'text' },
        { id: 'c', type: 'bar' }
      ]
    },
    light
  );
  const rev = e.revision;
  assert.equal(p.canNestElement('a', 'slot'), true);
  p.nestElement('a', 'slot');
  assert.equal(e.revision, rev);
  assert.equal(p.canNestElement('b', 'slot'), false);
  assert.throws(() => p.nestElement('b', 'slot'), /admission condition/);
  assert.throws(() => p.nestElement('c', 'slot'), /admission condition/);
  assert.deepEqual(p.exportLayout().elements.find(x => x.id === 'slot')?.children, ['a']);
  assert.ok(p.exportLayout().tabs[0].elements.includes('b'));
  p.moveElement('a', 'overview', 0);
  assert.equal(p.canNestElement('b', 'slot'), true);
  p.nestElement('b', 'slot');
  assert.equal(e.read('hp.value'), 21);
  p.dispose();
});
test('UI drop predicates reject arbitrary Engine references', () => {
  const e = new Engine();
  e.add({ id: 'hp', fields: { value: { type: 'number', value: 5 } } });
  const p = new Presentation(
    e,
    {
      id: 'restricted',
      tabs: [{ id: 'overview', title: 'Overview', elements: ['slot', 'a'] }],
      elements: [
        {
          id: 'slot',
          type: 'panel',
          props: { dropTargetEnabled: true, dropWhen: { ref: 'hp.value' } }
        },
        { id: 'a', type: 'text' }
      ]
    },
    light
  );
  assert.throws(() => p.nestElement('a', 'slot'), /Unsupported UI drop reference/);
  p.dispose();
});
