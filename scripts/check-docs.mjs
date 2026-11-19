import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
const root=process.cwd();
const read=(p)=>readFileSync(resolve(root,p),'utf8');
const errors=[];
const docs=['README.md','docs/API.md','docs/CONTRIBUTING.md','docs/MERGING.md','docs/OPERATIONS.md','docs/REQUIREMENTS.md','docs/VISUAL.md'];
for(const file of docs) {
  if(!existsSync(resolve(root,file))) {errors.push('Missing '+file);continue;}
  const source=read(file);
  for(const m of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)){
    const link=m[1].trim().split('#')[0].split('?')[0];
    if(!link||/^(https?:|mailto:|\/\/)/.test(link))continue;
    if(!existsSync(resolve(root,dirname(file),decodeURIComponent(link))))errors.push(file+': broken link '+link);
  }
}
const methods={
'src/engine.ts':['addMany','setFormula','addModifier','registerEventHandler','registerOperationDefinition','registerHandler','handlerPlan','beginOperation','sealOperation','submit','reviseOperation','run','decide','retryOperation','exportCharacter','exportSession','exportGame','restoreSession','fromGame','choose','coordinate','attachOperationQueue','registerMergeGroup','addMergeContribution','removeMergeContribution','registerCondition','applyCondition','removeCondition','setConditionActive','advanceConditions'],
'src/encounter.ts':['addCharacter','join','registerAction','eligible','begin','seal','submit','submitFromCharacter','registerQueueFilter','unregisterQueueFilter','listQueueFilters','run','decide','exportSession','restoreSession'],
'src/presentation.ts':['view','addElement','moveElement','removeElement','dispatch','exportLayout','dispose'],
'src/visual.ts':['sync','view','press','reset','snapshot','restore','animated','takeDirty','dispose'],
'src/library.ts':['prepare','select','add']
};
const api=existsSync(resolve(root,'docs/API.md'))?read('docs/API.md'):'';
for(const [file,names] of Object.entries(methods)){
 if(!existsSync(resolve(root,file))){errors.push('Missing '+file);continue;}
 const source=read(file);
 for(const name of names){
  if(!new RegExp('\\b'+name+'(?:<[^>]+>)?\\s*\\(').test(source))errors.push(file+': missing method '+name);
  if(!api.includes(name))errors.push('docs/API.md: undocumented method '+name);
 }
}
if(errors.length){for(const error of errors)console.error('DOCS ERROR:',error);process.exitCode=1;}
else console.log('Documentation links and core API method coverage OK');
