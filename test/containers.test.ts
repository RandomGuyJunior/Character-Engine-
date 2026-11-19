import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {Engine,C,R,E} from '../src/engine.js';
import {ContainerRuntime} from '../src/containers.js';

const fields=(weight:number,extra:Record<string,{type:'number'|'boolean';value:number|boolean}>={})=>({
 weight:{type:'number' as const,value:weight},...extra
});
const limit=E('lte',R('proposed.load'),R('container.capacity'));
function cart(){
 const e=new Engine();
 e.addMany([
  {id:'cart',fields:fields(0,{capacity:{type:'number',value:300}})},
  {id:'bag',parent:'cart',fields:fields(5)},
  {id:'stone',parent:'bag',fields:fields(120)},
  {id:'spare',fields:fields(170)},
  {id:'other',fields:fields(0)}
 ]);
 const runtime=new ContainerRuntime(e,{
  version:1,aggregates:[{id:'load',sourceField:'weight'}],
  constraints:[
   {id:'cart-capacity',container:'cart',phase:'insert',allowWhen:limit},
   {id:'cart-state',container:'cart',phase:'state',allowWhen:limit}
  ]
 });
 return {e,runtime};
}
test('cart rejects an over-capacity move through ordinary Engine.move, without partial mutation',()=>{
 const {e,runtime}=cart();
 assert.equal(runtime.total('cart','load'),125);
 assert.equal(runtime.canMove('spare','bag').accepted,false);
 assert.throws(()=>e.move('spare','bag'),/Container rejected.*cart-state/);
 assert.equal(e.require('spare').parent,undefined);
 assert.equal(runtime.total('cart','load'),125);
 assert.equal(e.require('bag').children.has('spare'),false);
 e.set('spare.weight',100);
 e.move('spare','bag');
 assert.equal(runtime.total('cart','load'),225);
 assert.equal(e.require('spare').parent,'bag');
 runtime.dispose();
});
test('nested transfer between bags on one cart does not double-charge their common ancestor',()=>{
 const {e,runtime}=cart();
 e.add({id:'bag2',parent:'cart',fields:fields(2)});
 assert.equal(runtime.total('cart','load'),127);
 e.move('stone','bag2');
 assert.equal(runtime.total('cart','load'),127);
 assert.equal(runtime.total('bag','load'),5);
 assert.equal(runtime.total('bag2','load'),122);
 runtime.dispose();
});
test('optional child exclusion prevents contents from counting in containing ancestors',()=>{
 const e=new Engine();
 e.addMany([
  {id:'cart',fields:fields(0,{capacity:{type:'number',value:300}})},
  {id:'pouch',parent:'cart',fields:fields(.5,{countContents:{type:'boolean',value:false}})},
  {id:'coins',parent:'pouch',fields:fields(500)},
  {id:'normal',fields:fields(1)}
 ]);
 const r=new ContainerRuntime(e,{version:1,aggregates:[
  {id:'load',sourceField:'weight',includeChildren:{field:'countContents',default:true}}
 ],constraints:[{id:'capacity',container:'cart',phase:'state',allowWhen:limit}]});
 assert.equal(r.total('pouch','load'),.5);
 assert.equal(r.total('cart','load'),.5);
 assert.equal(r.total('coins','load'),500);
 e.move('normal','pouch');
 assert.equal(r.total('cart','load'),.5);
 e.set('pouch.countContents',true);
 assert.equal(r.total('pouch','load'),501.5);
 assert.equal(r.total('cart','load'),501.5);
 assert.deepEqual(r.violations('cart').map(x=>x.constraint),['capacity']);
 e.set('pouch.countContents',false);
 assert.equal(r.total('cart','load'),.5);
 assert.deepEqual(r.violations('cart'),[]);
 r.dispose();
});
test('changing existing item weight can violate capacity without ejecting the item',()=>{
 const {e,runtime}=cart();
 e.set('stone.weight',400);
 assert.equal(runtime.total('cart','load'),405);
 assert.deepEqual(runtime.violations('cart').map(v=>v.constraint),['cart-state']);
 assert.equal(e.require('stone').parent,'bag');
 assert.equal(runtime.canMove('spare','bag').accepted,false);
 e.set('stone.weight',30);
 assert.equal(runtime.total('cart','load'),35);
 assert.deepEqual(runtime.violations('cart'),[]);
 runtime.dispose();
});
test('direct Engine.add into managed container is checked, including nested ancestors',()=>{
 const {e,runtime}=cart();
 assert.throws(()=>e.add({id:'huge',parent:'bag',fields:fields(400)}),/Container rejected/);
 assert.equal(e.properties.has('huge'),false);
 e.add({id:'small',parent:'bag',fields:fields(4)});
 assert.equal(runtime.total('cart','load'),129);
 runtime.dispose();
});
test('declarative metadata and remove constraints are enforced independently',()=>{
 const e=new Engine();
 e.addMany([
  {id:'chest',fields:{unlocked:{type:'boolean',value:false}}},
  {id:'sword',parent:'chest',metadata:{category:'weapon'},fields:fields(2)},
  {id:'potion',metadata:{category:'potion'},fields:fields(1)}
 ]);
 const runtime=new ContainerRuntime(e,{version:1,aggregates:[{id:'mass',sourceField:'weight'}],
  constraints:[
   {id:'only-weapons',container:'chest',phase:'insert',allowWhen:E('eq',R('item.metadata.category'),C('weapon'))},
   {id:'locked',container:'chest',phase:'remove',allowWhen:R('container.unlocked')}
  ]});
 assert.equal(runtime.canMove('potion','chest').accepted,false);
 assert.throws(()=>e.move('sword',undefined),/locked/);
 e.set('chest.unlocked',true);
 e.move('sword',undefined);
 assert.equal(e.require('sword').parent,undefined);
 assert.equal(runtime.total('chest','mass'),0);
 runtime.dispose();
});
test('a failing multi-mutation transaction rolls back membership and exposes recalculated totals',()=>{
 const {e,runtime}=cart();
 assert.throws(()=>e.transaction(()=>{
  e.set('spare.weight',50);
  e.move('spare','bag');
  throw Error('cancel');
 }),/cancel/);
 assert.equal(e.read('spare.weight'),170);
 assert.equal(e.require('spare').parent,undefined);
 assert.equal(runtime.total('cart','load'),125);
 runtime.dispose();
});
test('save/restore uses authoritative Engine tree with separately configured cached aggregates',()=>{
 const {e,runtime}=cart();
 const saved=JSON.parse(JSON.stringify(e.exportGame()));
 const config=JSON.parse(JSON.stringify(runtime.exportConfiguration()));
 const restored=Engine.fromGame(saved);
 const view=new ContainerRuntime(restored,config);
 assert.equal(view.total('cart','load'),125);
 restored.move('stone',undefined);
 assert.equal(view.total('cart','load'),5);
 view.dispose();runtime.dispose();
});
test('disposal unbinds admission policy and does not leave a second hierarchy registry',()=>{
 const {e,runtime}=cart();
 runtime.dispose();
 e.move('spare','cart');
 assert.equal(e.require('spare').parent,'cart');
 assert.throws(()=>runtime.total('cart','load'),/disposed/);
});
test('cached move checks do not traverse 1000 descendants on every move',()=>{
 const e=new Engine();
 e.addMany([
  {id:'root',fields:fields(0)},
  {id:'left',parent:'root',fields:fields(0)},
  {id:'right',parent:'root',fields:fields(0)},
  ...Array.from({length:1000},(_,i)=>({id:'item'+i,parent:'left',fields:fields(1)}))
 ]);
 const runtime=new ContainerRuntime(e,{version:1,aggregates:[{id:'load',sourceField:'weight'}],constraints:[
  {id:'limit',container:'root',phase:'state',allowWhen:E('lte',R('proposed.load'),C(1200))}
 ]});
 const original=e.read.bind(e);let reads=0;
 e.read=((path:string)=>{reads++;return original(path);}) as Engine['read'];
 for(let i=0;i<100;i++){
  const target='item'+i;
  e.move(target,'right');
 }
 assert.equal(runtime.total('root','load'),1000);
 assert.ok(reads<100,'moving cached leaves must not reread every descendant weight');
 runtime.dispose();
});
