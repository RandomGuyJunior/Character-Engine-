import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {Engine,C,E,R} from '../dist/src/engine.js';
import {Presentation} from '../dist/src/presentation.js';
import {captureContent} from './library-authoring.mjs';
import {validateContentEntry,installLibraryContent,makeContentCache} from './community-model.mjs';

const sheet=id=>({id,version:1,tabs:[{id:'overview',title:'Overview',elements:[]}],elements:[]});

test('saving a property subtree as content preserves formulas and linked UI without retaining source IDs',()=>{
  const source=new Engine();
  source.add({
    id:'health',name:'Health',
    fields:{
      value:{type:'number',value:12},
      bonus:{type:'number',formula:E('add',R('health.value'),C(2))}
    }
  });
  source.add({id:'resistance',parent:'health',name:'Resistance',
    fields:{value:{type:'number',value:3}}});
  const presentation=new Presentation(source,sheet('source'),{id:'source',tokens:{}});
  presentation.addElement({id:'hp_card',type:'text',text:'HP',
    props:{linkedProperties:['health'],parts:[
      {id:'label',kind:'text',slot:'display',text:'HP: {{health.value}}'}
    ]}},'overview');
  const entry=captureContent(source,presentation,'health',{
    id:'blessing',name:'Blessing',icon:'✦',description:'Boosts HP',
    tags:['buff','divine'],includeUi:true
  });
  assert.equal(entry.definition.root.children[0].name,'Resistance');
  assert.deepEqual(entry.definition.root.fields.bonus.formula,
    E('add',R('$root.value'),C(2)));
  assert.deepEqual(entry.uiElements[0].props.linkedProperties,['$root']);
  assert.equal(entry.uiElements[0].props.parts[0].text,'HP: {{$root.value}}');
  const stored=validateContentEntry(entry);
  const library={id:'0011aabb-2233-4455-6677-8899aabbccdd',
    revision:1,content:[stored]};
  const index=makeContentCache().get(library);
  assert.deepEqual(index.catalog.idsByTags(['buff','divine']),['blessing']);
  const receiver=new Engine();
  const layout=new Presentation(receiver,sheet('receiver'),{id:'receiver',tokens:{}});
  const created=installLibraryContent(receiver,layout,stored,library,'learned');
  assert.deepEqual(created,['learned','learned/resistance']);
  assert.equal(receiver.read('learned.value'),12);
  assert.equal(receiver.read('learned.bonus'),14);
  receiver.set('learned.value',20);
  assert.equal(receiver.read('learned.bonus'),22);
  assert.equal(source.read('health.value'),12);
  const copy=layout.exportLayout().elements.find(x=>x.id==='ui_learned_card_0');
  assert.deepEqual(copy.props.linkedProperties,['learned']);
  assert.equal(copy.props.parts[0].text,'HP: {{learned.value}}');
  layout.dispose();presentation.dispose();
});

test('library capture without visual components leaves template and source engine untouched',()=>{
  const engine=new Engine();
  engine.add({id:'flag',name:'Flag',
    fields:{value:{type:'boolean',value:true}}});
  const before=engine.exportCharacter();
  const entry=captureContent(engine,null,'flag',{
    id:'flag_content',name:'Flag',tags:['utility'],includeUi:false
  });
  assert.deepEqual(entry.uiElements,[]);
  assert.deepEqual(engine.exportCharacter(),before);
  assert.throws(()=>captureContent(engine,null,'missing',{
    id:'bad',name:'Bad',tags:[]
  }),/Select an existing property/);
});
