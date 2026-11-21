import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine, C } from '../src/engine.js';
import { Presentation } from '../src/presentation.js';
import { VisualRuntime } from '../src/visual.js';
import type { VisualSheet } from '../src/visual.js';

function setup(reducedMotion = false) {
  const e = new Engine();
  e.add({
    id: 'core',
    fields: {
      progress: { type: 'number', value: 0 },
      locked: { type: 'boolean', value: true },
      unlocked: { type: 'boolean', value: false }
    }
  });
  const p = new Presentation(
    e,
    {
      id: 'core-sheet',
      tabs: [
        { id: 'core', title: 'Core', elements: ['origin', 'ability', 'progress', 'seal', 'unlock'] }
      ],
      elements: [
        { id: 'origin', type: 'node', text: 'Origin' },
        {
          id: 'ability',
          type: 'node',
          text: 'Ability',
          bind: { property: 'core', field: 'locked' }
        },
        { id: 'progress', type: 'number', bind: { property: 'core', field: 'progress' } },
        { id: 'seal', type: 'number', bind: { property: 'core', field: 'locked' } },
        { id: 'unlock', type: 'button', text: 'Break the seal' }
      ]
    },
    { id: 'dark', tokens: {} }
  );
  const sheet: VisualSheet = {
    version: 1,
    reducedMotion,
    effects: [
      {
        id: 'flow',
        type: 'connector',
        from: 'origin',
        to: 'ability',
        progress: { element: 'progress' },
        duration: 1000,
        flowSpeed: 2
      },
      {
        id: 'chains',
        type: 'chains',
        element: 'ability',
        lockedWhen: { element: 'seal' },
        duration: 1000
      },
      {
        id: 'circle',
        type: 'circle',
        element: 'origin',
        progress: { element: 'progress' },
        rings: 4,
        spinSpeed: 1,
        duration: 1000
      },
      {
        id: 'break',
        type: 'unlock',
        element: 'unlock',
        presses: 3,
        duration: 500,
        commands: [
          { kind: 'set', path: 'core.unlocked', value: C(true) },
          { kind: 'set', path: 'core.locked', value: C(false) }
        ]
      }
    ]
  };
  const v = new VisualRuntime(p, sheet);
  return { e, p, v, sheet };
}
test('visual state is reactive, interpolated, and never writes to engine per frame', () => {
  const { e, p, v } = setup();
  const revision = e.revision;
  assert.equal(v.view('flow', 0).progress, 0);
  assert.equal(v.animated(0).length, 0);
  e.set('core.progress', 1);
  assert.equal(v.view('flow', 0).target, 1);
  assert.equal(v.view('flow', 500).progress, 0.5);
  assert.equal(v.view('flow', 1000).progress, 1);
  assert.equal(v.view('circle', 1100).rings, 4);
  assert.ok(v.animated(1100).includes('circle'));
  assert.ok(v.animated(1100).includes('flow'));
  assert.equal(e.revision, revision + 1);
  p.dispose();
  v.dispose();
});
test('reduced motion skips transitions, ambient rotations and flow', () => {
  const { e, p, v } = setup(true);
  e.set('core.progress', 0.8);
  assert.equal(v.view('flow', 0).progress, 0.8);
  assert.deepEqual(v.animated(500), []);
  v.dispose();
  p.dispose();
});
test('unlock requires all presses, executes commands once and reset cannot replay', () => {
  const { e, p, v } = setup();
  assert.equal(v.press('break', 100), false);
  assert.equal(v.press('break', 200), false);
  assert.equal(e.read('core.unlocked'), false);
  assert.equal(v.press('break', 300), true);
  assert.equal(e.read('core.unlocked'), true);
  assert.equal(e.read('core.locked'), false);
  const revision = e.revision;
  assert.equal(v.press('break', 400), false);
  v.reset('break', 500);
  assert.equal(v.press('break', 600), false);
  assert.equal(v.press('break', 700), false);
  assert.equal(v.press('break', 800), true);
  assert.equal(e.revision, revision, 'commands already committed; cannot replay');
  v.dispose();
  p.dispose();
});
test('visual snapshot preserves partial presses and committed command lock', () => {
  const { e, p, v } = setup();
  v.press('break', 50);
  v.press('break', 100);
  const saved = JSON.parse(JSON.stringify(v.snapshot()));
  v.dispose();
  p.dispose();
  const again = setup();
  again.v.restore(saved, 0);
  assert.equal(again.v.view('break').target, 2 / 3);
  assert.equal(again.v.press('break', 100), true);
  assert.equal(again.e.read('core.unlocked'), true);
  const commitState = again.v.snapshot();
  again.v.reset('break', 200);
  again.v.restore(commitState, 300);
  assert.equal(again.v.press('break', 400), false);
  again.v.dispose();
  again.p.dispose();
});
test('invalid visual restore cannot partially mutate existing interactions', () => {
  const { p, v } = setup();
  const old = v.snapshot();
  assert.throws(
    () =>
      v.restore(
        {
          version: 1,
          interactions: { break: { touches: 999, completed: false, committed: false } }
        },
        0
      ),
    /Invalid saved unlock/
  );
  assert.deepEqual(v.snapshot(), old);
  v.dispose();
  p.dispose();
});
test('invalid effect references and durations are rejected', () => {
  const { p, v } = setup();
  assert.throws(
    () =>
      new VisualRuntime(p, {
        version: 1,
        effects: [
          { id: 'bad', type: 'circle', element: 'absent', progress: { element: 'progress' } }
        ]
      }),
    /unknown UI element/
  );
  assert.throws(
    () =>
      new VisualRuntime(p, {
        version: 1,
        effects: [{ id: 'bad', type: 'unlock', element: 'unlock', presses: 0 }]
      }),
    /Invalid press count/
  );
  assert.throws(
    () =>
      new VisualRuntime(p, {
        version: 1,
        effects: [
          {
            id: 'bad',
            type: 'chains',
            element: 'ability',
            lockedWhen: { element: 'seal' },
            duration: -1
          }
        ]
      }),
    /Animation duration/
  );
  v.dispose();
  p.dispose();
});
test('disposal detaches subscriptions', () => {
  const { e, p, v } = setup();
  v.dispose();
  assert.throws(() => v.sync(1), /disposed/);
  e.set('core.progress', 1);
  p.dispose();
});
