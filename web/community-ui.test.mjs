import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {setupCommunityUI} from './community-ui.mjs';

class FakeNode{
  constructor(tag,text='',cls=''){
    this.tag=tag;this.textContent=text;this.className=cls;this.value='';
    this.children=[];this.dataset={};this.hidden=false;this.open=false;
    this.handlers=new Map();
    this.classList={toggle(){},add(){},remove(){}};
  }
  append(...children){this.children.push(...children);}
  prepend(...children){this.children.unshift(...children);}
  setAttribute(name,value){(this.attributes??={})[name]=value;}
  replaceChildren(...children){this.children=[...children];}
  addEventListener(name,fn){this.handlers.set(name,fn);}
  showModal(){this.open=true;}
  close(){this.open=false;}
}
test('community UI offers owned/public libraries and source selection without loading templates',async()=>{
  const previousLocation=globalThis.location;
  globalThis.location={search:'',origin:'http://localhost:4173'};
  const nodes=new Map();
  const ids=['library-dialog','friends-dialog','library-dialog-title','library-tabs',
    'library-dialog-content','friends-dialog-content','friends-dialog-title','browse-libraries',
    'friends-menu','create-library','friend-characters','my-libraries','library-my-tab',
    'library-public-tab','library-dialog-close','friends-dialog-close','share-character',
    'new-character-library','new-character-link','new-character-link-row',
    'player-choices','player-choice-panel'];
  for(const id of ids)nodes.set(id,new FakeNode(id));
  const state={user:{id:'me',username:'test'},current:null,selected:null};
  const requests=[];
  const api=async(path)=>{
    requests.push(path);
    if(path==='libraries')return {libraries:[{
      id:'mine',name:'My Game',owner:'test',hasTemplate:true,
      description:'Private game',contentCount:0,visibility:'private'
    }]};
    if(path==='libraries/public')return {libraries:[{
      id:'public',name:'Public Game',owner:'another',hasTemplate:true,
      description:'Community game',contentCount:10,visibility:'public'
    }]};
    if(path==='friends')return {code:'AJ-1A2B-3C4D-5E6F',friends:[],incoming:[],outgoing:[]};
    if(path==='characters/friends')return {characters:[
      {id:'alice-1',name:'Mira',owner:'Alice',permission:'look'},
      {id:'alice-2',name:'Theodore',owner:'Alice',permission:'play'},
      {id:'bob-1',name:'Rune',owner:'Bob',permission:'look'}
    ]};
    if(path==='libraries/mine')return {library:{
      id:'mine',name:'My Game',owner:'test',description:'Private game',hasTemplate:true,
      revision:1,visibility:'private',content:[],choices:[],canEdit:true
    }};
    if(path==='shared/libraries/'+'x'.repeat(43))return {library:{
      id:'hidden',name:'Secret',owner:'another',description:'Link game',hasTemplate:true,
      content:[],choices:[],canEdit:false,visibility:'link'
    }};
    throw Error('Unexpected API request '+path);
  };
  try{
    const ui=setupCommunityUI({
      $:id=>nodes.get(id),state,api,
      el:(tag,text,cls)=>new FakeNode(tag,text,cls),
      button:(label,fn)=>{const node=new FakeNode('button',label);node.onclick=fn;return node;},
      editDialog:()=>{},notify:()=>{},
      onCharacterSaved:()=>{},onSelectCharacter:()=>{},onCreateCharacter:()=>{},
      onHydratedCharacter:()=>{}
    });
    await ui.refresh();
    assert.equal(nodes.get('my-libraries').children.length,1);
    const grouped=nodes.get('friend-characters').children;
    assert.equal(grouped.length,2,'shared character sidebar groups by owner account');
    assert.match(grouped[0].children[0].textContent,/Alice · 2 shared/);
    assert.match(grouped[1].children[0].textContent,/Bob · 1 shared/);
    nodes.get('friends-menu').handlers.get('click')();
    const friendUi=nodes.get('friends-dialog-content').children;
    const ownCode=friendUi.find(node=>node.className==='friend-code');
    assert.ok(ownCode,'friends dialog displays a shareable contact code');
    assert.match(ownCode.children[0].textContent,/AJ-1A2B-3C4D-5E6F/);
    ui.fillCreateGameOptions('public');
    assert.equal(nodes.get('new-character-library').value,'public');
    assert.deepEqual(ui.creationFields(),{libraryId:'public'});
    await ui.openLibrary('mine');
    assert.equal(nodes.get('library-dialog').open,true);
    assert.equal(nodes.get('library-dialog-title').textContent,'My Game');
    await ui.openLinkedLibrary('x'.repeat(43));
    assert.equal(nodes.get('library-dialog-title').textContent,'Secret');
    assert.equal(requests.includes('libraries/mine'),true);
    assert.equal(requests.includes('shared/libraries/'+'x'.repeat(43)),true);
    ui.fillCreateGameOptions('__link');
    assert.equal(nodes.get('new-character-link-row').hidden,false);
    assert.deepEqual(ui.creationFields(),{libraryToken:'x'.repeat(43)});
  }finally{
    globalThis.location=previousLocation;
  }
});
