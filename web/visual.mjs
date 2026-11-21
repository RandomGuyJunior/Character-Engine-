import { Engine, C } from '../dist/src/engine.js';
import { Presentation } from '../dist/src/presentation.js';
import { VisualRuntime } from '../dist/src/visual.js';

const $ = id => document.getElementById(id);
const ns = 'http://www.w3.org/2000/svg';
const stage = $('stage'),
  svg = $('ornament');
const svgEl = (name, attributes = {}, parent) => {
  const node = document.createElementNS(ns, name);
  for (const [k, v] of Object.entries(attributes)) {
    node.setAttribute(k, String(v));
  }
  if (parent) {
    parent.append(node);
  }
  return node;
};

const engine = new Engine();
engine.add({
  id: 'core',
  fields: {
    progression: { type: 'number', value: 0 },
    bound: { type: 'boolean', value: true },
    awakened: { type: 'boolean', value: false }
  }
});
const layout = {
  id: 'arcane-core',
  tabs: [
    {
      id: 'core',
      title: 'Core',
      elements: ['origin', 'first', 'second', 'bound', 'progress', 'locked']
    },
    { id: 'details', title: 'Details', elements: ['origin', 'progress', 'locked'] }
  ],
  elements: [
    { id: 'origin', type: 'node', text: 'Arcane Origin' },
    { id: 'first', type: 'node', text: 'First Verse' },
    { id: 'second', type: 'node', text: 'Second Verse' },
    { id: 'bound', type: 'node', bind: { property: 'core', field: 'awakened' } },
    { id: 'progress', type: 'value', bind: { property: 'core', field: 'progression' } },
    { id: 'locked', type: 'value', bind: { property: 'core', field: 'bound' } }
  ]
};
const presentation = new Presentation(engine, layout, { id: 'night', tokens: {} });
let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let visual;
let raf = 0;
let currentTime = 0;
let drawing = {};
function createRuntime() {
  visual?.dispose();
  visual = new VisualRuntime(presentation, {
    version: 1,
    reducedMotion,
    effects: [
      {
        id: 'path-one',
        type: 'connector',
        from: 'origin',
        to: 'first',
        progress: { element: 'progress' },
        range: [0, 0.5],
        duration: 900,
        color: '#ffb765',
        flowSpeed: 0.5
      },
      {
        id: 'path-two',
        type: 'connector',
        from: 'first',
        to: 'second',
        progress: { element: 'progress' },
        range: [0.3, 0.85],
        duration: 850,
        color: '#ffb765',
        flowSpeed: 0.65
      },
      {
        id: 'path-three',
        type: 'connector',
        from: 'origin',
        to: 'bound',
        progress: { element: 'progress' },
        range: [0.6, 1],
        duration: 900,
        color: '#ffb765',
        flowSpeed: 0.65
      },
      {
        id: 'core-circle',
        type: 'circle',
        element: 'origin',
        progress: { element: 'progress' },
        duration: 950,
        rings: 4,
        spinSpeed: 0.045
      },
      {
        id: 'binding-chains',
        type: 'chains',
        element: 'bound',
        lockedWhen: { element: 'locked' },
        duration: 1200
      },
      {
        id: 'break-seal',
        type: 'unlock',
        element: 'bound',
        presses: 5,
        duration: 380,
        commands: [
          { kind: 'set', path: 'core.bound', value: C(false) },
          { kind: 'set', path: 'core.awakened', value: C(true) }
        ]
      }
    ]
  });
}
createRuntime();

const nodes = {
  origin: $('node-origin'),
  first: $('node-one'),
  second: $('node-two'),
  bound: $('seal-button')
};
const panel = $('trails'),
  circleLayer = $('circles'),
  chainLayer = $('chains');
const elementCenter = id => {
  const node = nodes[id],
    r = node.getBoundingClientRect(),
    s = stage.getBoundingClientRect();
  return { x: r.left - s.left + r.width / 2, y: r.top - s.top + r.height / 2 };
};
function geometry() {
  const rect = stage.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
  panel.replaceChildren();
  circleLayer.replaceChildren();
  chainLayer.replaceChildren();
  drawing = {};
  for (const [id, a, b] of [
    ['path-one', 'origin', 'first'],
    ['path-two', 'first', 'second'],
    ['path-three', 'origin', 'bound']
  ]) {
    const u = elementCenter(a),
      v = elementCenter(b),
      dx = v.x - u.x,
      dy = v.y - u.y;
    const side = id === 'path-three' ? -1 : 1;
    const cx = (u.x + v.x) / 2 + dy * 0.12 * side,
      cy = (u.y + v.y) / 2 - dx * 0.12 * side;
    const d = `M ${u.x} ${u.y} Q ${cx} ${cy} ${v.x} ${v.y}`;
    const engraved = svgEl('path', { d, class: 'trail-engraved' }, panel);
    const halo = svgEl(
      'path',
      { d, class: 'trail-glow', pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1 },
      panel
    );
    const filled = svgEl(
      'path',
      { d, class: 'trail-fill', pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1 },
      panel
    );
    const spark = svgEl('circle', { r: 3.5, class: 'spark', opacity: 0 }, panel);
    const length = filled.getTotalLength(),
      samples = [];
    for (let i = 0; i <= 64; i++) {
      const p = filled.getPointAtLength((length * i) / 64);
      samples.push({ x: p.x, y: p.y });
    }
    drawing[id] = { engraved, halo, filled, spark, samples };
  }
  const origin = elementCenter('origin'),
    ring = svgEl('g', {}, circleLayer);
  for (let i = 0; i < 4; i++) {
    const radius = 86 + i * 18;
    svgEl('circle', { cx: origin.x, cy: origin.y, r: radius, class: 'magic-engraved' }, ring);
    const arc = svgEl(
      'circle',
      {
        cx: origin.x,
        cy: origin.y,
        r: radius,
        class: i % 2 ? 'magic-glow' : 'magic-stroke',
        'stroke-dasharray': '1',
        'stroke-dashoffset': '1',
        pathLength: 1
      },
      ring
    );
    (drawing['core-circle'] ??= { ring, center: origin, arcs: [] }).arcs.push(arc);
  }
  const bound = elementCenter('bound'),
    chains = svgEl('g', {}, chainLayer);
  for (let i = -1; i <= 1; i++) {
    const off = i * 17;
    svgEl(
      'path',
      {
        d: `M ${bound.x - 67} ${bound.y + off - 45} L ${bound.x + 67} ${bound.y + off + 45}`,
        class: 'chain-mark'
      },
      chains
    );
    svgEl(
      'path',
      {
        d: `M ${bound.x - 67} ${bound.y + off + 45} L ${bound.x + 67} ${bound.y + off - 45}`,
        class: 'chain-mark'
      },
      chains
    );
  }
  drawing['binding-chains'] = { chains };
  renderAll();
}
function apply(id, time) {
  if (!drawing[id]) {
    return;
  }
  const v = visual.view(id, time),
    g = drawing[id];
  if (id.startsWith('path-')) {
    const offset = 1 - v.progress;
    g.halo.style.strokeDashoffset = String(offset);
    g.filled.style.strokeDashoffset = String(offset);
    g.halo.style.opacity = String(v.visible ? 0.42 + Math.sin(v.phase * 2 * Math.PI) * 0.07 : 0);
    if (v.visible && v.progress > 0.001) {
      const position = v.progress * 64,
        index = Math.min(63, Math.floor(position)),
        fraction = position - index;
      const a = g.samples[index],
        b = g.samples[index + 1];
      const p = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
      g.spark.setAttribute('cx', String(p.x));
      g.spark.setAttribute('cy', String(p.y));
      g.spark.setAttribute('opacity', '1');
    } else {
      g.spark.setAttribute('opacity', '0');
    }
  }
  if (id === 'core-circle') {
    const visible = v.visible && v.progress > 0;
    for (let i = 0; i < g.arcs.length; i++) {
      g.arcs[i].style.strokeDashoffset = String(1 - Math.min(1, Math.max(0, v.progress * 4 - i)));
    }
    g.ring.style.opacity = visible ? '1' : '0';
    g.ring.setAttribute('transform', `rotate(${v.phase * 360} ${g.center.x} ${g.center.y})`);
  }
  if (id === 'binding-chains') {
    g.chains.style.opacity = v.visible ? String(v.progress) : '0';
  }
  if (id === 'break-seal') {
    const el = $('seal-button');
    el.classList.toggle('finished', v.completed);
    $('seal-icon').textContent = v.completed ? '✦' : '⛓';
    $('seal-label').textContent = v.completed
      ? 'The seal has awakened'
      : `Fracture the seal · ${Math.round(v.target * 5)} / 5`;
    el.setAttribute(
      'aria-label',
      v.completed ? 'Core awakened' : `Break seal: ${Math.round(v.target * 5)} of 5 presses`
    );
  }
}
function renderAll() {
  for (const id of [
    'path-one',
    'path-two',
    'path-three',
    'core-circle',
    'binding-chains',
    'break-seal'
  ]) {
    apply(id, currentTime);
  }
  updateStatus();
}
function updateStatus() {
  $('progress-value').textContent = `${Math.round(Number(engine.read('core.progression')) * 100)}%`;
  $('debug-state').textContent =
    `Core progress: ${engine.read('core.progression')}\nBound: ${engine.read('core.bound')}\nAwakened: ${engine.read('core.awakened')}\nCharacter revision: ${engine.revision}`;
}
function schedule() {
  if (raf || document.hidden) {
    return;
  }
  raf = requestAnimationFrame(frame);
}
function frame(time) {
  raf = 0;
  currentTime = Math.max(currentTime, time);
  visual.sync(currentTime);
  for (const id of visual.takeDirty()) {
    apply(id, currentTime);
  }
  const animating = visual.animated(currentTime);
  for (const id of animating) {
    apply(id, currentTime);
  }
  if (animating.length) {
    schedule();
  }
}
engine.subscribeChanges(() => {
  updateStatus();
  schedule();
});
$('progress').addEventListener('input', event => {
  const value = Number(event.target.value) / 100;
  engine.set('core.progression', value);
});
$('seal-button').addEventListener('click', () => {
  visual.press('break-seal', currentTime);
  apply('break-seal', currentTime);
  schedule();
});
$('reset').addEventListener('click', () => {
  visual.reset('break-seal', currentTime);
  apply('break-seal', currentTime);
  schedule();
});
$('reduced').addEventListener('click', () => {
  reducedMotion = !reducedMotion;
  const state = visual.snapshot();
  const previousTime = currentTime;
  createRuntime();
  visual.restore(state, previousTime);
  $('reduced').setAttribute('aria-pressed', String(reducedMotion));
  $('reduced').textContent = reducedMotion ? 'Enable motion' : 'Reduce motion';
  renderAll();
  schedule();
});
for (const [name, id] of [
  ['core', 'tab-core'],
  ['details', 'tab-details']
]) {
  $(id).addEventListener('click', () => {
    for (const tab of ['core', 'details']) {
      $('tab-' + tab).classList.toggle('active', tab === name);
    }
    $('details').classList.toggle('hidden', name !== 'details');
    $('heading').textContent = name === 'core' ? 'The Ember Path' : 'Visual and character state';
  });
}
if ('ResizeObserver' in window) {
  new ResizeObserver(() => geometry()).observe(stage);
} else {
  window.addEventListener('resize', geometry, { passive: true });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && raf) {
    cancelAnimationFrame(raf);
    raf = 0;
  } else {
    schedule();
  }
});
$('reduced').setAttribute('aria-pressed', String(reducedMotion));
$('reduced').textContent = reducedMotion ? 'Enable motion' : 'Reduce motion';
requestAnimationFrame(time => {
  currentTime = time;
  geometry();
  visual.takeDirty();
  schedule();
});
