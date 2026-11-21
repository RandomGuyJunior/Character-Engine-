import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../src/engine.js';
import { Presentation } from '../src/presentation.js';
import { VisualRuntime } from '../src/visual.js';

test('hundreds of visual animations do not read character fields on animation frames', () => {
  const engine = new Engine();
  engine.add({ id: 'core', fields: { progress: { type: 'number', value: 0 } } });
  const presentation = new Presentation(
    engine,
    {
      id: 'stress',
      tabs: [{ id: 'core', title: 'Core', elements: ['node', 'progress'] }],
      elements: [
        { id: 'node', type: 'node', text: 'Source' },
        { id: 'progress', type: 'stat', bind: { property: 'core', field: 'progress' } }
      ]
    },
    { id: 'neutral', tokens: {} }
  );
  const effects = Array.from({ length: 500 }, (_, i) => ({
    id: 'circle_' + i,
    type: 'circle' as const,
    element: 'node',
    progress: { element: 'progress' },
    duration: 600,
    spinSpeed: 0,
    rings: 4
  }));
  const visual = new VisualRuntime(presentation, { version: 1, effects });
  const original = engine.read.bind(engine);
  let reads = 0;
  engine.read = ((key: string) => {
    reads++;
    return original(key);
  }) as Engine['read'];
  engine.set('core.progress', 1);
  const before = reads,
    revision = engine.revision;
  visual.sync(0);
  for (let t = 0; t <= 1500; t += 16) {
    for (const id of visual.animated(t)) {
      visual.view(id, t);
    }
  }
  assert.equal(engine.revision, revision);
  assert.equal(reads, before, 'drawing cannot trigger engine calculation or property reads');
  assert.deepEqual(visual.animated(1500), [], 'idle animation queue becomes empty');
  visual.dispose();
  presentation.dispose();
});
test('visual runtime preserves lookup and dirty-work granularity', () => {
  const engine = new Engine();
  engine.add({ id: 'a', fields: { progress: { type: 'number', value: 0 } } });
  engine.add({ id: 'b', fields: { progress: { type: 'number', value: 0 } } });
  const p = new Presentation(
    engine,
    {
      id: 'x',
      tabs: [{ id: 'main', title: 'Main', elements: ['a', 'b', 'node'] }],
      elements: [
        { id: 'a', type: 'stat', bind: { property: 'a', field: 'progress' } },
        { id: 'b', type: 'stat', bind: { property: 'b', field: 'progress' } },
        { id: 'node', type: 'node' }
      ]
    },
    { id: 'neutral', tokens: {} }
  );
  const effects = [
    {
      id: 'a1',
      type: 'circle' as const,
      element: 'node',
      progress: { element: 'a' },
      spinSpeed: 0
    },
    { id: 'b1', type: 'circle' as const, element: 'node', progress: { element: 'b' }, spinSpeed: 0 }
  ];
  const visual = new VisualRuntime(p, { version: 1, effects });
  visual.takeDirty();
  engine.set('a.progress', 1);
  visual.sync(0);
  assert.deepEqual(visual.takeDirty(), ['a1']);
  assert.deepEqual(visual.animated(800), []);
  visual.dispose();
  p.dispose();
});
