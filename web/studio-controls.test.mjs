import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createStudioControls } from './studio-controls.mjs';

class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.listeners = new Map();
    this.className = '';
    this.title = '';
    this.value = '';
    this.hidden = false;
    this.type = '';
    this.classList = {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      }
    };
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  addEventListener(event, listener) {
    this.listeners.set(event, listener);
  }
  setAttribute(key, value) {
    (this.attributes ??= {})[key] = value;
  }
  querySelector() {
    return null;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
}

test('Studio control construction retains native event semantics without Engine ownership', () => {
  const previousDocument = globalThis.document;
  const toast = new FakeElement('div');
  globalThis.document = { createElement: tag => new FakeElement(tag) };

  try {
    const controls = createStudioControls({
      $: () => toast,
      state: {
        engine: null,
        formulaIndex: {
          search() {
            return [];
          }
        }
      },
      fieldSuggestions: () => [],
      hexColor: () => ''
    });

    assert.ok(toast.listeners.has('click'), 'toast listener is installed exactly once');
    let clicks = 0;
    const action = controls.button('Create item', event => {
      assert.equal(typeof event.stopPropagation, 'function');
      clicks++;
    });
    assert.equal(action.type, 'button');
    assert.equal(action.title, 'Create a new configurable item.');
    action.listeners.get('click')({ stopPropagation() {} });
    assert.equal(clicks, 1);

    const label = controls.field('Property name', 'Mana', null);
    assert.equal(label.tag, 'label');
    assert.equal(label.children[1].tag, 'input');
    assert.equal(label.children[1].value, 'Mana');
    assert.equal(label.children[1].disabled, false);

    const help = controls.helpLabel('Subvalue ID');
    assert.equal(help.children[1].attributes['aria-expanded'], 'false');
    assert.equal(help.children[1].type, 'button');
  } finally {
    globalThis.document = previousDocument;
  }
});

test('component selection popup displays native radio cards and submits selected option', async () => {
  const previousDocument = globalThis.document;
  const nodes = new Map();
  for (const id of [
    'toast',
    'editor-dialog',
    'editor-form',
    'editor-dialog-fields',
    'editor-dialog-title',
    'editor-dialog-description',
    'editor-submit',
    'editor-cancel'
  ]) {
    nodes.set(id, new FakeElement(id));
  }
  nodes.get('editor-dialog').showModal = () => {
    nodes.get('editor-dialog').open = true;
  };
  nodes.get('editor-dialog').close = () => {
    nodes.get('editor-dialog').open = false;
  };
  FakeElement.prototype.focus = function () {};
  globalThis.document = { createElement: tag => new FakeElement(tag) };
  try {
    const controls = createStudioControls({
      $: id => nodes.get(id),
      state: { engine: null, formulaIndex: { search: () => [] } },
      fieldSuggestions: () => [],
      hexColor: () => ''
    });
    let selected;
    controls.editDialog({
      title: 'Choose component',
      fields: [
        {
          key: 'choice',
          label: 'Component',
          type: 'choice-list',
          options: [
            ['text', 'Text', 'Displays ordinary or rich text'],
            ['tooltip', 'Tooltip', 'Shows information on hover or focus']
          ]
        }
      ],
      onSave: async ({ choice }) => {
        selected = choice;
      }
    });
    const host = nodes.get('editor-dialog-fields');
    const options = host.children[0].children[1].children;
    assert.equal(options.length, 2);
    assert.match(options[1].children[2].textContent, /hover or focus/);
    const secondRadio = options[1].children[0];
    secondRadio.listeners.get('change')();
    await nodes.get('editor-form').onsubmit({ preventDefault() {} });
    assert.equal(selected, 'tooltip');
    assert.equal(nodes.get('editor-dialog').open, false);
  } finally {
    globalThis.document = previousDocument;
  }
});
