import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {Engine,C,R,E} from '../src/engine.js';
import type {Expr} from '../src/types.js';

/** An independent, seeded acyclic reference model. Formula evaluation here is
 * ordinary arithmetic over a plain Map, not Engine.eval or cached Engine.read.
 * Reproduction: run this test with the printed fixed seed and step number. */
test('seeded formula rewrites, batched edits, and failed savepoints match an independent oracle',()=>{
 const seed=0x51a7e25;
 let random=seed>>>0;
 const next=()=>{random=(Math.imul(random,1664525)+1013904223)>>>0;return random;};
 const baseCount=8,derivedCount=18,count=baseCount+derivedCount;
 const engine=new Engine();
 const values=new Map<number,number>();
 const formulas=new Map<number,{a:number;b:number;coefficient:number}>();
 for(let i=0;i<baseCount;i++){
  values.set(i,i*3-9);
  engine.add({id:'p'+i,fields:{value:{type:'number',value:values.get(i)!}}});
 }
 const expression=({a,b,coefficient}:{a:number;b:number;coefficient:number}):Expr=>
  E('add',R('p'+a+'.value'),E('mul',C(coefficient),R('p'+b+'.value')));
 for(let i=baseCount;i<count;i++){
  const def={a:i-1,b:i%baseCount,coefficient:i%3+1};
  formulas.set(i,def);
  engine.add({id:'p'+i,fields:{value:{type:'number',formula:expression(def)}}});
 }
 const evaluate=(id:number,seen=new Set<number>()):number=>{
  if(id<baseCount)return values.get(id)!;
  assert.equal(seen.has(id),false,'oracle DAG contains a cycle');
  seen.add(id);
  const def=formulas.get(id)!;
  const result=evaluate(def.a,seen)+def.coefficient*evaluate(def.b,seen);
  seen.delete(id);
  return result;
 };
 const compare=(step:number)=>{
  for(let i=0;i<count;i++)
   assert.equal(engine.read('p'+i+'.value'),evaluate(i),
    'seed='+seed+' step='+step+' property=p'+i);
 };
 compare(-1);
 const observed:string[]=[];
 engine.subscribeChanges(changes=>observed.push(...changes.map(c=>c.path)));
 for(let step=0;step<300;step++){
  const beforeVersion=engine.revision,beforeNotifications=observed.length;
  const updates=new Map<number,number>();
  const rewires=new Map<number,{a:number;b:number;coefficient:number}>();
  const operations=1+(next()%4);
  for(let i=0;i<operations;i++){
   if(next()%3===0){
    const id=baseCount+(next()%derivedCount);
    rewires.set(id,{a:next()%id,b:next()%id,coefficient:1+next()%3});
   }else{
    const id=next()%baseCount;
    updates.set(id,(next()%41)-20);
   }
  }
  const fail=step%7===0;
  const commit=()=>{
   for(const [id,value] of updates)engine.set('p'+id+'.value',value);
   for(const [id,def] of rewires)engine.setFormula('p'+id+'.value',expression(def));
   if(fail)throw Error('injected failure at '+step);
  };
  if(fail){
   assert.throws(()=>engine.transaction(commit),/injected failure/);
   assert.equal(engine.revision,beforeVersion,'rollback revision step='+step);
   assert.equal(observed.length,beforeNotifications,'rollback published notifications step='+step);
  }else{
   engine.transaction(commit);
   for(const [id,value] of updates)values.set(id,value);
   for(const [id,def] of rewires)formulas.set(id,def);
  }
  compare(step);
 }
});
