import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Engine } from '../dist/src/engine.js';
import { renderComposedCard, renderFocusedContent, renderPart } from './composable-renderer.mjs';
class FakeNode {
  constructor(tag, text = '') {
    this.tag = tag;
    this._text = text;
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.handlers = {};
    this.className = '';
    this.classList = {
      add: (...names) => {
        this.className += ' ' + names.join(' ');
      }
    };
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map(x => x.textContent ?? '').join('');
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = [...children];
    this._text = '';
  }
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  addEventListener(type, handler) {
    this.handlers[type] = handler;
  }
  closest(selector) {
    return selector === 'button' && this.tag === 'button' ? this : null;
  }
}
const makeDom = () => ({
  createElement: name => new FakeNode(name),
  createTextNode: text => new FakeNode('#text', text)
});
function subject() {
  const engine = new Engine();
  engine.add({
    id: 'book',
    fields: {
      quantity: { type: 'number', value: 1 },
      show: { type: 'boolean', value: false },
      description: { type: 'string', value: 'Original text' }
    }
  });
  const spec = {
    id: 'book-card',
    type: 'text',
    text: 'Ash Remembered, Not Spoken',
    icon: '📚',
    grid: { span: 2, column: 2 },
    props: {
      linkedProperties: ['book'],
      detailMode: 'focus',
      appearance: {
        header: true,
        headerBackground: '#659638',
        headerForeground: '#ffffff',
        border: true,
        borderColor: '#374147'
      },
      parts: [
        {
          id: 'qty',
          kind: 'text',
          slot: 'display',
          title: 'Quantity',
          text: '{{book.quantity}}',
          span: 1,
          column: 1
        },
        {
          id: 'desc',
          kind: 'text',
          slot: 'display',
          title: 'Description',
          text: '**Mundane** book',
          span: 2,
          column: 2
        },
        {
          id: 'hidden',
          kind: 'text',
          slot: 'focus',
          text: '**History** {{book.description}}',
          condition: { path: 'book.show', op: 'truthy' },
          span: 3,
          column: 1
        }
      ]
    }
  };
  return { engine, spec };
}
test('colored header and inner parts render independently; no empty focus affordance', () => {
  const original = globalThis.document;
  globalThis.document = makeDom();
  try {
    const { engine, spec } = subject();
    let opened = 0;
    const make = () => renderComposedCard(spec, engine, { onFocus: () => opened++ });
    const card = make();
    assert.equal(card.dataset.span, '2');
    assert.equal(card.style.gridColumn, '2 / span 2');
    assert.equal(card.children[0].style.backgroundColor, '#659638');
    assert.match(card.textContent, /Ash Remembered, Not Spoken/);
    assert.match(card.textContent, /Quantity/);
    assert.match(card.textContent, /Mundane/);
    assert.doesNotMatch(card.textContent, /History/);
    assert.equal(card.attributes.role, 'button', 'display-only popup stays clickable');
    card.handlers.click({ target: card });
    assert.equal(opened, 1);
    engine.set('book.show', true);
    const open = make();
    assert.equal(open.attributes.role, 'button');
    open.handlers.click({ target: open });
    assert.equal(opened, 2);
    const focus = new FakeNode('div');
    renderFocusedContent(spec, engine, focus);
    assert.match(focus.textContent, /Quantity/);
    assert.match(focus.textContent, /History/);
    assert.equal(focus.children.length, 3);
    engine.set('book.show', false);
    assert.equal(make().attributes.role, 'button', 'focus mode stays available');
  } finally {
    globalThis.document = original;
  }
});
test('expand and focus are exclusive; conditional expanded content vanishes entirely', () => {
  const original = globalThis.document;
  globalThis.document = makeDom();
  try {
    const { engine, spec } = subject();
    spec.props.detailMode = 'expand';
    spec.props.parts[2].slot = 'expanded';
    let toggled = 0,
      focused = 0;
    const build = expanded =>
      renderComposedCard(spec, engine, {
        expanded,
        onExpand: () => toggled++,
        onFocus: () => focused++
      });
    assert.equal(build(true).attributes.role, undefined);
    engine.set('book.show', true);
    const expanded = build(true);
    assert.match(expanded.textContent, /History/);
    expanded.handlers.click({ target: expanded });
    assert.equal(toggled, 1);
    assert.equal(focused, 0);
    spec.props.detailMode = 'focus';
    const focus = build(true);
    assert.equal(focus.attributes.role, 'button');
    assert.doesNotMatch(focus.textContent, /History/);
  } finally {
    globalThis.document = original;
  }
});

test('false conditions create no empty display box or clickable focus affordance', () => {
  const old = globalThis.document;
  globalThis.document = makeDom();
  try {
    const { engine, spec } = subject();
    spec.props.parts = [
      {
        id: 'conditional-only',
        kind: 'text',
        slot: 'display',
        text: 'secret',
        condition: { path: 'book.show', op: 'truthy' }
      }
    ];
    const card = renderComposedCard(spec, engine);
    assert.equal(card.children.length, 1, 'only the configured header remains');
    assert.equal(card.attributes.role, 'button', 'explicit focus mode is independently clickable');
    spec.props.appearance.header = false;
    const withoutHeader = renderComposedCard(spec, engine);
    assert.equal(withoutHeader.hidden, true, 'an entirely invisible element occupies no sheet row');
  } finally {
    globalThis.document = old;
  }
});

test('HP bar can center numbers over custom fill and track without clipping at zero', () => {
  const old = globalThis.document;
  globalThis.document = makeDom();
  try {
    const { engine, spec } = subject();
    engine.addField('book', 'maximum', { type: 'number', value: 21 });
    const part = {
      id: 'hp',
      kind: 'bar',
      slot: 'display',
      current: 'book.quantity',
      maximum: 'book.maximum',
      barTextInside: true,
      barColor: '#f44336',
      trackColor: '#303030',
      textColor: '#ffffff',
      barHeight: 28
    };
    spec.props.parts = [part];
    spec.props.detailMode = 'none';
    const find = (root, predicate) =>
      predicate(root) ? root : root.children.map(child => find(child, predicate)).find(Boolean);
    let card = renderComposedCard(spec, engine);
    let meter = find(card, x => x.attributes?.role === 'progressbar');
    assert.ok(meter);
    assert.equal(meter.style.height, '28px');
    assert.equal(meter.style.backgroundColor, '#303030');
    assert.equal(meter.children[0].style.background, '#f44336');
    assert.match(meter.textContent, /1 \/ 21/);
    assert.equal(meter.attributes['aria-valuetext'], '1 / 21');
    engine.set('book.quantity', 0);
    card = renderComposedCard(spec, engine);
    meter = find(card, x => x.attributes?.role === 'progressbar');
    assert.equal(meter.children[0].style.width, '0%');
    assert.match(meter.textContent, /0 \/ 21/);
    assert.equal(meter.attributes['aria-valuenow'], '0');
  } finally {
    globalThis.document = old;
  }
});

test('bar value placement supports either side, below, and selective current/maximum labels', () => {
  const previous = globalThis.document;
  globalThis.document = makeDom();
  try {
    const { engine, spec } = subject();
    engine.addField('book', 'maximum', { type: 'number', value: 21 });
    const part = {
      id: 'bar',
      kind: 'bar',
      slot: 'display',
      current: 'book.quantity',
      maximum: 'book.maximum',
      barLabelPlacement: 'left',
      barShowCurrent: true,
      barShowMaximum: false
    };
    spec.props.detailMode = 'none';
    spec.props.appearance.borderWidth = 4;
    spec.props.parts = [part];
    const getPart = () => renderComposedCard(spec, engine).children.at(-1).children[0];
    const left = getPart();
    assert.equal(renderComposedCard(spec, engine).style.border, '4px solid #374147');
    assert.equal(left.children[0].className.includes('meter-layout'), true);
    assert.equal(left.children[0].children[0].textContent, '1');
    assert.equal(left.children[0].children[1].attributes.role, 'progressbar');
    part.barLabelPlacement = 'right';
    part.barShowCurrent = false;
    part.barShowMaximum = true;
    const right = getPart();
    assert.equal(right.children[0].children[0].attributes.role, 'progressbar');
    assert.equal(right.children[0].children[1].textContent, '21');
    part.barLabelPlacement = 'below';
    part.barShowCurrent = true;
    const below = getPart();
    assert.equal(below.children[1].textContent, '1 / 21');
  } finally {
    globalThis.document = previous;
  }
});

test('nested composed cards stop click and keyboard bubbling so only their own expansion toggles', () => {
  const previous = globalThis.document;
  globalThis.document = makeDom();
  try {
    const { engine, spec } = subject();
    spec.props.detailMode = 'expand';
    spec.props.parts.push({ id: 'more', kind: 'text', slot: 'expanded', text: 'Extra details' });
    let opens = 0,
      stops = 0;
    const card = renderComposedCard(spec, engine, { onExpand: () => opens++ });
    card.handlers.click({ target: card, stopPropagation: () => stops++ });
    assert.equal(opens, 1);
    assert.equal(stops, 1, 'parent cards must not receive a nested card click');
    card.handlers.keydown({
      target: card,
      key: 'Enter',
      preventDefault() {},
      stopPropagation: () => stops++
    });
    assert.equal(opens, 2);
    assert.equal(stops, 2);
  } finally {
    globalThis.document = previous;
  }
});

test('composed action button delegates game-library action IDs without opening parent cards', () => {
  const previous=globalThis.document;
  globalThis.document=makeDom();
  try{
    const {engine,spec}=subject();
    spec.props.parts=[{id:'usePotion',kind:'button',slot:'display',
      text:'Drink potion',action:'library',actionId:'drink_potion'}];
    spec.props.detailMode='none';
    let actionId,expanded=0,stopped=0;
    const card=renderComposedCard(spec,engine,{
      onLibraryAction:id=>{actionId=id;},onExpand:()=>expanded++
    });
    const click=card.children.find(x=>x.className.includes('composed-body'))
      .children[0].children[0];
    assert.equal(click.tag,'button');
    click.handlers.click({preventDefault(){},stopPropagation(){stopped++;}});
    assert.equal(actionId,'drink_potion');
    assert.equal(stopped,1);
    assert.equal(expanded,0);
  }finally{
    globalThis.document=previous;
  }
});

test('progress captions position independently above, below, left, right and inside numeric bars',()=>{
  const previous=globalThis.document;
  globalThis.document=makeDom();
  try{
    const {engine}=subject();
    engine.addField('book','maximum',{type:'number',value:20});
    const part={id:'hp',kind:'bar',slot:'display',span:3,current:'book.quantity',
      maximum:'book.maximum',barLabelPlacement:'inside',barShowCurrent:true,
      barShowMaximum:true,label:'Life points'};
    for(const placement of ['above','below','left','right','inside']){
      part.captionPlacement=placement;
      const result=renderPart(part,engine,['book']);
      assert.match(result.textContent,/Life points/);
      assert.match(result.textContent,/1 \/ 20/);
      if(placement==='above'){
        assert.match(result.children[0].className,/meter-caption/);
        assert.equal(result.children[0].textContent,'Life points');
      }else if(placement==='below'){
        assert.equal(result.children.at(-1).textContent,'Life points');
      }else if(placement==='left'){
        assert.match(result.children[0].className,/meter-caption-row/);
        assert.equal(result.children[0].children[0].textContent,'Life points');
      }else if(placement==='right'){
        assert.match(result.children[0].className,/meter-caption-row/);
        assert.equal(result.children[0].children[1].textContent,'Life points');
      }else{
        const meter=result.children[0];
        assert.equal(meter.children.at(-1).textContent,'Life points');
      }
    }
  }finally{
    globalThis.document=previous;
  }
});

test('transparent UI shell removes only the outer card paint and keeps styled components',()=>{
  const previous=globalThis.document;
  globalThis.document=makeDom();
  try{
    const {engine,spec}=subject();
    spec.props.appearance={
      header:true,background:'#993322',border:true,borderColor:'#ffffff',
      borderWidth:5,headerBackground:'#553311',transparent:true
    };
    spec.props.parts=[{id:'content',kind:'text',slot:'display',
      text:'Visible content',border:true,borderColor:'#ffbbaa',background:'#334455'}];
    const card=renderComposedCard(spec,engine,{editing:true});
    assert.match(card.className,/transparent-shell/);
    assert.equal(card.style.border,'none');
    assert.equal(card.style.background,'transparent');
    assert.equal(card.style.boxShadow,'none');
    const header=card.children.find(node=>node.className.includes('composed-header'));
    assert.equal(header.style.backgroundColor,'#553311',
      'transparent outer shell must preserve a separately configured colored header');
    assert.match(header.className,/custom-header-background/);
    const body=card.children.find(node=>node.className.includes('composed-body'));
    assert.equal(body.children[0].style.backgroundColor,'#334455');
    assert.match(body.children[0].style.border,/px solid/);
  }finally{
    globalThis.document=previous;
  }
});
