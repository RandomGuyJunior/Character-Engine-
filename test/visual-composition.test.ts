import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Presentation } from '../src/presentation.js';
import { CompositionRuntime } from '../src/visual-composition.js';
import type {
  CompositionHost,
  CompositionSpec,
  VisualTrack,
  RenderPatch
} from '../src/visual-composition.js';

function setup() {
  const engine = new Engine();
  engine.add({
    id: 'core',
    fields: { progress: { type: 'number', value: 0 }, unlocked: { type: 'boolean', value: false } }
  });
  const presentation = new Presentation(
    engine,
    {
      id: 'ui',
      tabs: [{ id: 'main', title: 'Main', elements: ['progress', 'unlock'] }],
      elements: [
        { id: 'progress', type: 'stat', bind: { property: 'core', field: 'progress' } },
        { id: 'unlock', type: 'stat', bind: { property: 'core', field: 'unlocked' } }
      ]
    },
    { id: 'test', tokens: {} }
  );
  const patches: RenderPatch[] = [],
    played: { track: VisualTrack; delay: number }[] = [],
    controls: string[] = [];
  const host: CompositionHost = {
    patch: p => patches.push(p),
    play: (track, delay) => played.push({ track, delay }),
    control: (track, mode) => controls.push(track + ':' + mode)
  };
  const spec: CompositionSpec = {
    version: 1,
    nodes: [
      { id: 'panel', namespace: 'html', tag: 'section' },
      { id: 'button', parent: 'panel', namespace: 'html', tag: 'button', text: 'Unlock' },
      { id: 'art', parent: 'panel', namespace: 'svg', tag: 'svg' },
      {
        id: 'rune',
        parent: 'art',
        namespace: 'svg',
        tag: 'path',
        attributes: { d: 'M 0 0 L 100 100' }
      }
    ],
    mappings: [
      {
        id: 'progress-style',
        source: { element: 'progress' },
        target: { node: 'rune', kind: 'style', name: 'stroke-dashoffset' },
        map: { type: 'number', from: 1, to: 0, min: 0, max: 1 }
      },
      {
        id: 'progress-text',
        source: { element: 'progress' },
        target: { node: 'button', kind: 'text' },
        map: { type: 'number', unit: ' progress' }
      }
    ],
    tracks: [
      {
        id: 'spin',
        node: 'rune',
        duration: 1200,
        keyframes: [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }]
      },
      { id: 'glow', node: 'button', duration: 500, keyframes: [{ opacity: 0 }, { opacity: 1 }] }
    ],
    timelines: [
      {
        id: 'reveal',
        steps: [
          { track: 'spin', at: 0 },
          { track: 'glow', at: 250 }
        ]
      }
    ],
    triggers: [
      {
        id: 'tap',
        node: 'button',
        event: 'click',
        actions: [
          {
            kind: 'counter',
            id: 'reveal-counter',
            threshold: 3,
            onComplete: [
              { kind: 'timeline', timeline: 'reveal' },
              {
                kind: 'commands',
                commands: [{ kind: 'set', path: 'core.unlocked', value: C(true) }]
              }
            ]
          }
        ]
      },
      {
        id: 'pause',
        node: 'art',
        event: 'keydown',
        key: 'Escape',
        actions: [{ kind: 'pause', track: 'spin' }]
      }
    ]
  };
  return { engine, presentation, host, spec, patches, played, controls };
}
test('generic mapping watches only relevant Presentation elements', () => {
  const t = setup();
  const runtime = new CompositionRuntime(t.presentation, t.spec, t.host);
  assert.equal(t.patches.length, 2);
  assert.equal(t.patches[0].value, '1');
  t.patches.length = 0;
  const old = t.engine.revision;
  t.engine.set('core.progress', 0.3);
  assert.equal(t.engine.revision, old + 1);
  assert.equal(t.patches.length, 2);
  assert.equal(t.patches[0].value, '0.7');
  t.patches.length = 0;
  t.engine.set('core.unlocked', true);
  assert.equal(t.patches.length, 0);
  runtime.dispose();
  t.presentation.dispose();
});
test('configuration uses timelines, native track instructions and atomic multi-press command', () => {
  const t = setup();
  const runtime = new CompositionRuntime(t.presentation, t.spec, t.host);
  assert.equal(runtime.dispatch('button', 'click'), true);
  assert.equal(runtime.dispatch('button', 'click'), true);
  assert.equal(t.engine.read('core.unlocked'), false);
  assert.equal(t.played.length, 0);
  assert.equal(runtime.dispatch('button', 'click'), true);
  assert.equal(t.engine.read('core.unlocked'), true);
  assert.deepEqual(
    t.played.map(x => x.delay),
    [0, 250]
  );
  assert.equal(runtime.dispatch('button', 'click'), true);
  assert.equal(t.played.length, 2, 'commands and animations must not replay');
  runtime.dispatch('art', 'keydown', 'Escape');
  assert.deepEqual(t.controls, ['spin:pause']);
  runtime.dispose();
  t.presentation.dispose();
});
test('invalid engine command rolls back interaction count; failed dispatch has no animation', () => {
  const t = setup();
  t.spec.triggers![0].actions = [
    {
      kind: 'counter',
      id: 'reveal-counter',
      threshold: 1,
      onComplete: [
        { kind: 'play', track: 'spin' },
        {
          kind: 'commands',
          commands: [
            { kind: 'set', path: 'core.unlocked', value: C(true) },
            { kind: 'set', path: 'missing.value', value: C(1) }
          ]
        }
      ]
    }
  ];
  const runtime = new CompositionRuntime(t.presentation, t.spec, t.host);
  assert.throws(() => runtime.dispatch('button', 'click'), /Missing property/);
  assert.equal(t.engine.read('core.unlocked'), false);
  assert.equal(t.played.length, 0);
  assert.equal(runtime.snapshot().counters['reveal-counter'].count, 0);
  runtime.dispose();
  t.presentation.dispose();
});
test('snapshot validation and committed marker prevent replay after restoring an earlier view', () => {
  const t = setup();
  const runtime = new CompositionRuntime(t.presentation, t.spec, t.host);
  runtime.dispatch('button', 'click');
  const prior = runtime.snapshot();
  runtime.dispatch('button', 'click');
  runtime.dispatch('button', 'click');
  const rev = t.engine.revision;
  runtime.restore(prior);
  assert.equal(runtime.snapshot().counters['reveal-counter'].committed, true);
  for (let i = 0; i < 3; i++) {
    runtime.dispatch('button', 'click');
  }
  assert.equal(t.engine.revision, rev);
  assert.throws(
    () => runtime.restore({ version: 1, specSignature: 'bad', counters: {} }),
    /Incompatible/
  );
  runtime.dispose();
  t.presentation.dispose();
});
test('rejects unknown references, hierarchy loops, and executable attributes', () => {
  const t = setup();
  const create = (change: (s: CompositionSpec) => void) => {
    const spec = structuredClone(t.spec);
    change(spec);
    return new CompositionRuntime(t.presentation, spec, t.host);
  };
  assert.throws(() => create(s => (s.nodes[1].parent = 'button')), /hierarchy cycle/);
  assert.throws(() => create(s => (s.tracks![0].node = 'missing')), /Invalid track/);
  assert.throws(
    () => create(s => (s.nodes[0].attributes = { onclick: 'alert(1)' })),
    /Unsafe visual attribute/
  );
  assert.throws(
    () => create(s => (s.mappings![0].source.element = 'unknown')),
    /Unknown Presentation element/
  );
  t.presentation.dispose();
});
test('500 configuration mappings create no engine reads on visual interaction or idle updates', () => {
  const t = setup();
  t.spec.mappings = Array.from({ length: 500 }, (_, n) => ({
    id: 'm' + n,
    source: { element: 'progress' },
    target: { node: 'rune', kind: 'attribute' as const, name: 'data-value' }
  }));
  const runtime = new CompositionRuntime(t.presentation, t.spec, t.host);
  const original = t.engine.read.bind(t.engine);
  let reads = 0;
  t.engine.read = ((key: string) => {
    reads++;
    return original(key);
  }) as Engine['read'];
  t.engine.set('core.progress', 0.5);
  const count = reads;
  for (let i = 0; i < 500; i++) {
    runtime.snapshot();
  }
  assert.equal(reads, count, 'snapshot/render state cannot recalculate rules');
  runtime.dispose();
  t.presentation.dispose();
});
