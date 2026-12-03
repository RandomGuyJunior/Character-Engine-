import {test} from 'node:test';
import {strict as assert} from 'node:assert';

class FakeNode {
  constructor(tag='div') {
    this.tag=tag;this.children=[];this.handlers=new Map();
    this.style={};this.dataset={};this.hidden=false;this.disabled=false;
    this.className='';this.value='';this._text='';
    this.classList={
      add:()=>{},remove:()=>{},toggle:()=>{}
    };
  }
  get textContent() {
    return this._text+this.children.map(child=>child.textContent??'').join('');
  }
  set textContent(value) {
    this._text=String(value);this.children=[];
  }
  append(...children) {this.children.push(...children);}
  replaceChildren(...children) {this.children=[...children];this._text='';}
  addEventListener(event,handler) {this.handlers.set(event,handler);}
  removeEventListener(event) {this.handlers.delete(event);}
  showModal(){this.open=true;}
  close(){this.open=false;}
  focus(){}
}

test('party browser loads account-owned rosters with matching theme, never demo actors',async()=>{
  const prior={
    document:globalThis.document,location:globalThis.location,
    localStorage:globalThis.localStorage,fetch:globalThis.fetch
  };
  const nodes=new Map();
  const ids=[
    'party-theme','party-status','party-sign-in','party-app','party-list','party-invitations',
    'party-detail','party-create-form','party-name','party-description','refresh-parties',
    'party-dialog','party-dialog-title','party-dialog-description','party-dialog-field',
    'party-dialog-input','party-dialog-confirm'
  ];
  for(const id of ids)nodes.set(id,new FakeNode(id));
  const document={
    body:{dataset:{}},
    getElementById:id=>nodes.get(id),
    createElement:tag=>new FakeNode(tag)
  };
  const requests=[];
  const responses={
    session:{user:{id:'gamemaster',username:'gm'}},
    parties:{parties:[{id:'p1',name:'The Wayfarers',description:'On the road',
      owner:'gm',ownerId:'gamemaster',revision:1,role:'owner',
      memberCount:2,characterCount:1}],invitations:[]},
    friends:{friends:[{id:'player',username:'player'}],incoming:[],outgoing:[]},
    characters:{characters:[{id:'gmhero',name:'GM Hero',revision:1}]},
    'parties/p1':{party:{
      id:'p1',name:'The Wayfarers',description:'On the road',owner:'gm',
      ownerId:'gamemaster',revision:1,role:'owner',memberCount:2,
      characterCount:1,
      members:[{id:'gamemaster',username:'gm'},{id:'player',username:'player'}],
      characters:[
        {id:'gmhero',name:'GM Hero',ownerId:'gamemaster',owner:'gm',access:'owner'},
        {id:'privatehero',name:'Private Hero',ownerId:'player',owner:'player',access:'none'}
      ],
      pendingInvitations:[]
    }}
  };
  globalThis.document=document;
  globalThis.location={search:'?party=p1'};
  globalThis.localStorage={getItem:()=>null,setItem(){}};
  globalThis.fetch=async(url,options={})=>{
    const path=String(url).replace(/^\/api\//,'');
    requests.push([path,options.method??'GET']);
    const payload=responses[path];
    return {ok:!!payload,status:payload?200:404,json:async()=>payload??{error:'Not found'}};
  };
  try {
    await import('./parties.mjs?ui-contract-test=1');
    await new Promise(resolve=>setImmediate(resolve));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(nodes.get('party-app').hidden,false);
    assert.equal(nodes.get('party-sign-in').hidden,true);
    assert.equal(nodes.get('party-list').children.length,1);
    assert.match(nodes.get('party-list').textContent,/The Wayfarers/);
    assert.match(nodes.get('party-detail').textContent,/GM Hero/);
    assert.match(nodes.get('party-detail').textContent,/Private Hero/);
    assert.match(nodes.get('party-detail').textContent,/Sheet private; ask the owner/);
    const links=[];
    const visit = x => {if(x.tag==='a') links.push(x);for(const child of x.children)visit(child);};
    visit(nodes.get('party-detail'));
    const sheetLinks=links.filter(x=>x.textContent==='Open sheet');
    assert.equal(sheetLinks.length,1,'inaccessible party member sheets must have no opening link');
    assert.equal(sheetLinks[0].href,'/?character=gmhero');
    assert.match(nodes.get('party-detail').textContent,/player/);
    assert.doesNotMatch(nodes.get('party-detail').textContent,/Goblin Scout|Goblin Warrior|Sentinel/);
    nodes.get('party-theme').handlers.get('click')();
    assert.equal(document.body.dataset.theme,'light');
    assert.ok(requests.some(([path])=>path==='parties/p1'));
  } finally {
    globalThis.document=prior.document;
    globalThis.location=prior.location;
    globalThis.localStorage=prior.localStorage;
    globalThis.fetch=prior.fetch;
  }
});
