import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {BinaryHeap} from '../src/heap.js';

type Entry={id:number;speed:number;sequence:number};
const above=(a:Entry,b:Entry)=>a.speed>b.speed||
 (a.speed===b.speed&&a.sequence<b.sequence);
const expected=(items:Map<number,Entry>)=>
 [...items.values()].sort((a,b)=>b.speed-a.speed||a.sequence-b.sequence)[0];

test('indexed heap preserves ordering during deterministic random push, pop, cancel and priority revisions',()=>{
 let seed=0x1a2b3c4d;
 const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 const heap=new BinaryHeap<Entry>(above);
 const items=new Map<number,Entry>();
 let nextId=0;
 for(let step=0;step<15000;step++){
  const choice=next()%100;
  if(choice<38||items.size===0){
   const id=nextId++;
   const entry={id,sequence:id,speed:(next()%51)-25};
   heap.push(entry);items.set(id,entry);
  }else if(choice<63){
   const entries=[...items.values()];
   const entry=entries[next()%entries.length];
   assert.equal(heap.remove(entry),true,'cancellation step='+step);
   items.delete(entry.id);
   assert.equal(heap.remove(entry),false,'duplicate cancel step='+step);
  }else if(choice<86){
   const entries=[...items.values()];
   const entry=entries[next()%entries.length];
   assert.equal(heap.remove(entry),true,'revision remove step='+step);
   entry.speed=(next()%51)-25;
   heap.push(entry);
  }else{
   const winner=expected(items)!;
   assert.strictEqual(heap.pop(),winner,'highest priority step='+step);
   items.delete(winner.id);
  }
  assert.equal(heap.size,items.size,'heap size step='+step);
  assert.strictEqual(heap.peek(),expected(items),'oracle priority step='+step);
 }
 while(items.size){
  const winner=expected(items)!;
  assert.strictEqual(heap.pop(),winner);
  items.delete(winner.id);
 }
 assert.equal(heap.pop(),undefined);
 assert.equal(heap.peek(),undefined);
 assert.equal(heap.size,0);
});

test('clear releases positional index and a previously removed entry can be reused',()=>{
 const heap=new BinaryHeap<Entry>(above);
 const a={id:1,sequence:1,speed:2},b={id:2,sequence:2,speed:5};
 heap.push(a);heap.push(b);
 assert.throws(()=>heap.push(a),/Duplicate operation heap entry/);
 heap.clear();
 assert.equal(heap.size,0);
 assert.equal(heap.remove(a),false);
 heap.push(a);heap.push(b);
 assert.strictEqual(heap.pop(),b);
 assert.strictEqual(heap.pop(),a);
 assert.equal(heap.remove(b),false);
});
