/** Validate untrusted declarative rules ONCE when installed, not on every calculation. */
import type {Expr,Effect,FieldType,Json} from './types.js';

const arity:Readonly<Record<string,readonly [number,number]>>={
  add:[0,Infinity],mul:[0,Infinity],min:[1,Infinity],max:[1,Infinity],
  and:[0,Infinity],or:[0,Infinity],concat:[0,Infinity],coalesce:[1,Infinity],
  sub:[2,2],div:[2,2],eq:[2,2],ne:[2,2],lt:[2,2],lte:[2,2],gt:[2,2],gte:[2,2],
  floor:[1,1],ceil:[1,1],abs:[1,1],neg:[1,1],not:[1,1],if:[3,3]
};
const has=(object:object,name:string)=>Object.prototype.hasOwnProperty.call(object,name);
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const nonempty=(value:unknown):value is string=>typeof value==='string'&&value.length>0;

export function validateJson(value:unknown,label='JSON',maxNodes=100000):asserts value is Json {
  const seen=new Set<object>(),pending=[value];let nodes=0;
  while(pending.length){const item=pending.pop();if(++nodes>maxNodes)throw Error(`${label} exceeds JSON size limit`);
    if(item===null||typeof item==='string'||typeof item==='boolean')continue;
    if(typeof item==='number'&&Number.isFinite(item))continue;
    if(!item||typeof item!=='object')throw Error(`${label} contains non-JSON data`);
    if(seen.has(item))throw Error(`${label} has a cycle or repeated object reference`);
    seen.add(item);
    if(Array.isArray(item)){pending.push(...item);continue;}
    const prototype=Object.getPrototypeOf(item);
    if(prototype!==Object.prototype&&prototype!==null)throw Error(`${label} has an unsupported object prototype`);
    for(const key of Object.keys(item)){if(key==='__proto__'||key==='constructor'||key==='prototype')throw Error(`${label} has unsafe key`);pending.push((item as Record<string,unknown>)[key]);}
  }
}

/** Reject unknown operations, malformed references, and excessive nesting before indexing. */
export function validateExpr(value:unknown):asserts value is Expr {
  const stack:[unknown,number][]=[[value,0]];let nodes=0;
  while(stack.length){const [node,depth]=stack.pop()!;
    if(++nodes>4096||depth>128)throw Error('Expression exceeds complexity limit');
    if(!object(node))throw Error('Expression must be an object');
    const kinds=['const','ref','payload','actor','self','source','target','selection','op'].filter(k=>has(node,k));
    if(kinds.length!==1)throw Error('Expression needs exactly one expression kind');
    switch(kinds[0]){
      case'const':validateJson(node.const,'Expression constant');break;
      case'selection':{const q=node.selection;if(!object(q)||!nonempty(q.slot)||(q.index!==undefined&&(!Number.isSafeInteger(q.index)||(q.index as number)<0)))throw Error('Invalid selected target reference');break;}
      case'actor':if(node.actor!=='source'&&node.actor!=='target')throw Error('Invalid actor reference');break;
      case'ref':case'payload':case'self':case'source':case'target':
        if(!nonempty(node[kinds[0]]))throw Error(`Invalid ${kinds[0]} reference`);break;
      case'op':{
        const bounds=arity[String(node.op)];if(!bounds)throw Error(`Unknown expression operator: ${String(node.op)}`);
        if(!Array.isArray(node.args)||node.args.length<bounds[0]||node.args.length>bounds[1])throw Error(`Invalid arity for ${String(node.op)}`);
        for(const arg of node.args)stack.push([arg,depth+1]);break;
      }
    }
  }
}

export function validatePayload(payload:unknown,schema?:Record<string,FieldType>):asserts payload is Record<string,Json>{
  if(!object(payload))throw Error('Operation payload must be an object');
  validateJson(payload,'Operation payload');
  if(!schema)return;
  for(const [field,type] of Object.entries(schema)){
    if(!has(payload,field))throw Error(`Missing operation payload field: ${field}`);
    const value=payload[field];
    if(type!=='json'&&value!==null&&typeof value!==type)throw Error(`Invalid payload type for ${field}: expected ${type}`);
    if(!['number','string','boolean','json'].includes(type))throw Error(`Unknown payload type ${type}`);
  }
}

export function validateEffects(effects:unknown,depth=0):asserts effects is Effect[]{
  if(depth>32||!Array.isArray(effects)||effects.length>4096)throw Error('Invalid effect list');
  for(const effect of effects){
    if(!object(effect))throw Error('Effect must be an object');
    switch(effect.kind){
      case'payloadSet':if(!nonempty(effect.key))throw Error('PayloadSet needs a key');validateExpr(effect.value);break;
      case'fieldSet':case'fieldAdd':validateExpr(effect.path);validateExpr(effect.value);if(effect.actor!==undefined&&effect.actor!=='source'&&effect.actor!=='target')throw Error('Invalid effect actor');break;
      case'activate':validateExpr(effect.property);if(typeof effect.active!=='boolean'||(effect.actor!==undefined&&effect.actor!=='source'&&effect.actor!=='target'))throw Error('Invalid activation effect');break;
      case'submit':{
        if(!nonempty(effect.definition))throw Error('Submission needs a definition');
        validateExpr(effect.source);validateExpr(effect.target);validateExpr(effect.speed);
        if(!object(effect.payload))throw Error('Submission needs a payload');
        for(const x of Object.values(effect.payload))validateExpr(x);
        break;
      }
      case'submitTargets':{
        if(!nonempty(effect.definition)||!object(effect.targets)||!object(effect.payload))throw Error('Invalid multi-target submission');
        validateExpr(effect.source);validateExpr(effect.speed);
        for(const entries of Object.values(effect.targets)){if(!Array.isArray(entries))throw Error('Submission targets must be arrays');for(const value of entries)validateExpr(value);}
        for(const value of Object.values(effect.payload))validateExpr(value);break;
      }
      case'decision':{
        if(!nonempty(effect.prompt)||!Array.isArray(effect.choices)||!effect.choices.length||!effect.choices.every(nonempty)||new Set(effect.choices).size!==effect.choices.length)throw Error('Invalid decision choices');
        if(!object(effect.onChoice))throw Error('Invalid decision effects');
        for(const c of effect.choices){if(!has(effect.onChoice,c))throw Error(`Missing decision branch: ${c}`);validateEffects(effect.onChoice[c],depth+1);}
        break;
      }
      case'applyCondition':{
        if(!nonempty(effect.definition))throw Error('Condition effect needs a definition');
        validateExpr(effect.id);
        if(effect.source!==undefined)validateExpr(effect.source);
        if(effect.actor!==undefined&&effect.actor!=='source'&&effect.actor!=='target')throw Error('Invalid condition actor');
        break;
      }
      case'tickConditions':{
        validateExpr(effect.event);
        if(effect.actor!==undefined&&effect.actor!=='source'&&effect.actor!=='target')throw Error('Invalid condition clock actor');
        break;
      }
      case'cancel':break;
      default:throw Error(`Unknown operation effect: ${String(effect.kind)}`);
    }
  }
}
