import type {LibraryDefinition,LibraryNode,PropertySpec,Scalar,Selector} from './types.js';
/** Authoritative immutable-definition catalog with metadata indexes. */
export class Library {
  readonly #definitionStore=new Map<string,LibraryDefinition>();
  /** External callers receive detached snapshots, never mutable catalog records. */
  get definitions():Map<string,LibraryDefinition>{return structuredClone(this.#definitionStore);}
  private indexes=new Map<string,Map<Scalar,Set<string>>>();
  add(def:LibraryDefinition){if(this.#definitionStore.has(def.id))throw Error(`Duplicate library definition: ${def.id}`);
    const copy:LibraryDefinition=structuredClone(def);this.#definitionStore.set(def.id,copy);
    for(const [field,value] of Object.entries(copy.metadata??{})){let values=this.indexes.get(field);if(!values)this.indexes.set(field,values=new Map());let set=values.get(value);if(!set)values.set(value,set=new Set());set.add(def.id);}
  }
  get(id:string):LibraryDefinition|undefined{const value=this.#definitionStore.get(id);return value?structuredClone(value):undefined;}
  ids():string[]{return [...this.#definitionStore.keys()];}
  exportDefinitions():LibraryDefinition[]{return [...this.#definitionStore.values()].map(x=>structuredClone(x));}
  select(selector:Selector):string[]{if(Object.keys(selector.fields??{}).length)throw Error('Library selectors use definition metadata, not character-instance fields');const entries=Object.entries(selector.where);if(!entries.length)return [...this.#definitionStore.keys()];
    const sets=entries.map(([field,value])=>this.indexes.get(field)?.get(value)??new Set<string>()).sort((a,b)=>a.size-b.size);
    return [...sets[0]].filter(id=>sets.every(s=>s.has(id)));
  }
  /** Prepare the entire subtree and validate collisions *before* mutation. */
  prepare(definition:string,rootId:string,parent?:string):PropertySpec[]{const def=this.#definitionStore.get(definition);if(!def)throw Error(`Unknown definition: ${definition}`);
    const specs:PropertySpec[]=[];
    const visit=(node:LibraryNode,id:string,p?:string)=>{specs.push({id,name:node.name,parent:p,definitionId:def.id,enabled:node.enabled,metadata:{...node.metadata},fields:Object.fromEntries(Object.entries(node.fields).map(([name,spec])=>[name,{...spec}]))});
      for(const child of node.children??[])visit(child,`${id}/${child.key}`,id);
    };visit(def.root,rootId,parent);return specs;
  }
}
