import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { CompositionEditor } from '../src/visual-editor.js';
import type {
  CompositionSpec,
  VisualNode,
  VisualTrack,
  VisualMapping,
  VisualTrigger
} from '../src/visual-composition.js';
const initial = (): CompositionSpec => ({
  version: 1,
  nodes: [
    { id: 'svg', namespace: 'svg', tag: 'svg' },
    {
      id: 'path',
      namespace: 'svg',
      tag: 'path',
      parent: 'svg',
      attributes: { d: 'M 0 0 L 100 100' }
    }
  ],
  mappings: [
    {
      id: 'fill',
      source: { element: 'progress' },
      target: { node: 'path', kind: 'style', name: 'stroke-dashoffset' }
    }
  ],
  tracks: [
    {
      id: 'spin',
      node: 'path',
      duration: 1000,
      keyframes: [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }]
    }
  ],
  timelines: [{ id: 'reveal', steps: [{ track: 'spin', at: 120 }] }],
  triggers: [
    {
      id: 'open',
      node: 'path',
      event: 'click',
      actions: [
        {
          kind: 'counter',
          id: 'counter',
          threshold: 3,
          onComplete: [
            { kind: 'timeline', timeline: 'reveal' },
            { kind: 'play', track: 'spin' }
          ]
        }
      ]
    }
  ]
});
test('immutable snapshots and reference-safe rename of nested visual action', () => {
  const e = new CompositionEditor(initial());
  const first = e.snapshot;
  first.nodes[0].id = 'mutated';
  assert.equal(e.snapshot.nodes[0].id, 'svg');
  e.rename('nodes', 'path', 'new-path');
  assert.equal(e.get<VisualTrack>('tracks', 'spin')?.node, 'new-path');
  assert.equal(e.get<VisualMapping>('mappings', 'fill')?.target.node, 'new-path');
  assert.equal(e.get<VisualTrigger>('triggers', 'open')?.node, 'new-path');
  e.rename('tracks', 'spin', 'new-spin');
  assert.equal(e.snapshot.timelines?.[0].steps[0].track, 'new-spin');
  assert.equal((e.snapshot.triggers?.[0].actions[0] as any).onComplete[1].track, 'new-spin');
  e.rename('timelines', 'reveal', 'other');
  assert.equal((e.snapshot.triggers?.[0].actions[0] as any).onComplete[0].timeline, 'other');
  assert.ok(e.undo());
  assert.equal(e.snapshot.timelines?.[0].id, 'reveal');
  assert.ok(e.redo());
  assert.equal(e.snapshot.timelines?.[0].id, 'other');
});
test('reject deletion of referenced items and allow opt-in cascade cleanup', () => {
  const e = new CompositionEditor(initial());
  const before = e.exportJSON();
  assert.throws(() => e.remove('nodes', 'svg'), /children/);
  assert.throws(() => e.remove('nodes', 'path'), /Missing mapping target/);
  assert.equal(e.exportJSON(), before);
  e.remove('nodes', 'svg', true);
  assert.deepEqual(e.snapshot.nodes, []);
  assert.deepEqual(e.snapshot.mappings, []);
  assert.deepEqual(e.snapshot.tracks, []);
  assert.deepEqual(e.snapshot.timelines?.[0].steps, []);
  assert.deepEqual(e.snapshot.triggers, []);
  e.undo();
  assert.equal(e.snapshot.nodes.length, 2);
});
test('node reparent validation, order, duplicate IDs and no partial changes', () => {
  const e = new CompositionEditor(initial());
  const before = e.exportJSON();
  assert.throws(() => e.move('svg', 'path'), /cycle/);
  assert.equal(e.exportJSON(), before);
  assert.throws(() => e.rename('nodes', 'path', 'svg'), /Duplicate/);
  assert.throws(() => e.insert('nodes', { id: 'svg', namespace: 'html', tag: 'div' }), /Duplicate/);
  e.insert('nodes', { id: 'badge', namespace: 'html', tag: 'span' }, 0);
  assert.equal(e.snapshot.nodes[0].id, 'badge');
  e.move('badge', undefined, 2);
  assert.equal(e.snapshot.nodes[2].id, 'badge');
});
test('bounded history, notifications, idempotent edits, retained redo semantics', () => {
  const e = new CompositionEditor(initial(), { maxHistory: 3 });
  let changes = 0;
  const off = e.subscribe(() => changes++);
  assert.equal(e.update('nodes', 'svg', { text: 'Root' }), true);
  assert.equal(e.update('nodes', 'svg', { text: 'Root' }), false);
  for (let i = 0; i < 5; i++) {
    e.update('nodes', 'svg', { text: String(i) });
  }
  assert.equal(e.historySize, 3);
  assert.equal(changes, 6);
  assert.ok(e.undo());
  assert.ok(e.undo());
  assert.ok(e.undo());
  assert.equal(e.undo(), false);
  assert.ok(e.redo());
  e.update('nodes', 'svg', { text: 'new' });
  assert.equal(e.redo(), false);
  off();
});
test('5000 consecutive edits use bounded structural history and never mutate character engine', () => {
  const e = new CompositionEditor(initial(), { maxHistory: 10 });
  const original = e.snapshot;
  for (let i = 0; i < 5000; i++) {
    e.update('nodes', 'path', { text: String(i) });
  }
  assert.equal(e.historySize, 10);
  assert.equal(original.nodes[1].text, undefined);
  assert.equal(e.snapshot.nodes[1].text, '4999');
  assert.equal(e.revision, 5000);
});
test('imports validate references, and returned item changes cannot mutate history', () => {
  const e = new CompositionEditor(initial());
  const copy = e.get<VisualNode>('nodes', 'path')!;
  copy.attributes!.d = 'changed';
  assert.equal(e.get<VisualNode>('nodes', 'path')!.attributes!.d, 'M 0 0 L 100 100');
  const broken = initial();
  broken.tracks![0].node = 'absent';
  assert.throws(() => e.replace(broken), /Missing animation target/);
  assert.equal(e.revision, 0);
  e.replace({ version: 1, nodes: [{ id: 'ok', namespace: 'html', tag: 'div' }] });
  assert.equal(e.snapshot.nodes.length, 1);
  e.undo();
  assert.equal(e.snapshot.nodes.length, 2);
});
