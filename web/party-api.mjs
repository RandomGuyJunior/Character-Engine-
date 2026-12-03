/**
 * Account-backed party membership for the local-development server.
 *
 * Parties are shared roster records, not detached Engine copies or implicit
 * grants to inspect/edit another player's character. All membership and
 * invitation transitions are verified against the currently saved user IDs.
 */
import { randomUUID } from 'node:crypto';
import { byId, byUsername, areFriends, characterRole, missing, invalid, checkRevision, safeTitle,
  safeDescription } from './community-model.mjs';

const partyList = db => db.parties ?? (db.parties = []);
const member = (party, userId) => party.ownerId === userId || party.members.includes(userId);
const failForbidden = () => {
  throw Object.assign(Error('Party owner permission required'), {httpStatus: 403});
};
function findParty(db,id) {
  const party=(db.parties??[]).find(p=>p.id===id);
  if(!party) missing();
  return party;
}
function summary(db,party,userId) {
  const owner=byId(db,party.ownerId);
  return {
    id:party.id,name:party.name,description:party.description??'',
    revision:party.revision,owner:owner?.username??'Unknown',
    ownerId:party.ownerId,
    role:party.ownerId===userId?'owner':member(party,userId)?'member':'invited',
    memberCount:party.members.length,
    characterCount:party.characters.length
  };
}
function detail(db,party,userId) {
  if(!member(party,userId)) missing();
  const result={...summary(db,party,userId),members:[],characters:[],
    pendingInvitations:[]};
  for(const id of party.members) {
    const user=byId(db,id);
    if(user)result.members.push({id:user.id,username:user.username});
  }
  for(const id of party.characters) {
    const holder=db.users.find(u=>(u.characters??[]).some(c=>c.id===id));
    const character=holder?.characters.find(c=>c.id===id);
    if(holder && character && party.members.includes(holder.id)) {
      // Party membership exposes the roster, but never silently grants access
      // to another member's private character. Report only the caller's role.
      const viewer=byId(db,userId);
      result.characters.push({id:character.id,name:character.name,
        owner:holder.username,ownerId:holder.id,
        access:characterRole(viewer,holder,character)??'none'});
    }
  }
  if(party.ownerId===userId) {
    result.pendingInvitations=party.invitations.map(id=>byId(db,id)).filter(Boolean)
      .map(user=>({id:user.id,username:user.username}));
  }
  return result;
}
export function createPartyApi({load,save,queue,fromBody,json,error}) {
  const respond=(res,status,body)=>{json(res,status,body);return true;};
  const forbidden=res=>{error(res,403,'Not permitted');return true;};
  async function mutate(req,res,user,partyId,ownerOnly,update) {
    const body=await fromBody(req);
    return queue(async()=>{
      const db=await load(),party=findParty(db,partyId);
      if(!member(party,user.id)) return forbidden(res);
      if(ownerOnly&&party.ownerId!==user.id)return forbidden(res);
      checkRevision(party,body.revision);
      await update({body,db,party});
      party.revision++;
      await save(db);
      return respond(res,200,{party:member(party,user.id)?detail(db,party,user.id):summary(db,party,user.id)});
    });
  }
  async function handle(req,res,pathname,user,db) {
    if(!pathname.startsWith('/api/parties'))return false;
    if(!user)return false; // The ordinary account API supplies HTTP 401.
    if(req.method==='GET'&&pathname==='/api/parties'){
      const visible=(db.parties??[]).filter(p=>member(p,user.id))
        .map(p=>summary(db,p,user.id));
      const invitations=(db.parties??[]).filter(p=>p.invitations.includes(user.id))
        .map(p=>summary(db,p,user.id));
      return respond(res,200,{parties:visible,invitations});
    }
    if(req.method==='POST'&&pathname==='/api/parties'){
      const body=await fromBody(req);
      return queue(async()=>{
        const fresh=await load();
        if((fresh.parties??[]).filter(p=>p.ownerId===user.id).length>=64) {
          invalid('You have reached the party limit');
        }
        const party={id:randomUUID(),ownerId:user.id,
          name:safeTitle(body.name),description:safeDescription(body.description??''),
          revision:1,members:[user.id],invitations:[],characters:[]};
        partyList(fresh).push(party);
        await save(fresh);
        return respond(res,201,{party:detail(fresh,party,user.id)});
      });
    }
    const path=/^\/api\/parties\/([\w-]{1,128})$/.exec(pathname);
    if(path){
      const party=findParty(db,path[1]);
      if(req.method==='GET')return respond(res,200,{party:detail(db,party,user.id)});
      if(req.method==='PATCH')return mutate(req,res,user,path[1],true,({body,party})=>{
        if(body.name!==undefined)party.name=safeTitle(body.name);
        if(body.description!==undefined)party.description=safeDescription(body.description);
      });
      if(req.method==='DELETE'){
        if(party.ownerId!==user.id)return forbidden(res);
        const body=await fromBody(req);
        return queue(async()=>{
          const fresh=await load(),existing=findParty(fresh,path[1]);
          if(existing.ownerId!==user.id)return forbidden(res);
          checkRevision(existing,body.revision);
          partyList(fresh).splice(fresh.parties.indexOf(existing),1);
          await save(fresh);
          return respond(res,200,{deleted:path[1]});
        });
      }
    }
    const invites=/^\/api\/parties\/([\w-]{1,128})\/invitations$/.exec(pathname);
    if(invites&&req.method==='POST'){
      return mutate(req,res,user,invites[1],true,({body,db,party})=>{
        const target=byUsername(db,body.username);
        if(!target || !areFriends(byId(db,user.id),target)) {
          invalid('Only accepted friends can be invited to a party');
        }
        if(party.members.includes(target.id))invalid('Already in the party');
        if(party.invitations.includes(target.id))invalid('An invitation is already pending');
        if(party.invitations.length>=20 || party.members.length>=20) {
          invalid('Party invitation/member limit reached');
        }
        party.invitations.push(target.id);
      });
    }
    const invitations=/^\/api\/parties\/([\w-]{1,128})\/invitations\/(accept|decline)$/.exec(pathname);
    if(invitations&&req.method==='POST'){
      const body=await fromBody(req);
      return queue(async()=>{
        const fresh=await load(),party=findParty(fresh,invitations[1]);
        if(!party.invitations.includes(user.id))missing();
        checkRevision(party,body.revision);
        if(invitations[2]==='accept'){
          const host=byId(fresh,party.ownerId),joining=byId(fresh,user.id);
          if(!areFriends(host,joining)) {
            invalid('You must still be friends with the party owner to accept');
          }
          if(party.members.length>=20)invalid('Party member limit reached');
          party.members.push(user.id);
        }
        party.invitations=party.invitations.filter(id=>id!==user.id);
        party.revision++;
        await save(fresh);
        return respond(res,200,{party:invitations[2]==='accept'
          ? detail(fresh,party,user.id):summary(fresh,party,user.id)});
      });
    }
    const removeMember=/^\/api\/parties\/([\w-]{1,128})\/members\/([\w-]{1,128})$/.exec(pathname);
    if(removeMember&&req.method==='DELETE'){
      const party=findParty(db,removeMember[1]);
      const target=removeMember[2];
      if(!member(party,user.id))return forbidden(res);
      if(target===party.ownerId)invalid('The party owner cannot be removed');
      if(user.id!==target&&user.id!==party.ownerId)return forbidden(res);
      return mutate(req,res,user,removeMember[1],false,({db,party})=>{
        if(!party.members.includes(target))missing();
        party.members=party.members.filter(id=>id!==target);
        party.invitations=party.invitations.filter(id=>id!==target);
        const removed=byId(db,target)?.characters.map(c=>c.id)??[];
        const owned=new Set(removed);
        party.characters=party.characters.filter(id=>!owned.has(id));
      });
    }
    const roster=/^\/api\/parties\/([\w-]{1,128})\/characters$/.exec(pathname);
    if(roster&&req.method==='POST'){
      return mutate(req,res,user,roster[1],false,({body,db,party})=>{
        const owner=byId(db,user.id);
        const character=owner?.characters.find(c=>c.id===body.characterId);
        if(!character) invalid('You may add only your own character');
        if(party.characters.includes(character.id))invalid('Character already in this party');
        if(party.characters.length>=80)invalid('Party character limit reached');
        party.characters.push(character.id);
      });
    }
    const unroster=/^\/api\/parties\/([\w-]{1,128})\/characters\/([\w-]{1,128})$/.exec(pathname);
    if(unroster&&req.method==='DELETE'){
      const party=findParty(db,unroster[1]);
      if(!member(party,user.id))return forbidden(res);
      const charOwner=db.users.find(u=>u.characters.some(c=>c.id===unroster[2]));
      if(user.id!==party.ownerId&&user.id!==charOwner?.id)return forbidden(res);
      return mutate(req,res,user,unroster[1],false,({party})=>{
        if(!party.characters.includes(unroster[2]))missing();
        party.characters=party.characters.filter(id=>id!==unroster[2]);
      });
    }
    error(res,404,'Party endpoint not found');
    return true;
  }
  return {handle};
}
