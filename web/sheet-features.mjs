/**
 * Pure UI presentation utilities. Linked properties are display references,
 * not Engine dependency-graph nodes or calculated variables.
 *
 * Template syntax: {{propertyId.fieldId}}. The linked property's identity
 * is the authority for whether a field may be displayed.
 */
export const FEATURES=Object.freeze({
 text:{label:'Text',help:'A configurable text block. Write ordinary text and insert linked property values with {{property.field}}.'},
 bar:{label:'Progress bar',help:'Displays a visual ratio from two linked numeric fields, such as Health and Maximum Health.'},
 tooltip:{label:'Tooltip',help:'Shows supplementary information when the UI element is hovered or focused.'},
 expand:{label:'Expandable information',help:'Adds a click-to-expand section with extra details from linked properties.'},
 button:{label:'Button',help:'Adds an interactive button. It can run a configured character action, or expand the card.'}
});
const ident=v=>typeof v==='string'&&v.length>0&&v.length<=256;
export function linkedProperties(spec){
 const raw=spec?.props?.linkedProperties;
 if(!Array.isArray(raw))return [];
 return [...new Set(raw.filter(ident))];
}
export function elementFeatures(spec){
 const raw=spec?.props?.features;
 return Array.isArray(raw)?[...new Set(raw.filter(x=>Object.hasOwn(FEATURES,x)))]:[];
}
export function fieldSuggestions(engine,propertyIds){
 const ids=[...new Set(propertyIds)];
 const suggestions=[];
 for(const id of ids){
  if(!engine.hasProperty(id))continue;
  const property=engine.require(id);
  for(const field of Object.keys(property.fields)){
   suggestions.push({path:id+'.'+field,label:(property.name??id)+' / '+field,
    value:engine.read(id+'.'+field)});
  }
 }
 return suggestions;
}
export function interpolate(template,engine,propertyIds){
 const allowed=new Set(propertyIds);
 return String(template??'').replace(/\{\{([^{}]+)\}\}/g,(_,raw)=>{
  const name=raw.trim(),i=name.lastIndexOf('.');
  if(i<=0||i===name.length-1||!allowed.has(name.slice(0,i)))return '—';
  const id=name.slice(0,i),field=name.slice(i+1);
  if(!engine.hasProperty(id)||!Object.hasOwn(engine.require(id).fields,field))return '—';
  const value=engine.read(id+'.'+field);
  if(value===null||value===undefined)return '—';
  return typeof value==='object'?JSON.stringify(value):String(value);
 });
}
export function valueForLinkedPath(path,engine,propertyIds){
 if(!ident(path))return undefined;
 const idx=path.lastIndexOf('.');
 if(idx<=0||!propertyIds.includes(path.slice(0,idx)))return undefined;
 const id=path.slice(0,idx),field=path.slice(idx+1);
 if(!engine.hasProperty(id)||!Object.hasOwn(engine.require(id).fields,field))return undefined;
 return engine.read(path);
}
export function addFeature(spec,feature){
 if(!Object.hasOwn(FEATURES,feature))throw Error('Unsupported UI feature '+feature);
 const result=structuredClone(spec),props=result.props??{};
 const features=elementFeatures(result);
 if(!features.includes(feature))features.push(feature);
 result.props={...props,features};
 return result;
}
export function removeFeature(spec,feature){
 const result=structuredClone(spec),props=result.props??{};
 result.props={...props,features:elementFeatures(result).filter(x=>x!==feature)};
 return result;
}
/** Display comparison is precise for structured JSON, but O(1) for scalars. */
export function sameDisplayValue(a,b){
 if(Object.is(a,b))return true;
 if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return false;
 if(Array.isArray(a)!==Array.isArray(b))return false;
 if(Array.isArray(a))return a.length===b.length&&a.every((v,i)=>sameDisplayValue(v,b[i]));
 const keys=Object.keys(a),otherKeys=Object.keys(b);
 return keys.length===otherKeys.length&&keys.every(key=>
  Object.hasOwn(b,key)&&sameDisplayValue(a[key],b[key]));
}
/** Return only actual value transitions, not recalculations or redundant writes. */
export function isChangedValue(change){
 return change?.kind==='value'&&!sameDisplayValue(change.old,change.value);
}
