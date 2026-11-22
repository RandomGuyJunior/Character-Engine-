/**
 * Local account prototype: owned game libraries, indexed content choices,
 * friend requests, and server-enforced character sharing.
 *
 * This routes through the existing atomic JSON-store lock and session parser.
 * Do not expose the local development service to the public internet.
 */
import {randomUUID} from 'node:crypto';
import {Engine} from '../dist/src/engine.js';
import {Presentation} from '../dist/src/presentation.js';
import {
  hashToken,newLink,invalid,missing,conflict,checkRevision,safeIdentifier,
  safeDescription,safeTitle,byUsername,byFriendCode,friendCode,byId,areFriends,locateCharacter,
  locateLibrary,characterRole,publicCharacter,librarySummary,libraryView,
  canReadLibrary,validateContentEntry,makeContentCache,validChoiceRule,
  conditionSatisfied,choiceKey,optionsForRule,installLibraryContent
} from './community-model.mjs';

const visibility = new Set(['private','public','link']);
const characterVisibility = new Set(['private','friends','link']);
const view = (db, id) => locateLibrary(db, id);
const safeUser = user => ({id:user.id,username:user.username});
const owned = (db, userId, id) => {
  const owner = byId(db,userId);
  const library = (owner?.libraries ?? []).find(x=>x.id===id);
  if (!library) missing();
  return {owner,library};
};
const emptySheet = id => ({
  id:'sheet_'+id,version:1,tabs:[{id:'overview',title:'Overview',elements:[]}],elements:[]
});
function canUseCharacterLibrary(db, record) {
  if (!record.libraryId) return null;
  const result = locateLibrary(db,record.libraryId);
  if (!result) return null;
  const {owner,library}=result;
  if (owner.id===record.ownerId || library.visibility==='public' ||
      (library.visibility==='link' && record.libraryProof &&
       library.linkHash === record.libraryProof)) return library;
  return null;
}
function ruleIsAvailable(rule, engine, record) {
  const key=choiceKey(rule,engine);
  if (!key) return null;
  if ((record.completedChoices??[]).includes(key) &&
      !(rule.repeatable && rule.trigger.kind==='action')) return null;
  if (rule.trigger.kind==='action' &&
      !(record.pendingChoices??[]).includes(rule.id)) return null;
  if (rule.trigger.kind==='condition' && !conditionSatisfied(engine,rule.trigger)) return null;
  return key;
}
function offerRule(cache, rule, engine, record) {
  const key=ruleIsAvailable(rule,engine,record);
  if (!key) return null;
  const options=optionsForRule(cache,rule);
  if (options.length < rule.count) return null;
  return {rule:structuredClone(rule),options,key};
}
function applyDefinitionSet(engine,presentation,lib,cache,rule,ids,instanceIds,record,key) {
  const options=new Set(optionsForRule(cache,rule).map(x=>x.id));
  if (!Array.isArray(ids) || ids.length!==rule.count ||
      new Set(ids).size!==ids.length || ids.some(id=>!options.has(id))) {
    invalid('Selection is not in the offered library choices');
  }
  if (!Array.isArray(instanceIds) || instanceIds.length!==ids.length ||
      new Set(instanceIds).size!==instanceIds.length) invalid('Invalid instance identifiers');
  const granted=[];
  for(let i=0;i<ids.length;i++){
    const entry=cache.entries.get(ids[i]);
    if (!entry) invalid('Unknown choice content');
    safeIdentifier(instanceIds[i]);
    granted.push(...installLibraryContent(engine,presentation,entry,lib,instanceIds[i]));
  }
  const completed=new Set(record.completedChoices??[]);
  if (key && !(rule.repeatable && rule.trigger.kind==='action')) completed.add(key);
  if (completed.size>10000) invalid('Choice history limit reached');
  record.completedChoices=[...completed];
  record.pendingChoices=(record.pendingChoices??[]).filter(id=>id!==rule.id);
  return granted;
}
export function createCommunityApi({load,save,queue,fromBody,json,error}) {
  const contentCaches=makeContentCache();
  const forbidden=(res,message='Not permitted')=>error(res,403,message);
  const respond=(res,status,body)=>{json(res,status,body);return true;};
  const ownerCharacter=(db,user,id)=>{
    const owner=byId(db,user.id);
    const character=(owner?.characters??[]).find(x=>x.id===id);
    if(!character) missing();
    return {owner,character};
  };
  async function updateLibrary(req,res,user,id,mutate) {
    const body=await fromBody(req);
    return queue(async()=>{
      const db=await load();
      const {owner,library}=owned(db,user.id,id);
      checkRevision(library,body.revision);
      const output=await mutate({body,db,owner,library});
      library.revision++;
      contentCaches.invalidate(library.id);
      await save(db);
      return respond(res,200,{library:libraryView(owner,library,owner),...output});
    });
  }
  async function updateCharacter(req,res,user,id,mutate) {
    const body=await fromBody(req);
    return queue(async()=>{
      const db=await load();
      const found=locateCharacter(db,id);
      if(!found) missing();
      const {owner,character}=found;
      const role=characterRole(user,owner,character);
      if(role!=='owner' && role!=='play') return forbidden(res);
      checkRevision(character,body.revision);
      const output=await mutate({body,db,owner,character,role});
      character.revision++;
      await save(db);
      return respond(res,200,{character:publicCharacter(character,role),...output});
    });
  }
  const roleFor=(db,user,id)=>{
    const found=locateCharacter(db,id);
    if(!found) missing();
    const role=characterRole(user,found.owner,found.character);
    if(!role) missing();
    return {...found,role};
  };
  function friendStatus(db,user){
    const friends=(user.friends??[]).map(id=>byId(db,id)).filter(Boolean).map(safeUser);
    const incoming=(user.friendRequests??[]).map(id=>byId(db,id)).filter(Boolean).map(safeUser);
    const outgoing=db.users.filter(u=>(u.friendRequests??[]).includes(user.id)).map(safeUser);
    return {code:friendCode(user),friends,incoming,outgoing};
  }
  function choices(db,character) {
    const library=canUseCharacterLibrary(db,character);
    if(!library) return [];
    const cache=contentCaches.get(library);
    const engine=Engine.fromGame(character.game);
    return (library.choices??[])
      .map(rule=>offerRule(cache,rule,engine,character)).filter(Boolean);
  }
  /** Re-evaluate automatic rule predicates after a character edit, atomically. */
  function applyAutomaticConditions(db,original,engine,presentation) {
    const library=canUseCharacterLibrary(db,original);
    if(!library) return {...original};
    const cache=contentCaches.get(library);
    const record=structuredClone(original);
    for(const rule of library.choices??[]){
      if(!rule.automatic || rule.trigger.kind!=='condition') continue;
      const offer=offerRule(cache,rule,engine,record);
      if(!offer) continue;
      const ids=offer.options.slice(0,rule.count).map(x=>x.id);
      applyDefinitionSet(engine,presentation,library,cache,rule,ids,
        ids.map(()=> 'learned_'+randomUUID().replaceAll('-','')),record,offer.key);
    }
    return record;
  }
  /** Return a new starting sheet and game without modifying the game library. */
  function characterFromLibrary(db,owner,body,id,name) {
    if(!body.libraryId && !body.libraryToken) return null;
    let library;
    let libraryOwner;
    let proof;
    if(body.libraryToken){
      if(typeof body.libraryToken!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(body.libraryToken)) {
        invalid('Invalid library link');
      }
      const candidates=db.users.flatMap(u=>(u.libraries??[])
        .filter(l=>l.visibility==='link'&&l.linkHash===hashToken(body.libraryToken))
        .map(l=>({owner:u,library:l})));
      if(candidates.length!==1) missing();
      ({owner:libraryOwner,library}=candidates[0]);
      proof=hashToken(body.libraryToken);
    } else {
      const found=locateLibrary(db,body.libraryId);
      if(!found || !canReadLibrary(owner,found.owner,found.library)) missing();
      ({owner:libraryOwner,library}=found);
    }
    if(!library.template) invalid('This game library has no character template');
    // Template content is a snapshot: a new Engine and sheet are created for
    // each player. No mutations to the owner's source character are possible.
    const engine=Engine.fromGame(structuredClone(library.template.game));
    const templateSheet=structuredClone(library.template.sheet);
    templateSheet.id='sheet_'+id;
    const presentation=new Presentation(engine,templateSheet,{id:'studio',tokens:{}});
    const sheet=presentation.exportLayout();
    const initial = {
      id,name,revision:1,game:engine.exportGame(),sheet,
      ...(library.template.containerConfig
        ? {containerConfig:structuredClone(library.template.containerConfig)}:{}),
      libraryId:library.id,libraryOwnerId:libraryOwner.id,ownerId:owner.id,
      ...(proof?{libraryProof:proof}:{})
    };
    // Conditions that are already satisfied by the template should grant
    // their automatic starting content on character creation, not only after
    // the player's first manual edit.
    const configured = applyAutomaticConditions(db, initial, engine, presentation);
    const ready={...configured,game:engine.exportGame(),sheet:presentation.exportLayout()};
    presentation.dispose();
    return ready;
  }
  async function handle(req,res,pathname,user,db){
    // Public and link-only readers are intentionally handled before the login gate.
    if(req.method==='GET'&&pathname==='/api/libraries/public'){
      const q=new URL(req.url,'http://localhost').searchParams.get('q')?.toLowerCase()??'';
      const out=[];
      for(const owner of db.users){
        for(const library of owner.libraries??[]){
          if(library.visibility!=='public') continue;
          const summary=librarySummary(owner,library);
          if(q && !(summary.name+' '+summary.description+' '+summary.owner).toLowerCase().includes(q)) continue;
          out.push(summary);
          if(out.length>=200) break;
        }
        if(out.length>=200) break;
      }
      return respond(res,200,{libraries:out});
    }
    const linkedContent=/^\/api\/shared\/libraries\/([A-Za-z0-9_-]{43})\/content$/.exec(pathname);
    if(req.method==='GET' && linkedContent){
      const tokenHash=hashToken(linkedContent[1]);
      for(const owner of db.users) for(const library of owner.libraries??[]){
        if(library.visibility==='link' && library.linkHash===tokenHash){
          const search=new URL(req.url,'http://localhost').searchParams.get('tags')??'';
          const tags=search.split(',').map(tag=>tag.trim()).filter(Boolean);
          return respond(res,200,{
            content:contentCaches.get(library).catalog.searchByTags(tags,100)
          });
        }
      }
      missing();
    }
    const libraryLink=/^\/api\/shared\/libraries\/([A-Za-z0-9_-]{43})$/.exec(pathname);
    if(req.method==='GET'&&libraryLink){
      const token=libraryLink[1],hash=hashToken(token);
      for(const owner of db.users) for(const library of owner.libraries??[]){
        if(library.visibility==='link' && library.linkHash===hash){
          return respond(res,200,{library:libraryView(owner,library,user)});
        }
      }
      missing();
    }
    const characterLink=/^\/api\/shared\/characters\/([A-Za-z0-9_-]{43})$/.exec(pathname);
    if(req.method==='GET'&&characterLink){
      const hash=hashToken(characterLink[1]);
      for(const owner of db.users) for(const character of owner.characters??[]){
        if(character.sharing?.visibility==='link' && character.sharing.linkHash===hash){
          return respond(res,200,{character:publicCharacter(character,'look'),
            owner:safeUser(owner)});
        }
      }
      missing();
    }
    if(!user) return false;
    if(req.method==='GET'&&pathname==='/api/friends'){
      return respond(res,200,friendStatus(db,user));
    }
    if(req.method==='GET'&&pathname==='/api/friends/search'){
      const query=new URL(req.url,'http://localhost').searchParams.get('q')?.trim().toLowerCase()??'';
      if(query.length<2 || query.length>64 || !/^[a-z0-9_.-]+$/.test(query)) {
        invalid('Enter at least two username characters to search');
      }
      const matches=[];
      for(const candidate of db.users){
        if(candidate.id===user.id ||
            areFriends(user,candidate) ||
            !candidate.username.includes(query)) continue;
        matches.push({username:candidate.username});
        if(matches.length>=15)break;
      }
      return respond(res,200,{users:matches});
    }
    if(req.method==='POST'&&pathname==='/api/friends/requests'){
      const body=await fromBody(req);
      return queue(async()=>{
        const fresh=await load(),sender=byId(fresh,user.id);
        const target=body.code ? byFriendCode(fresh,body.code) : byUsername(fresh,body.username);
        if(!target || target.id===sender.id) invalid('Choose another existing username');
        if(areFriends(sender,target)) invalid('Already friends');
        const incoming=target.friendRequests??(target.friendRequests=[]);
        if(incoming.length>=200) invalid('Friend request limit reached');
        if(!incoming.includes(sender.id)) incoming.push(sender.id);
        await save(fresh);
        return respond(res,200,friendStatus(fresh,sender));
      });
    }
    const friendRequest=/^\/api\/friends\/requests\/([\w-]{1,128})\/(accept|decline)$/.exec(pathname);
    if(req.method==='POST'&&friendRequest){
      return queue(async()=>{
        const fresh=await load(),receiver=byId(fresh,user.id);
        const sender=byId(fresh,friendRequest[1]);
        if(!sender || !(receiver.friendRequests??[]).includes(sender.id)) missing();
        receiver.friendRequests=receiver.friendRequests.filter(id=>id!==sender.id);
        if(friendRequest[2]==='accept'){
          for(const [a,b] of [[sender,receiver],[receiver,sender]]){
            const friends=a.friends??(a.friends=[]);
            if(friends.length>=200) invalid('Friend limit reached');
            if(!friends.includes(b.id)) friends.push(b.id);
          }
        }
        await save(fresh);
        return respond(res,200,friendStatus(fresh,receiver));
      });
    }
    const friendRemove=/^\/api\/friends\/([\w-]{1,128})$/.exec(pathname);
    if(req.method==='DELETE'&&friendRemove){
      return queue(async()=>{
        const fresh=await load(),left=byId(fresh,user.id),right=byId(fresh,friendRemove[1]);
        if(!right || !areFriends(left,right)) missing();
        left.friends=left.friends.filter(x=>x!==right.id);
        right.friends=right.friends.filter(x=>x!==left.id);
        await save(fresh);
        return respond(res,200,friendStatus(fresh,left));
      });
    }
    if(req.method==='GET'&&pathname==='/api/libraries'){
      return respond(res,200,{libraries:(user.libraries??[]).map(l=>librarySummary(user,l))});
    }
    if(req.method==='POST'&&pathname==='/api/libraries'){
      const body=await fromBody(req);
      return queue(async()=>{
        const fresh=await load(),owner=byId(fresh,user.id);
        const libraries=owner.libraries??(owner.libraries=[]);
        if(libraries.length>=128) invalid('Game library limit reached');
        const library={id:randomUUID(),name:safeTitle(body.name),
          description:safeDescription(body.description??''),visibility:'private',
          revision:1,template:null,content:[],choices:[]};
        libraries.push(library);
        await save(fresh);
        return respond(res,201,{library:libraryView(owner,library,owner)});
      });
    }
    const libraryRoute=/^\/api\/libraries\/([\w-]{1,128})$/.exec(pathname);
    if(libraryRoute){
      const found=view(db,libraryRoute[1]);
      if(!found || !canReadLibrary(user,found.owner,found.library)) missing();
      if(req.method==='GET') return respond(res,200,{library:libraryView(found.owner,found.library,user)});
      if(req.method==='PATCH'){
        if(found.owner.id!==user.id) return forbidden(res);
        return updateLibrary(req,res,user,libraryRoute[1],({body,library})=>{
          if(body.name!==undefined) library.name=safeTitle(body.name);
          if(body.description!==undefined) library.description=safeDescription(body.description);
          if(body.visibility!==undefined){
            if(!visibility.has(body.visibility)) invalid('Invalid library visibility');
            library.visibility=body.visibility;
            if(body.visibility!=='link') delete library.linkHash;
          }
        });
      }
      if(req.method==='DELETE'){
        if(found.owner.id!==user.id) return forbidden(res);
        return updateLibrary(req,res,user,libraryRoute[1],({body,owner,library})=>{
          // Existing characters keep their template snapshot, but no longer
          // have access to this library's choice catalog after deletion.
          owner.libraries.splice(owner.libraries.indexOf(library),1);
        });
      }
    }
    const templateRoute=/^\/api\/libraries\/([\w-]{1,128})\/template$/.exec(pathname);
    if(req.method==='PUT'&&templateRoute){
      return updateLibrary(req,res,user,templateRoute[1],({body,owner,library})=>{
        if(body.clear===true){library.template=null;return;}
        const character=(owner.characters??[]).find(c=>c.id===body.characterId);
        if(!character) missing();
        const engine=Engine.fromGame(character.game);
        const presentation=new Presentation(engine,character.sheet,{id:'studio',tokens:{}});
        library.template={game:engine.exportGame(),sheet:presentation.exportLayout(),
          ...(character.containerConfig
            ? {containerConfig:structuredClone(character.containerConfig)}:{})};
        presentation.dispose();
      });
    }
    const libraryShare=/^\/api\/libraries\/([\w-]{1,128})\/link$/.exec(pathname);
    if(req.method==='POST'&&libraryShare){
      return updateLibrary(req,res,user,libraryShare[1],({library})=>{
        const token=newLink();
        library.visibility='link';library.linkHash=hashToken(token);
        return {url:'/?library='+encodeURIComponent(token)};
      });
    }
    const contentList=/^\/api\/libraries\/([\w-]{1,128})\/content$/.exec(pathname);
    if(contentList){
      const found=view(db,contentList[1]);
      if(!found || !canReadLibrary(user,found.owner,found.library)) missing();
      if(req.method==='GET'){
        const search=new URL(req.url,'http://localhost').searchParams.get('tags')??'';
        const tags=search.split(',').map(s=>s.trim()).filter(Boolean);
        return respond(res,200,{content:contentCaches.get(found.library).catalog.searchByTags(tags,100)});
      }
      if(req.method==='POST'){
        if(found.owner.id!==user.id) return forbidden(res);
        return updateLibrary(req,res,user,contentList[1],({body,library})=>{
          const entry=validateContentEntry(body.entry);
          if(library.content.length>=1000) invalid('Library content limit reached');
          if(library.content.some(x=>x.definition.id===entry.definition.id)) {
            invalid('Duplicate library content ID');
          }
          library.content.push(entry);
        });
      }
    }
    const contentItem=/^\/api\/libraries\/([\w-]{1,128})\/content\/([A-Za-z0-9_.:-]{1,128})$/.exec(pathname);
    if(contentItem){
      const found=view(db,contentItem[1]);
      if(!found || !canReadLibrary(user,found.owner,found.library)) missing();
      const item=found.library.content.find(x=>x.definition.id===contentItem[2]);
      if(!item) missing();
      if(req.method==='GET'){
        return respond(res,200,{entry:structuredClone(item)});
      }
      if(found.owner.id!==user.id) return forbidden(res);
      if(req.method==='PUT'){
        return updateLibrary(req,res,user,contentItem[1],({body,library})=>{
          const entry=validateContentEntry(body.entry);
          if(entry.definition.id!==contentItem[2]) invalid('Cannot rename content ID');
          library.content[library.content.findIndex(x=>x.definition.id===contentItem[2])]=entry;
        });
      }
      if(req.method==='DELETE'){
        return updateLibrary(req,res,user,contentItem[1],({library})=>{
          library.content=library.content.filter(x=>x.definition.id!==contentItem[2]);
        });
      }
    }
    const choiceList=/^\/api\/libraries\/([\w-]{1,128})\/choices$/.exec(pathname);
    if(choiceList && req.method==='POST'){
      const found=view(db,choiceList[1]);
      if(!found || found.owner.id!==user.id) return forbidden(res);
      return updateLibrary(req,res,user,choiceList[1],({body,library})=>{
        const rule=validChoiceRule(body.rule);
        const existing=library.choices.findIndex(x=>x.id===rule.id);
        if(existing>=0) library.choices[existing]=rule;
        else{
          if(library.choices.length>=128) invalid('Choice rule limit reached');
          library.choices.push(rule);
        }
      });
    }
    const choiceDelete=/^\/api\/libraries\/([\w-]{1,128})\/choices\/([A-Za-z0-9_.:-]{1,128})$/.exec(pathname);
    if(choiceDelete && req.method==='DELETE'){
      const found=view(db,choiceDelete[1]);
      if(!found || found.owner.id!==user.id) return forbidden(res);
      return updateLibrary(req,res,user,choiceDelete[1],({library})=>{
        if(!library.choices.some(x=>x.id===choiceDelete[2])) missing();
        library.choices=library.choices.filter(x=>x.id!==choiceDelete[2]);
      });
    }
    if(req.method==='GET'&&pathname==='/api/characters/friends'){
      const characters=[];
      for(const owner of db.users){
        if(!areFriends(user,owner)) continue;
        for(const character of owner.characters??[]){
          const permission=characterRole(user,owner,character);
          if(permission) characters.push({id:character.id,name:character.name,
            revision:character.revision,owner:owner.username,permission});
        }
      }
      return respond(res,200,{characters:characters.slice(0,1000)});
    }
    const sharing=/^\/api\/characters\/([\w-]{1,128})\/sharing$/.exec(pathname);
    if(sharing && req.method==='POST'){
      const found=locateCharacter(db,sharing[1]);
      if(!found || found.owner.id!==user.id) return forbidden(res);
      return updateCharacter(req,res,user,sharing[1],({body,character})=>{
        if(!characterVisibility.has(body.visibility)) invalid('Invalid character visibility');
        const shared=character.sharing??(character.sharing={grants:[]});
        shared.visibility=body.visibility;
        if(body.visibility==='link'){
          const token=newLink();
          shared.linkHash=hashToken(token);
          return {url:'/?share='+encodeURIComponent(token)};
        }
        delete shared.linkHash;
      });
    }
    const grants=/^\/api\/characters\/([\w-]{1,128})\/grants$/.exec(pathname);
    if(grants && req.method==='POST'){
      const found=locateCharacter(db,grants[1]);
      if(!found || found.owner.id!==user.id) return forbidden(res);
      return updateCharacter(req,res,user,grants[1],({body,db,owner,character})=>{
        const target=byUsername(db,body.username);
        if(!target || !areFriends(owner,target)) invalid('Permissions can only be granted to accepted friends');
        if(!['look','play'].includes(body.role)) invalid('Permission must be Look or Play');
        const sharing=character.sharing??(character.sharing={visibility:'private',grants:[]});
        const entries=sharing.grants??(sharing.grants=[]);
        const existing=entries.find(x=>x.userId===target.id);
        if(existing) existing.role=body.role;
        else entries.push({userId:target.id,role:body.role});
      });
    }
    const grantDelete=/^\/api\/characters\/([\w-]{1,128})\/grants\/([\w-]{1,128})$/.exec(pathname);
    if(grantDelete && req.method==='DELETE'){
      const found=locateCharacter(db,grantDelete[1]);
      if(!found || found.owner.id!==user.id) return forbidden(res);
      return updateCharacter(req,res,user,grantDelete[1],({character})=>{
        const grants=character.sharing?.grants??[];
        if(!grants.some(x=>x.userId===grantDelete[2])) missing();
        character.sharing.grants=grants.filter(x=>x.userId!==grantDelete[2]);
      });
    }
    const choicesRoute=/^\/api\/characters\/([\w-]{1,128})\/choices$/.exec(pathname);
    if(choicesRoute && req.method==='GET'){
      const {character,role}=roleFor(db,user,choicesRoute[1]);
      const library=canUseCharacterLibrary(db,character);
      const actions=library
        ? [...new Map((library.choices??[])
            .filter(rule=>rule.trigger.kind==='action')
            .map(rule=>[rule.trigger.actionId,{
              id:rule.trigger.actionId,name:rule.name,
              description:rule.description,automatic:!!rule.automatic
            }])).values()]
        : [];
      return respond(res,200,{choices:choices(db,character),actions,permission:role});
    }
    const chosen=/^\/api\/characters\/([\w-]{1,128})\/choices\/([A-Za-z0-9_.:-]{1,128})$/.exec(pathname);
    if(chosen && req.method==='POST'){
      return updateCharacter(req,res,user,chosen[1],({body,db,character})=>{
        const library=canUseCharacterLibrary(db,character);
        if(!library) missing();
        const rule=(library.choices??[]).find(r=>r.id===chosen[2]);
        if(!rule) missing();
        const engine=Engine.fromGame(character.game);
        const presentation=new Presentation(engine,character.sheet,{id:'studio',tokens:{}});
        try{
          const cache=contentCaches.get(library);
          const offer=offerRule(cache,rule,engine,character);
          if(!offer) invalid('No eligible player choice is currently available');
          const ids=body.definitionIds;
          const instanceIds=body.instanceIds ?? ids.map(()=>
            'choice_'+randomUUID().replaceAll('-',''));
          const granted=applyDefinitionSet(engine,presentation,library,cache,rule,
            ids,instanceIds,character,offer.key);
          character.game=engine.exportGame();
          character.sheet=presentation.exportLayout();
          return {granted};
        }finally{
          presentation.dispose();
        }
      });
    }
    const actionRoute=/^\/api\/characters\/([\w-]{1,128})\/actions\/([A-Za-z0-9_.:-]{1,128})$/.exec(pathname);
    if(actionRoute && req.method==='POST'){
      return updateCharacter(req,res,user,actionRoute[1],({db,character})=>{
        const library=canUseCharacterLibrary(db,character);
        if(!library) missing();
        const rules=(library.choices??[]).filter(r=>
          r.trigger.kind==='action'&&r.trigger.actionId===actionRoute[2]);
        if(!rules.length) missing();
        const engine=Engine.fromGame(character.game);
        const presentation=new Presentation(engine,character.sheet,{id:'studio',tokens:{}});
        const cache=contentCaches.get(library);
        const pending=new Set(character.pendingChoices??[]);
        const granted=[];
        try{
          for(const rule of rules){
            const key=choiceKey(rule,engine);
            if(!key || (!rule.repeatable && (character.completedChoices??[]).includes(key))) {
              continue;
            }
            const offered=optionsForRule(cache,rule);
            if(offered.length<rule.count) continue;
            if(rule.automatic){
              granted.push(...applyDefinitionSet(engine,presentation,library,cache,rule,
                offered.slice(0,rule.count).map(x=>x.id),
                Array.from({length:rule.count},()=> 'effect_'+randomUUID().replaceAll('-','')),
                character,key));
            }else{
              if(pending.size>=20) invalid('Too many waiting player choices');
              pending.add(rule.id);
            }
          }
          // Automatic grants may have removed pending prompts. Do not
          // resurrect them by overwriting with an older copy.
          character.pendingChoices=[...pending].filter(id=>
            !(character.completedChoices??[]).includes(id));
          character.game=engine.exportGame();
          character.sheet=presentation.exportLayout();
          return {granted,pendingChoices:character.pendingChoices};
        }finally{
          presentation.dispose();
        }
      });
    }
    return false;
  }
  return {handle,characterFromLibrary,applyAutomaticConditions,
    roleFor,publicCharacter,characterRole,locateCharacter};
}
