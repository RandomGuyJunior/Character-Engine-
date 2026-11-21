import { Engine, C } from '../dist/src/engine.js';
import { Presentation } from '../dist/src/presentation.js';
import { DOMComposition } from '../dist/src/visual-dom.js';

const $ = id => document.getElementById(id);
const engine = new Engine();
engine.add({
  id: 'core',
  fields: {
    progress: { type: 'number', value: 0 },
    awakened: { type: 'boolean', value: false }
  }
});
const presentation = new Presentation(
  engine,
  {
    id: 'core',
    tabs: [{ id: 'core', title: 'Core', elements: ['progress', 'awakened'] }],
    elements: [
      { id: 'progress', type: 'stat', bind: { property: 'core', field: 'progress' } },
      { id: 'awakened', type: 'stat', bind: { property: 'core', field: 'awakened' } }
    ]
  },
  { id: 'dark', tokens: {} }
);

/** This is data. Replacing the SVG paths, nodes, styles or keyframes requires
 * no changes in the engine, presentation layer, or DOM renderer.
 */
const composition = {
  version: 1,
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  nodes: [
    {
      id: 'canvas',
      namespace: 'svg',
      tag: 'svg',
      classes: ['composition-svg'],
      attributes: { viewBox: '0 0 900 540', preserveAspectRatio: 'xMidYMid meet' }
    },
    {
      id: 'engraved-a',
      parent: 'canvas',
      namespace: 'svg',
      tag: 'path',
      classes: ['engraving'],
      attributes: { d: 'M 100 270 Q 310 60 450 270 T 800 270' }
    },
    {
      id: 'energized-a',
      parent: 'canvas',
      namespace: 'svg',
      tag: 'path',
      classes: ['energy'],
      attributes: {
        d: 'M 100 270 Q 310 60 450 270 T 800 270',
        pathLength: '1',
        'stroke-dasharray': '1'
      },
      styles: { 'stroke-dashoffset': '1' }
    },
    {
      id: 'engraved-b',
      parent: 'canvas',
      namespace: 'svg',
      tag: 'path',
      classes: ['engraving'],
      attributes: { d: 'M 100 270 Q 310 500 450 270 T 800 270' }
    },
    {
      id: 'energized-b',
      parent: 'canvas',
      namespace: 'svg',
      tag: 'path',
      classes: ['energy'],
      attributes: {
        d: 'M 100 270 Q 310 500 450 270 T 800 270',
        pathLength: '1',
        'stroke-dasharray': '1'
      },
      styles: { 'stroke-dashoffset': '1' }
    },
    {
      id: 'ring-outer',
      parent: 'canvas',
      namespace: 'svg',
      tag: 'circle',
      classes: ['ring'],
      attributes: { cx: '450', cy: '270', r: '155', 'stroke-dasharray': '6 14' }
    },
    {
      id: 'ring-inner',
      parent: 'canvas',
      namespace: 'svg',
      tag: 'circle',
      classes: ['ring'],
      attributes: { cx: '450', cy: '270', r: '125', 'stroke-dasharray': '60 12 6 12' }
    },
    {
      id: 'rune-text',
      parent: 'canvas',
      namespace: 'svg',
      tag: 'text',
      classes: ['runes'],
      attributes: { x: '450', y: '85', 'text-anchor': 'middle' },
      text: '✧   ✦   ✧'
    },
    { id: 'seal', namespace: 'html', tag: 'button', classes: ['seal'], text: '◈' },
    {
      id: 'seal-label',
      namespace: 'html',
      tag: 'div',
      classes: ['seal-label'],
      text: 'Press the seal four times'
    }
  ],
  mappings: [
    {
      id: 'route-a',
      source: { element: 'progress' },
      target: { node: 'energized-a', kind: 'style', name: 'stroke-dashoffset' },
      map: { type: 'number', from: 1, to: 0, min: 0, max: 1 }
    },
    {
      id: 'route-b',
      source: { element: 'progress' },
      target: { node: 'energized-b', kind: 'style', name: 'stroke-dashoffset' },
      map: { type: 'number', from: 1, to: 0, min: 0, max: 1 }
    },
    {
      id: 'awakened-style',
      source: { element: 'awakened' },
      target: { node: 'seal', kind: 'attribute', name: 'data-awakened' },
      map: { type: 'boolean' }
    }
  ],
  tracks: [
    {
      id: 'spin-outer',
      node: 'ring-outer',
      duration: 9500,
      iterations: 'infinite',
      keyframes: [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }]
    },
    {
      id: 'spin-inner',
      node: 'ring-inner',
      duration: 13300,
      iterations: 'infinite',
      keyframes: [{ transform: 'rotate(360deg)' }, { transform: 'rotate(0deg)' }]
    },
    {
      id: 'pulse',
      node: 'seal',
      duration: 600,
      keyframes: [
        { opacity: 1, filter: 'brightness(1)' },
        { opacity: 1, filter: 'brightness(2)' },
        { opacity: 1, filter: 'brightness(1)' }
      ]
    }
  ],
  timelines: [
    {
      id: 'awakening',
      steps: [
        { track: 'spin-outer', at: 0 },
        { track: 'spin-inner', at: 220 },
        { track: 'pulse', at: 600 }
      ]
    }
  ],
  triggers: [
    {
      id: 'break',
      node: 'seal',
      event: 'click',
      actions: [
        { kind: 'play', track: 'pulse' },
        {
          kind: 'counter',
          id: 'seal-counter',
          threshold: 4,
          onComplete: [
            {
              kind: 'commands',
              commands: [{ kind: 'set', path: 'core.awakened', value: C(true) }]
            },
            { kind: 'timeline', timeline: 'awakening' }
          ]
        }
      ]
    }
  ]
};
const renderer = new DOMComposition(presentation, $('composition-root'), composition);
function renderProgress() {
  $('progress-value').textContent = Math.round(Number(engine.read('core.progress')) * 100) + '%';
}
$('progress').addEventListener('input', event => {
  engine.set('core.progress', Number(event.target.value) / 100);
  renderProgress();
});
$('start').addEventListener('click', () => {
  renderer.play(renderer.runtime.tracks.get('spin-outer'), 0);
  renderer.play(renderer.runtime.tracks.get('spin-inner'), 0);
});
$('stop').addEventListener('click', () => {
  renderer.control('spin-outer', 'pause');
  renderer.control('spin-inner', 'pause');
});
engine.subscribeChanges(() => {
  if (engine.read('core.awakened')) {
    renderer.elements.get('seal-label').textContent = 'Core awakened';
  }
});
renderProgress();
