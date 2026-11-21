import { Engine, C } from '../dist/src/engine.js';
import { Presentation } from '../dist/src/presentation.js';
import { DOMComposition } from '../dist/src/visual-dom.js';
import { CompositionEditor } from '../dist/src/visual-editor.js';

const $ = id => document.getElementById(id);
const engine = new Engine();
engine.add({
  id: 'core',
  fields: {
    progress: { type: 'number', value: 0.4 },
    unlocked: { type: 'boolean', value: false }
  }
});
const presentation = new Presentation(
  engine,
  {
    id: 'visual-editor-demo',
    tabs: [{ id: 'main', title: 'Main', elements: ['progress', 'unlocked'] }],
    elements: [
      { id: 'progress', type: 'stat', bind: { property: 'core', field: 'progress' } },
      { id: 'unlocked', type: 'stat', bind: { property: 'core', field: 'unlocked' } }
    ]
  },
  { id: 'night', tokens: {} }
);
const example = {
  version: 1,
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  nodes: [
    {
      id: 'art',
      namespace: 'svg',
      tag: 'svg',
      attributes: { viewBox: '0 0 800 500', preserveAspectRatio: 'xMidYMid meet' }
    },
    {
      id: 'engraved',
      parent: 'art',
      namespace: 'svg',
      tag: 'path',
      attributes: { d: 'M 90 250 Q 250 30 400 250 T 710 250' }
    },
    {
      id: 'glow',
      parent: 'art',
      namespace: 'svg',
      tag: 'path',
      attributes: {
        d: 'M 90 250 Q 250 30 400 250 T 710 250',
        pathLength: '1',
        'stroke-dasharray': '1'
      },
      styles: { 'stroke-dashoffset': '1' }
    },
    {
      id: 'orbit',
      parent: 'art',
      namespace: 'svg',
      tag: 'circle',
      attributes: { cx: '400', cy: '250', r: '120', 'stroke-dasharray': '16 8' }
    },
    { id: 'seal', namespace: 'html', tag: 'button', text: 'Unlock core' }
  ],
  mappings: [
    {
      id: 'progress',
      source: { element: 'progress' },
      target: { node: 'glow', kind: 'style', name: 'stroke-dashoffset' },
      map: { type: 'number', from: 1, to: 0, min: 0, max: 1 }
    },
    {
      id: 'unlocked',
      source: { element: 'unlocked' },
      target: { node: 'seal', kind: 'attribute', name: 'data-unlocked' },
      map: { type: 'boolean' }
    }
  ],
  tracks: [
    {
      id: 'spin',
      node: 'orbit',
      duration: 10000,
      iterations: 'infinite',
      keyframes: [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }]
    },
    {
      id: 'pulse',
      node: 'seal',
      duration: 400,
      keyframes: [{ opacity: 1 }, { opacity: 0.5 }, { opacity: 1 }]
    }
  ],
  timelines: [
    {
      id: 'awaken',
      steps: [
        { track: 'spin', at: 0 },
        { track: 'pulse', at: 200 }
      ]
    }
  ],
  triggers: [
    {
      id: 'unlock-click',
      node: 'seal',
      event: 'click',
      actions: [
        { kind: 'play', track: 'pulse' },
        {
          kind: 'counter',
          id: 'presses',
          threshold: 4,
          onComplete: [
            {
              kind: 'commands',
              commands: [{ kind: 'set', path: 'core.unlocked', value: C(true) }]
            },
            { kind: 'timeline', timeline: 'awaken' }
          ]
        }
      ]
    }
  ]
};
const editor = new CompositionEditor(example, { maxHistory: 100 });
let collection = 'nodes',
  selected = 'glow',
  preview = null,
  queued = false,
  nextId = 1;
let testing = false,
  drag = null;
const status = (message, error = false) => {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
};
function schedulePreview() {
  if (queued) {
    return;
  }
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const staging = document.createElement('div');
    let next;
    try {
      next = new DOMComposition(presentation, staging, editor.snapshot);
      preview?.dispose();
      preview = next;
      $('preview').replaceChildren(...Array.from(staging.childNodes));
      $('stats').textContent =
        editor.count('nodes') + ' nodes · ' + editor.count('tracks') + ' tracks';
      status('Preview updated');
    } catch (error) {
      next?.dispose();
      status(String(error), true);
    }
  });
}
function currentItems() {
  return editor.items(collection);
}
function renderTree() {
  $('collection-title').textContent = collection[0].toUpperCase() + collection.slice(1);
  const host = $('tree');
  host.replaceChildren();
  const items = currentItems();
  if (selected && !items.some(item => item.id === selected)) {
    selected = items[0]?.id ?? null;
  }
  for (const item of items) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', String(selected === item.id));
    button.classList.toggle('selected', selected === item.id);
    button.textContent = item.id;
    if (item.parent) {
      const detail = document.createElement('small');
      detail.textContent = ' ↳ ' + item.parent;
      button.append(detail);
    }
    button.addEventListener('click', () => {
      selected = item.id;
      renderTree();
      renderInspector();
    });
    host.append(button);
  }
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'help';
    empty.textContent = 'No items. Use Add to create one.';
    host.append(empty);
  }
  $('undo').disabled = !editor.canUndo;
  $('redo').disabled = !editor.canRedo;
  $('revision').textContent = 'Revision ' + editor.revision;
  renderInspector();
}
function renderInspector() {
  const item = selected ? editor.get(collection, selected) : undefined;
  $('inspector-empty').hidden = !!item;
  $('inspector-fields').hidden = !item;
  $('delete').disabled = !item;
  if (!item) {
    return;
  }
  $('item-id').value = item.id;
  $('item-json').value = JSON.stringify(item, null, 2);
}
function freshId(prefix) {
  const used = new Set(editor.items(collection).map(item => item.id));
  let name;
  do {
    name = prefix + '-' + nextId++;
  } while (used.has(name));
  return name;
}
function createItem() {
  const document = editor.snapshot;
  let item;
  switch (collection) {
    case 'nodes': {
      const id = freshId('node');
      const parent = selected && document.nodes.find(n => n.id === selected);
      if (parent?.namespace === 'svg') {
        item = {
          id,
          parent: parent.id,
          namespace: 'svg',
          tag: 'circle',
          attributes: { cx: '400', cy: '250', r: '60', fill: 'none', stroke: '#f4b36b' }
        };
      } else {
        item = { id, namespace: 'html', tag: 'div', text: 'New visual element' };
      }
      break;
    }
    case 'mappings':
      if (!document.nodes.length) {
        throw Error('Create a node first');
      }
      item = {
        id: freshId('mapping'),
        source: { element: 'progress' },
        target: { node: document.nodes[0].id, kind: 'text' },
        map: { type: 'number' }
      };
      break;
    case 'tracks':
      if (!document.nodes.length) {
        throw Error('Create a node first');
      }
      item = {
        id: freshId('animation'),
        node: document.nodes[0].id,
        duration: 450,
        keyframes: [{ opacity: 0 }, { opacity: 1 }]
      };
      break;
    case 'timelines':
      item = { id: freshId('timeline'), steps: [] };
      break;
    case 'triggers':
      if (!document.nodes.length) {
        throw Error('Create a node first');
      }
      item = {
        id: freshId('interaction'),
        node: document.nodes.at(-1).id,
        event: 'click',
        actions: []
      };
      break;
  }
  editor.insert(collection, item);
  selected = item.id;
  renderTree();
}
function applyInspector() {
  if (!selected) {
    return;
  }
  try {
    const before = selected;
    const item = JSON.parse($('item-json').value);
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string') {
      throw Error('Expected an object with a valid id');
    }
    if (item.id !== before) {
      editor.rename(collection, before, item.id);
      selected = item.id;
    }
    editor.replaceItem(collection, selected, item);
    status('Changes applied');
  } catch (error) {
    status(String(error), true);
  }
}
$('add').addEventListener('click', () => {
  try {
    createItem();
  } catch (error) {
    status(String(error), true);
  }
});
$('apply').addEventListener('click', applyInspector);
$('item-id').addEventListener('change', () => {
  if (!selected) {
    return;
  }
  const value = $('item-id').value.trim();
  try {
    editor.rename(collection, selected, value);
    selected = value;
    renderTree();
  } catch (error) {
    status(String(error), true);
  }
});
$('delete').addEventListener('click', () => {
  if (!selected) {
    return;
  }
  try {
    editor.remove(collection, selected, false);
  } catch (error) {
    // Deletion with dependencies is deliberately explicit.
    if (!confirm('This item has references. Remove dependent items too?')) {
      status(String(error), true);
      return;
    }
    try {
      editor.remove(collection, selected, true);
    } catch (error2) {
      status(String(error2), true);
    }
  }
});
$('undo').addEventListener('click', () => editor.undo());
$('redo').addEventListener('click', () => editor.redo());
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') {
    return;
  }
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
    return;
  }
  event.preventDefault();
  if (event.shiftKey) {
    editor.redo();
  } else {
    editor.undo();
  }
});
for (const button of $('collections').querySelectorAll('button')) {
  button.addEventListener('click', () => {
    collection = button.dataset.collection;
    selected = null;
    for (const other of $('collections').querySelectorAll('button')) {
      other.classList.toggle('selected', other === button);
    }
    renderTree();
  });
}
/** Edit mode captures preview input before a node's game interaction triggers.
 * HTML elements drag with direct DOM updates; one document commit on release.
 */
const previewRoot = $('preview'),
  stage = $('canvas-frame');
const findNode = event => {
  const target = event.target;
  return target instanceof Element ? target.closest('[data-visual-id]') : null;
};
previewRoot.addEventListener(
  'pointerdown',
  event => {
    if (testing) {
      return;
    }
    const target = findNode(event);
    if (!target) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    collection = 'nodes';
    selected = target.getAttribute('data-visual-id');
    for (const button of $('collections').querySelectorAll('button')) {
      button.classList.toggle('selected', button.dataset.collection === 'nodes');
    }
    renderTree();
    const node = editor.get('nodes', selected);
    if (node?.namespace !== 'html') {
      return;
    }
    drag = {
      id: selected,
      element: target,
      pointer: event.pointerId,
      rect: stage.getBoundingClientRect(),
      scheduled: false
    };
    stage.setPointerCapture?.(event.pointerId);
  },
  true
);
stage.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.pointer) {
    return;
  }
  const state = drag,
    rect = state.rect;
  const x = Math.min(100, Math.max(0, (100 * (event.clientX - rect.left)) / rect.width));
  const y = Math.min(100, Math.max(0, (100 * (event.clientY - rect.top)) / rect.height));
  state.x = x;
  state.y = y;
  if (state.scheduled) {
    return;
  }
  state.scheduled = true;
  requestAnimationFrame(() => {
    state.scheduled = false;
    if (drag !== state) {
      return;
    }
    state.element.style.left = state.x + '%';
    state.element.style.top = state.y + '%';
  });
});
stage.addEventListener('pointerup', event => {
  if (!drag || event.pointerId !== drag.pointer) {
    return;
  }
  const move = drag;
  drag = null;
  stage.releasePointerCapture?.(event.pointerId);
  if (move.x === undefined) {
    return;
  }
  const node = editor.get('nodes', move.id);
  if (!node) {
    return;
  }
  try {
    editor.update('nodes', move.id, {
      styles: {
        ...node.styles,
        position: 'absolute',
        left: move.x.toFixed(2) + '%',
        top: move.y.toFixed(2) + '%'
      }
    });
  } catch (error) {
    status(String(error), true);
    schedulePreview();
  }
});
stage.addEventListener('pointercancel', () => {
  drag = null;
  schedulePreview();
});
previewRoot.addEventListener(
  'click',
  event => {
    if (testing) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const target = findNode(event);
    if (!target) {
      return;
    }
    collection = 'nodes';
    selected = target.getAttribute('data-visual-id');
    renderTree();
  },
  true
);
$('preview-mode').addEventListener('click', () => {
  testing = !testing;
  $('preview-mode').textContent = testing ? 'Return to editing' : 'Test interactions';
  $('preview-mode').setAttribute('aria-pressed', String(testing));
  status(testing ? 'Preview interactions enabled' : 'Selection and drag editing enabled');
});
function validateComposition(spec) {
  const staging = document.createElement('div');
  const validator = new DOMComposition(presentation, staging, spec);
  validator.dispose();
}
$('progress').addEventListener('input', event => {
  const value = Number(event.target.value);
  $('progress-value').textContent = value + '%';
  engine.set('core.progress', value / 100);
});
$('validate').addEventListener('click', () => {
  try {
    validateComposition(editor.snapshot);
    status('Configuration valid');
  } catch (error) {
    status(String(error), true);
  }
});
$('reset-preview').addEventListener('click', () => schedulePreview());
const dialog = $('json-dialog'),
  jsonArea = $('document-json');
$('export').addEventListener('click', () => {
  try {
    validateComposition(editor.snapshot);
    jsonArea.value = editor.exportJSON();
    $('dialog-title').textContent = 'Export composition';
    $('dialog-help').textContent = 'Download the complete reusable configuration.';
    $('download').hidden = false;
    $('import-apply').hidden = true;
    dialog.showModal();
  } catch (error) {
    status(String(error), true);
  }
});
$('import').addEventListener('click', () => {
  jsonArea.value = '';
  $('dialog-title').textContent = 'Import composition';
  $('dialog-help').textContent = 'Paste a compatible composition JSON document.';
  $('download').hidden = true;
  $('import-apply').hidden = false;
  dialog.showModal();
});
$('import-apply').addEventListener('click', () => {
  try {
    const data = JSON.parse(jsonArea.value);
    validateComposition(data);
    editor.replace(data);
    dialog.close();
  } catch (error) {
    status(String(error), true);
  }
});
$('download').addEventListener('click', () => {
  const blob = new Blob([jsonArea.value], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'ajourney-composition.json';
  anchor.click();
  URL.revokeObjectURL(url);
});
$('close-dialog').addEventListener('click', () => dialog.close());
editor.subscribe(() => {
  renderTree();
  schedulePreview();
});
renderTree();
schedulePreview();
