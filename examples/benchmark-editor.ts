import { performance } from 'node:perf_hooks';
import { CompositionEditor } from '../src/visual-editor.js';
import type { CompositionSpec } from '../src/visual-composition.js';

/** Authoring-only benchmark: editing cost and retained bounded history.
 * Does not exercise browser animation frames, which are native Web Animations.
 */
const nodeCount = 3000,
  edits = 4000;
const nodes: CompositionSpec['nodes'] = [{ id: 'art', namespace: 'svg', tag: 'svg' }];
for (let i = 0; i < nodeCount; i++) {
  nodes.push({
    id: 'shape-' + i,
    parent: 'art',
    namespace: 'svg',
    tag: 'path',
    attributes: { d: 'M 0 0 L 100 100' },
    styles: { opacity: '1' }
  });
}
const start = performance.now();
const editor = new CompositionEditor({ version: 1, nodes }, { maxHistory: 50 });
const loaded = performance.now();
for (let i = 0; i < edits; i++) {
  const target = 'shape-' + (i % nodeCount);
  editor.update('nodes', target, { text: 'Label ' + i });
}
const modified = performance.now();
for (let i = 0; i < 50; i++) {
  editor.undo();
}
for (let i = 0; i < 50; i++) {
  editor.redo();
}
const restored = performance.now();
const output = editor.snapshot;
if (editor.count('nodes') !== nodeCount + 1 || output.nodes.some(x => !x.id)) {
  throw Error('Editor benchmark invariant failed');
}
if (editor.historySize !== 50) {
  throw Error('Editor history unbounded');
}
console.log(
  JSON.stringify(
    {
      nodeCount,
      edits,
      maxHistory: 50,
      loadMs: +(loaded - start).toFixed(2),
      updateMs: +(modified - loaded).toFixed(2),
      undoRedoMs: +(restored - modified).toFixed(2),
      averageUpdateUs: +(((modified - loaded) / edits) * 1000).toFixed(2),
      snapshotBytes: new TextEncoder().encode(editor.exportJSON(0)).length
    },
    null,
    2
  )
);
