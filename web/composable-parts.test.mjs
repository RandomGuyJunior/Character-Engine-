import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../dist/src/engine.js';
import { Presentation } from '../dist/src/presentation.js';
import {
  PART_KINDS,
  PART_PLACEMENTS,
  DISPLAY_MODES,
  CONDITIONAL_OPERATORS,
  displayParts,
  displayMode,
  partConditionMatches,
  visibleParts,
  effectiveDetailMode,
  newPart,
  movePart,
  validateParts,
  upgradeLegacyElement
} from './composable-parts.mjs';
function example() {
  const engine = new Engine();
  engine.addMany([
    {
      id: 'health',
      name: 'Health',
      fields: {
        current: { type: 'number', value: 13 },
        maximum: { type: 'number', value: 20 },
        showDetails: { type: 'boolean', value: false }
      }
    },
    {
      id: 'book',
      name: 'Book',
      fields: {
        read: { type: 'boolean', value: true },
        title: { type: 'string', value: 'Ash Remembered' }
      }
    },
    { id: 'other', fields: { secret: { type: 'number', value: 9 } } }
  ]);
  return engine;
}
function spec() {
  return {
    id: 'card',
    type: 'text',
    text: 'Book',
    grid: { span: 2, column: 2 },
    props: {
      linkedProperties: ['health', 'book'],
      detailMode: 'focus',
      appearance: {
        header: true,
        headerBackground: '#659638',
        headerForeground: '#ffffff',
        border: true
      },
      parts: [
        {
          id: 'visible',
          kind: 'text',
          slot: 'display',
          text: 'Book {{book.title}}',
          span: 2,
          column: 1
        },
        {
          id: 'conditional-display',
          kind: 'text',
          slot: 'display',
          text: 'Visible only when read',
          condition: { path: 'book.read', op: 'truthy' }
        },
        {
          id: 'focus',
          kind: 'text',
          slot: 'focus',
          text: 'Long story',
          condition: { path: 'health.showDetails', op: 'truthy' }
        }
      ]
    }
  };
}
test('focused popup can enlarge display-only content without requiring focus-only text', () => {
  const engine = example(),
    card = spec();
  assert.equal(displayMode(card), 'focus');
  assert.equal(effectiveDetailMode(card, engine, ['health', 'book']), 'focus');
  assert.deepEqual(
    visibleParts(card, engine, ['health', 'book'], 'display').map(p => p.id),
    ['visible', 'conditional-display']
  );
  engine.set('health.showDetails', true);
  assert.equal(effectiveDetailMode(card, engine, ['health', 'book']), 'focus');
  assert.deepEqual(
    visibleParts(card, engine, ['health', 'book'], 'focus').map(p => p.id),
    ['focus']
  );
  engine.set('health.showDetails', false);
  assert.equal(effectiveDetailMode(card, engine, ['health', 'book']), 'focus');
  card.props.detailMode = 'expand';
  assert.equal(
    effectiveDetailMode(card, engine, ['health', 'book']),
    'none',
    'focused text is not substituted for expandable text'
  );
  card.props.parts.push({
    id: 'expanded',
    kind: 'text',
    slot: 'expanded',
    text: 'Extra',
    condition: { path: 'health.current', op: 'gte', value: 10 }
  });
  assert.equal(effectiveDetailMode(card, engine, ['health', 'book']), 'expand');
  engine.set('health.current', 5);
  assert.equal(effectiveDetailMode(card, engine, ['health', 'book']), 'none');
});
test('hidden textbox can target display, expanded or focused placement with no placeholder', () => {
  const engine = example(),
    card = spec();
  card.props.parts.push({
    id: 'other-secret',
    kind: 'text',
    slot: 'focus',
    text: 'invisible',
    condition: { path: 'other.secret', op: 'exists' }
  });
  assert.equal(
    visibleParts(card, engine, ['health', 'book'], 'focus').length,
    0,
    'unlinked values cannot be used for hidden field conditions'
  );
  assert.equal(
    partConditionMatches({ condition: { path: 'book.read', op: 'eq', value: true } }, engine, [
      'book'
    ]),
    true
  );
  assert.equal(
    partConditionMatches({ condition: { path: 'book.read', op: 'eq', value: false } }, engine, [
      'book'
    ]),
    false
  );
  assert.equal(
    partConditionMatches({ condition: { path: 'health.current', op: 'gte', value: 13 } }, engine, [
      'health'
    ]),
    true
  );
  assert.equal(
    partConditionMatches({ condition: { path: 'health.current', op: 'lt', value: 13 } }, engine, [
      'health'
    ]),
    false
  );
});
test('parts can repeat and be reordered independently without touching character Engine', () => {
  const engine = example(),
    before = engine.revision;
  const one = newPart('text', 'display'),
    two = newPart('text', 'display'),
    three = newPart('text', 'focus');
  assert.notEqual(one.id, two.id);
  const original = [one, two, three],
    moved = movePart(original, two.id, -1);
  assert.deepEqual(
    moved.map(p => p.id),
    [two.id, one.id, three.id]
  );
  assert.deepEqual(
    original.map(p => p.id),
    [one.id, two.id, three.id]
  );
  assert.equal(engine.revision, before);
  assert.ok(Object.hasOwn(PART_KINDS, 'text'));
  assert.ok(Object.hasOwn(PART_PLACEMENTS, 'expanded'));
  assert.ok(Object.hasOwn(DISPLAY_MODES, 'focus'));
  assert.ok(Object.hasOwn(CONDITIONAL_OPERATORS, 'gte'));
});
test('strictly validate colors, location, linked conditions and duplicate part identities', () => {
  const card = spec();
  assert.doesNotThrow(() => validateParts(card));
  const dup = structuredClone(card);
  dup.props.parts.push({ ...dup.props.parts[0] });
  assert.throws(() => validateParts(dup), /duplicate UI part/);
  const color = structuredClone(card);
  color.props.appearance.headerBackground = 'red;position:absolute';
  assert.throws(() => validateParts(color), /appearance color/);
  const badSlot = structuredClone(card);
  badSlot.props.parts[0].slot = 'something';
  assert.throws(() => validateParts(badSlot), /type or placement/);
  const layout = structuredClone(card);
  layout.grid = { span: 2, column: 3 };
  assert.throws(() => validateParts(layout), /card start column/);
  const condition = structuredClone(card);
  condition.props.parts[0].condition = { path: 'other.secret', op: 'truthy' };
  assert.throws(() => validateParts(condition), /linked property/);
});
test('Presentation persists per-tab columns independently of Engine values', () => {
  const engine = example(),
    before = engine.revision;
  const sheet = {
    id: 'sheet',
    version: 1,
    tabs: [{ id: 'main', title: 'Main', elements: [] }],
    elements: []
  };
  const ui = new Presentation(engine, sheet, { id: 'theme', tokens: {} });
  ui.setTabColumns('main', 3);
  assert.equal(ui.exportLayout().tabs[0].columns, 3);
  assert.throws(() => ui.setTabColumns('main', 4), /columns must be/);
  assert.equal(engine.revision, before);
  ui.dispose();
});

test('existing feature-list element upgrades without dropping original data', () => {
  const old = {
    id: 'legacy',
    type: 'resource',
    text: 'Hit Points',
    bind: { property: 'health', field: 'current' },
    bindings: { maximum: { property: 'health', field: 'maximum' } },
    props: {
      features: ['text', 'bar', 'tooltip', 'expand', 'button'],
      textContent: 'HP {{health.current}}',
      tooltip: 'Hover info',
      expandText: 'History',
      buttonLabel: 'Use',
      buttonAction: 'command'
    }
  };
  const updated = upgradeLegacyElement(old);
  assert.deepEqual(updated.props.linkedProperties, ['health']);
  assert.deepEqual(updated.props.features, old.props.features, 'old props remain available');
  assert.equal(updated.props.detailMode, 'expand');
  assert.deepEqual(
    updated.props.parts.map(p => p.kind),
    ['text', 'bar', 'text', 'button']
  );
  assert.equal(updated.props.parts[1].maximum, 'health.maximum');
  assert.equal(updated.props.tooltip, 'Hover info');
  assert.doesNotThrow(() => validateParts(updated));
  assert.equal(old.props.parts, undefined, 'source remains untouched');
});

test('validate UI drop policy only accepts safe presentation references', () => {
  const x = spec();
  x.props.dropTargetEnabled = true;
  x.props.dropWhen = {
    op: 'and',
    args: [
      { op: 'eq', args: [{ ref: 'drag.type' }, { const: 'text' }] },
      { op: 'lte', args: [{ ref: 'container.nextCount' }, { const: 2 }] }
    ]
  };
  assert.doesNotThrow(() => validateParts(x));
  x.props.dropWhen = { ref: 'health.current' };
  assert.throws(() => validateParts(x), /Unsupported UI drop reference/);
  x.props.dropWhen = { source: 'health.current' };
  assert.throws(() => validateParts(x), /only use references, constants and operators/);
});

test('card border thickness and HP-bar number placement validate without changing Engine', () => {
  const card = spec();
  card.props.appearance.borderWidth = 4;
  card.props.parts.push({
    id: 'hp2',
    kind: 'bar',
    slot: 'display',
    current: 'health.current',
    maximum: 'health.maximum',
    barLabelPlacement: 'right',
    barShowCurrent: true,
    barShowMaximum: false
  });
  assert.doesNotThrow(() => validateParts(card));
  card.props.parts.at(-1).barLabelPlacement = 'outside-up';
  assert.throws(() => validateParts(card), /bar label placement/);
  card.props.parts.at(-1).barLabelPlacement = 'left';
  card.props.appearance.borderWidth = 20;
  assert.throws(() => validateParts(card), /border thickness/);
});

test('library action button validates a server-authorized action identifier',()=>{
  const card=spec();
  card.props.parts.push({id:'grant',kind:'button',slot:'display',text:'Drink',
    action:'library',actionId:'drink_potion'});
  assert.doesNotThrow(()=>validateParts(card));
  delete card.props.parts.at(-1).actionId;
  assert.throws(()=>validateParts(card),/action ID/);
  card.props.parts.at(-1).actionId='../../api';
  assert.throws(()=>validateParts(card),/action ID/);
});

test('caption and numeric label positions are independent and transparent shell is opt-in',()=>{
  const card=spec();
  card.props.appearance.transparent=true;
  card.props.parts.push({id:'bar-caption',kind:'bar',slot:'display',
    current:'health.current',maximum:'health.maximum',
    label:'Health',captionPlacement:'above',barLabelPlacement:'right'});
  assert.doesNotThrow(()=>validateParts(card));
  for(const value of ['above','below','left','right','inside']){
    card.props.parts.at(-1).captionPlacement=value;
    assert.doesNotThrow(()=>validateParts(card));
  }
  card.props.parts.at(-1).captionPlacement='behind';
  assert.throws(()=>validateParts(card),/caption position/);
  card.props.parts.at(-1).captionPlacement='above';
  card.props.appearance.transparent='yes';
  assert.throws(()=>validateParts(card),/transparent UI card shell/);
});
