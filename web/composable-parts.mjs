/**
 * Composable character-sheet presentation model.
 * All parts are display-only. These definitions do not become Engine formulas.
 *
 * Text boxes have four authoring choices:
 * - display: always visible in tab
 * - expanded: shown on inline expansion only
 * - focus: shown in a focused dialog only
 * - hidden: an explicitly conditional box placed in one of those three slots.
 *
 * Other parts (bar, icon, button) may also have optional conditions.
 */
import { validateExpr } from '../dist/src/validate.js';

/** The UI drop expression language can access presentation metadata only. */
export function validDropReference(reference) {
  return (
    typeof reference === 'string' &&
    ([
      'drag.id',
      'drag.type',
      'container.id',
      'container.type',
      'container.childCount',
      'container.nextCount'
    ].includes(reference) ||
      /^(drag|container)\.props\.[A-Za-z_][A-Za-z_0-9]*$/.test(reference))
  );
}
export function validateDropExpression(value) {
  validateExpr(value);
  const stack = [value];
  while (stack.length) {
    const node = stack.pop();
    if ('ref' in node) {
      if (!validDropReference(node.ref)) {
        throw Error('Unsupported UI drop reference: ' + node.ref);
      }
    } else if ('op' in node) {
      stack.push(...node.args);
    } else if (!('const' in node)) {
      throw Error('UI drop rules may only use references, constants and operators');
    }
  }
}

export const COMPONENT_DESCRIPTIONS = Object.freeze({
  'text-display':
    'A text or rich-content box displayed directly on the card, with optional linked values.',
  'text-expanded': 'A rich-content box revealed only when this card is expanded.',
  'text-focus': 'A rich-content box displayed in the enlarged foreground popup.',
  'text-hidden': 'A text box that appears only when a linked property meets its condition.',
  icon: 'Display a symbol or icon independently of the card title.',
  bar: 'Display current and maximum numeric values as a configurable progress bar.',
  button: 'Add a button that activates an action or opens the card details.',
  drag: 'Enable dragging this card during play as a linked inventory item. Edit Mode already allows moving every card.',
  container: 'Accept playable items dropped into this linked container property, with optional admission rules.',
  tooltip: 'Show extra information on hover or keyboard focus.',
  expand: 'Allow the card to reveal additional content inline when clicked.',
  focus: 'Open a larger foreground dialog when the card is clicked, even without focus-only text.'
});
export const BAR_LABEL_PLACEMENTS = Object.freeze({
  inside: 'Centered inside bar',
  left: 'Outside, to the left',
  right: 'Outside, to the right',
  below: 'Below bar'
});
export const BAR_CAPTION_PLACEMENTS = Object.freeze({
  above: 'Above the progress bar',
  below: 'Below the progress bar',
  left: 'To the left of the progress bar',
  right: 'To the right of the progress bar',
  inside: 'Inside the progress bar'
});
export const PART_KINDS = Object.freeze({
  text: 'Text box',
  bar: 'Progress bar',
  icon: 'Icon',
  button: 'Button'
});
export const PART_PLACEMENTS = Object.freeze({
  display: 'Always visible',
  expanded: 'Expanded details',
  focus: 'Focused popup'
});
export const DISPLAY_MODES = Object.freeze({
  none: 'No details',
  expand: 'Expand inside card',
  focus: 'Focused popup'
});
export const CONDITIONAL_OPERATORS = Object.freeze({
  truthy: 'Is true / nonzero',
  falsy: 'Is false / zero',
  exists: 'Exists',
  eq: 'Equals',
  ne: 'Does not equal',
  gt: 'Greater than',
  gte: 'At least',
  lt: 'Less than',
  lte: 'At most'
});
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
export function hexColor(value, defaultColor = '') {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : defaultColor;
}
export function displayParts(spec) {
  return Array.isArray(spec?.props?.parts) ? spec.props.parts : [];
}
export function displayMode(spec) {
  const mode = spec?.props?.detailMode;
  return own(DISPLAY_MODES, mode) ? mode : 'none';
}
export function partConditionMatches(part, engine, linked) {
  const rule = part?.condition;
  if (!rule) {
    return true;
  }
  if (!rule.path) {
    return false;
  }
  const last = rule.path.lastIndexOf('.');
  if (last < 1 || !linked.includes(rule.path.slice(0, last))) {
    return false;
  }
  const property = rule.path.slice(0, last),
    field = rule.path.slice(last + 1);
  if (!engine.hasProperty(property) || !own(engine.require(property).fields, field)) {
    return false;
  }
  const actual = engine.read(rule.path),
    expected = rule.value;
  switch (rule.op) {
    case 'truthy':
      return Boolean(actual);
    case 'falsy':
      return !actual;
    case 'exists':
      return actual !== undefined && actual !== null;
    case 'eq':
      return deepEqual(actual, expected);
    case 'ne':
      return !deepEqual(actual, expected);
    case 'gt':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lt':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    default:
      return false;
  }
}
function deepEqual(a, b) {
  if (Object.is(a, b)) {
    return true;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  if (Array.isArray(a)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every(k => own(b, k) && deepEqual(a[k], b[k]))
  );
}
export function visibleParts(spec, engine, linked, slot) {
  return displayParts(spec).filter(
    part => part.slot === slot && partConditionMatches(part, engine, linked)
  );
}
export function effectiveDetailMode(spec, engine, linked) {
  const mode = displayMode(spec);
  if (mode === 'expand' && visibleParts(spec, engine, linked, 'expanded').length) {
    return mode;
  }
  // A focused popup may enlarge the card's existing display content even
  // without any additional focus-only text boxes.
  if (mode === 'focus') {
    return mode;
  }
  return 'none';
}
export function newPart(kind = 'text', slot = 'display') {
  if (!own(PART_KINDS, kind) || !own(PART_PLACEMENTS, slot)) {
    throw Error('Invalid UI part kind or placement');
  }
  const part = {
    id: 'part_' + cryptoId(),
    kind,
    slot,
    span: 3,
    column: 1,
    text: kind === 'text' ? '' : undefined,
    foreground: '',
    background: '',
    border: false,
    borderColor: ''
  };
  if (kind === 'bar') {
    part.current = '';
    part.maximum = '';
    part.label = '';
    part.barTextInside = true;
    part.barLabelPlacement = 'inside';
    part.captionPlacement = 'above';
    part.barShowCurrent = true;
    part.barShowMaximum = true;
    part.barHeight = 28;
    part.textColor = '#ffffff';
  }
  if (kind === 'icon') {
    part.symbol = '✧';
    part.text = undefined;
  }
  if (kind === 'button') {
    part.text = 'Action';
    part.action = 'none';
  }
  return part;
}
function cryptoId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID().slice(0, 10);
  }
  // Only a part-local non-authoritative ID, never an authentication token.
  return Math.random().toString(36).slice(2, 12);
}
export function movePart(parts, id, direction) {
  const copy = structuredClone(parts),
    i = copy.findIndex(part => part.id === id),
    next = i + direction;
  if (i < 0 || next < 0 || next >= copy.length) {
    return copy;
  }
  [copy[i], copy[next]] = [copy[next], copy[i]];
  return copy;
}
export function validateParts(spec) {
  if (
    spec?.props?.dropTargetEnabled !== undefined &&
    typeof spec?.props?.dropTargetEnabled !== 'boolean'
  ) {
    throw Error('Invalid UI drop-target setting');
  }
  if (spec?.props?.dropWhen !== undefined) {
    validateDropExpression(spec.props.dropWhen);
  }
  if (spec?.props?.draggable !== undefined && typeof spec?.props?.draggable !== 'boolean') {
    throw Error('Invalid draggable setting');
  }
  if (
    spec?.props?.acceptedElementTypes !== undefined &&
    (!Array.isArray(spec?.props?.acceptedElementTypes) ||
      spec?.props?.acceptedElementTypes.length > 32 ||
      spec?.props?.acceptedElementTypes.some(type => typeof type !== 'string' || type.length > 80))
  ) {
    throw Error('Invalid accepted UI element types');
  }
  const parts = spec?.props?.parts;
  if (parts === undefined) {
    return;
  }
  if (!Array.isArray(parts) || parts.length > 100) {
    throw Error('Invalid character sheet parts');
  }
  const ids = new Set();
  const links = spec.props.linkedProperties ?? [];
  if (
    !Array.isArray(links) ||
    links.length > 256 ||
    links.some(v => typeof v !== 'string' || !v.trim())
  ) {
    throw Error('Invalid linked properties');
  }
  if (!own(DISPLAY_MODES, spec.props.detailMode ?? 'none')) {
    throw Error('Invalid detail mode');
  }
  for (const p of parts) {
    if (
      !p ||
      typeof p !== 'object' ||
      typeof p.id !== 'string' ||
      !p.id ||
      p.id.length > 128 ||
      ids.has(p.id)
    ) {
      throw Error('Invalid or duplicate UI part ID');
    }
    ids.add(p.id);
    if (!own(PART_KINDS, p.kind) || !own(PART_PLACEMENTS, p.slot)) {
      throw Error('Invalid UI part type or placement');
    }
    for (const k of ['text', 'label', 'symbol', 'current', 'maximum', 'action']) {
      if (p[k] !== undefined && (typeof p[k] !== 'string' || p[k].length > 10000)) {
        throw Error('Invalid UI part ' + k);
      }
    }
    for (const k of [
      'foreground',
      'background',
      'borderColor',
      'barColor',
      'trackColor',
      'textColor'
    ]) {
      if (p[k] && !hexColor(p[k])) {
        throw Error('Invalid UI part color');
      }
    }
    if (
      p.captionPlacement !== undefined &&
      !Object.hasOwn(BAR_CAPTION_PLACEMENTS, p.captionPlacement)
    ) {
      throw Error('Invalid progress bar caption position');
    }
    if (
      p.barLabelPlacement !== undefined &&
      !Object.hasOwn(BAR_LABEL_PLACEMENTS, p.barLabelPlacement)
    ) {
      throw Error('Invalid bar label placement');
    }
    for (const option of ['barShowCurrent', 'barShowMaximum']) {
      if (p[option] !== undefined && typeof p[option] !== 'boolean') {
        throw Error('Invalid bar label option: ' + option);
      }
    }
    if (p.kind === 'button' && p.action === 'library' &&
      (!/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(p.actionId ?? '') || (p.actionId ?? '').includes('..'))) {
      throw Error('Library action button requires a valid action ID');
    }
    if (p.barTextInside !== undefined && typeof p.barTextInside !== 'boolean') {
      throw Error('Invalid bar number placement');
    }
    if (
      p.barHeight !== undefined &&
      (!Number.isInteger(p.barHeight) || p.barHeight < 8 || p.barHeight > 96)
    ) {
      throw Error('Invalid bar height');
    }
    if (p.border !== undefined && typeof p.border !== 'boolean') {
      throw Error('Invalid UI part border');
    }
    if (p.italic !== undefined && typeof p.italic !== 'boolean') {
      throw Error('Invalid UI part italic');
    }
    if (p.bold !== undefined && typeof p.bold !== 'boolean') {
      throw Error('Invalid UI part bold');
    }
    if (p.span !== undefined && (!Number.isInteger(p.span) || p.span < 1 || p.span > 3)) {
      throw Error('Invalid UI part width');
    }
    if (
      p.column !== undefined &&
      (!Number.isInteger(p.column) || p.column < 1 || p.column > 3 || p.column + (p.span ?? 1) > 4)
    ) {
      throw Error('Invalid UI part start column');
    }
    if (p.condition) {
      const c = p.condition;
      if (!own(CONDITIONAL_OPERATORS, c.op) || typeof c.path !== 'string') {
        throw Error('Invalid UI part condition');
      }
      const pos = c.path.lastIndexOf('.');
      if (pos <= 0 || !links.includes(c.path.slice(0, pos))) {
        throw Error('Condition must use a linked property');
      }
      if (c.value !== undefined && (typeof c.value === 'function' || typeof c.value === 'symbol')) {
        throw Error('Invalid UI condition value');
      }
    }
  }
  const style = spec.props.appearance ?? {};
  for (const k of [
    'background',
    'foreground',
    'borderColor',
    'headerBackground',
    'headerForeground'
  ]) {
    if (style[k] && !hexColor(style[k])) {
      throw Error('Invalid UI appearance color');
    }
  }
  if (
    style.borderWidth !== undefined &&
    (!Number.isInteger(style.borderWidth) || style.borderWidth < 0 || style.borderWidth > 12)
  ) {
    throw Error('Invalid UI card border thickness (0–12 pixels)');
  }
  if (style.transparent !== undefined && typeof style.transparent !== 'boolean') {
    throw Error('Invalid transparent UI card shell option');
  }
  if (style.border !== undefined && typeof style.border !== 'boolean') {
    throw Error('Invalid UI appearance border');
  }
  if (style.header !== undefined && typeof style.header !== 'boolean') {
    throw Error('Invalid UI header setting');
  }
  const grid = spec.grid ?? {};
  if (grid.span !== undefined && (!Number.isInteger(grid.span) || grid.span < 1 || grid.span > 3)) {
    throw Error('Invalid card width');
  }
  if (
    grid.column !== undefined &&
    (!Number.isInteger(grid.column) ||
      grid.column < 1 ||
      grid.column > 3 ||
      grid.column + (grid.span ?? 1) > 4)
  ) {
    throw Error('Invalid card start column');
  }
}

/** Upgrade a v0.23 feature-list element without deleting its old configuration.
 * The original props remain for export/debugging, while 'parts' becomes the renderer.
 */
export function upgradeLegacyElement(spec) {
  const result = structuredClone(spec),
    props = result.props ?? {},
    links = Array.isArray(props.linkedProperties) ? [...props.linkedProperties] : [];
  if (spec.bind?.property && !links.includes(spec.bind.property)) {
    links.push(spec.bind.property);
  }
  const features = Array.isArray(props.features) ? props.features : [];
  const parts = [];
  const add = (kind, slot, details = {}) => {
    parts.push({ ...newPart(kind, slot), ...details });
  };
  const pathOf = bind => (bind?.property && bind?.field ? bind.property + '.' + bind.field : '');
  for (const feature of features) {
    if (feature === 'text') {
      add('text', 'display', { text: props.textContent ?? spec.text ?? '' });
    }
    if (feature === 'bar') {
      add('bar', 'display', {
        current: props.barCurrent ?? pathOf(spec.bind),
        maximum: props.barMaximum ?? pathOf(spec.bindings?.maximum),
        label: props.barLabel ?? ''
      });
    }
    if (feature === 'expand' && (props.expandText || props.expandAllFields)) {
      add('text', 'expanded', { text: props.expandText ?? '' });
    }
    if (feature === 'button') {
      add('button', 'display', {
        text: props.buttonLabel ?? 'Action',
        action: props.buttonAction === 'command' ? 'command' : 'details'
      });
    }
  }
  const detailMode =
    features.includes('expand') && parts.some(p => p.slot === 'expanded') ? 'expand' : 'none';
  result.props = {
    ...props,
    linkedProperties: links,
    parts,
    detailMode,
    appearance: {
      header: true,
      border: true,
      headerBackground: '#785638',
      headerForeground: '#ffffff'
    }
  };
  return result;
}
