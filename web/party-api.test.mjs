import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAppServer} from './serve.mjs';

async function fixture(t) {
  const dataDir=await mkdtemp(join(tmpdir(),'ajourney-party-test-'));
  const server=createAppServer({dataDir});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await rm(dataDir,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port;
  async function call(path,method='GET',body,cookie) {
    const response=await fetch(base+'/api/'+path,{
      method,
      headers:{
        ...(body===undefined?{}:{'content-type':'application/json'}),
        ...(cookie?{cookie}:{})
      },
      body:body===undefined?undefined:JSON.stringify(body)
    });
    return {status:response.status,data:await response.json(),
      cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function user(username) {
    const result=await call('register','POST',{
      username,password:'local-party-regression-passphrase-'+username
    });
    assert.equal(result.status,201,JSON.stringify(result.data));
    return {cookie:result.cookie,id:result.data.user.id,username};
  }
  return {call,user,base};
}

test('friend code and accepted friend party invitation permit joining and own-character rosters only',async t=>{
  const {call,user}=await fixture(t);
  const gm=await user('partygm');
  const player=await user('partyplayer');
  const stranger=await user('partystranger');

  const found=await call('friends/search?q=partyp','GET',undefined,gm.cookie);
  assert.equal(found.status,200);
  assert.deepEqual(found.data.users.map(x=>x.username),['partyplayer']);
  assert.equal('passwordHash' in found.data.users[0],false);
  assert.equal((await call('friends/search?q=p','GET',undefined,gm.cookie)).status,400);
  assert.equal((await call('friends/search?q=partyp','GET')).status,401);
  const gmFriend=await call('friends','GET',undefined,gm.cookie);
  assert.equal(gmFriend.status,200);
  assert.match(gmFriend.data.code,/^AJ-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
  const requested=await call('friends/requests','POST',{
    code:gmFriend.data.code
  },player.cookie);
  assert.equal(requested.status,200,JSON.stringify(requested.data));
  assert.deepEqual(requested.data.outgoing.map(x=>x.id),[gm.id]);
  const accepted=await call('friends/requests/'+player.id+'/accept','POST',{},gm.cookie);
  assert.equal(accepted.status,200);
  assert.ok(accepted.data.friends.some(x=>x.id===player.id));
  const friendSearch=await call('friends/search?q=partyp','GET',undefined,gm.cookie);
  assert.equal(friendSearch.status,200);
  assert.deepEqual(friendSearch.data.users,[],'accepted friends are excluded from friend search');

  const own=await call('characters','POST',{name:'GM Hero'},gm.cookie);
  const other=await call('characters','POST',{name:'Player Hero'},player.cookie);
  assert.equal(own.status,201);assert.equal(other.status,201);

  const empty=await call('parties','GET');
  assert.equal(empty.status,401);
  const created=await call('parties','POST',{
    name:'Wayfarers',description:'Party of friends'
  },gm.cookie);
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.party.id;
  assert.equal(created.data.party.role,'owner');
  assert.deepEqual(created.data.party.members.map(x=>x.id),[gm.id]);
  assert.equal((await call('parties/'+id,'GET',undefined,player.cookie)).status,404);
  assert.equal((await call('parties/'+id,'GET',undefined,stranger.cookie)).status,404);

  const illegal=await call('parties/'+id+'/invitations','POST',{
    revision:created.data.party.revision,username:'partystranger'
  },gm.cookie);
  assert.equal(illegal.status,400,'only accepted friends can be invited');
  const invited=await call('parties/'+id+'/invitations','POST',{
    revision:created.data.party.revision,username:'partyplayer'
  },gm.cookie);
  assert.equal(invited.status,200,JSON.stringify(invited.data));
  assert.equal(invited.data.party.pendingInvitations[0].username,'partyplayer');
  const inbox=await call('parties','GET',undefined,player.cookie);
  assert.equal(inbox.data.invitations.length,1);
  assert.equal(inbox.data.invitations[0].id,id);
  assert.equal(inbox.data.parties.length,0);
  const stale=await call('parties/'+id+'/invitations/accept','POST',{
    revision:created.data.party.revision
  },player.cookie);
  assert.equal(stale.status,409,'stale party invitations cannot overwrite membership');
  const joined=await call('parties/'+id+'/invitations/accept','POST',{
    revision:invited.data.party.revision
  },player.cookie);
  assert.equal(joined.status,200,JSON.stringify(joined.data));
  assert.equal(joined.data.party.role,'member');
  assert.equal(joined.data.party.members.length,2);

  const cannotInvite=await call('parties/'+id+'/invitations','POST',{
    revision:joined.data.party.revision,username:'partystranger'
  },player.cookie);
  assert.equal(cannotInvite.status,403,'only party owner can invite');
  const cannotAttachAnother=await call('parties/'+id+'/characters','POST',{
    revision:joined.data.party.revision,characterId:own.data.character.id
  },player.cookie);
  assert.equal(cannotAttachAnother.status,400,'members cannot add another person\'s character');
  const cannotAttachAsStranger=await call('parties/'+id+'/characters','POST',{
    revision:joined.data.party.revision,characterId:other.data.character.id
  },stranger.cookie);
  assert.equal(cannotAttachAsStranger.status,403,'non-members cannot edit the roster');

  const attached=await call('parties/'+id+'/characters','POST',{
    revision:joined.data.party.revision,characterId:other.data.character.id
  },player.cookie);
  assert.equal(attached.status,200,JSON.stringify(attached.data));
  assert.deepEqual(attached.data.party.characters.map(x=>x.name),['Player Hero']);
  const ownerAttach=await call('parties/'+id+'/characters','POST',{
    revision:attached.data.party.revision,characterId:own.data.character.id
  },gm.cookie);
  assert.equal(ownerAttach.status,200);
  assert.equal(ownerAttach.data.party.characters.length,2);
  assert.equal(ownerAttach.data.party.characters.find(x=>x.name==='Player Hero').ownerId,player.id);
  const playerInGmView=ownerAttach.data.party.characters.find(x=>x.name==='Player Hero');
  const gmInGmView=ownerAttach.data.party.characters.find(x=>x.name==='GM Hero');
  assert.equal(playerInGmView.access,'none','party membership does not reveal a private sheet');
  assert.equal(gmInGmView.access,'owner');
  const playerView=await call('parties/'+id,'GET',undefined,player.cookie);
  assert.equal(playerView.data.party.characters.find(x=>x.name==='Player Hero').access,'owner');
  assert.equal(playerView.data.party.characters.find(x=>x.name==='GM Hero').access,'none');
  const permitted=await call('characters/'+own.data.character.id+'/grants','POST',{
    revision:own.data.character.revision,username:'partyplayer',role:'look'
  },gm.cookie);
  assert.equal(permitted.status,200);
  const sharedPlayerView=await call('parties/'+id,'GET',undefined,player.cookie);
  assert.equal(sharedPlayerView.data.party.characters.find(x=>x.name==='GM Hero').access,
    'look','an explicit owner Look grant enables the party member sheet link');

  const gmRemoval=await call('parties/'+id+'/characters/'+other.data.character.id,'DELETE',{
    revision:ownerAttach.data.party.revision
  },gm.cookie);
  assert.equal(gmRemoval.status,200,'GM may remove another member\'s roster entry');
  const leave=await call('parties/'+id+'/members/'+player.id,'DELETE',{
    revision:gmRemoval.data.party.revision
  },player.cookie);
  assert.equal(leave.status,200);
  assert.equal((await call('parties/'+id,'GET',undefined,player.cookie)).status,404);
  assert.equal((await call('parties','GET',undefined,player.cookie)).data.parties.length,0);
  const ownerParty=await call('parties/'+id,'GET',undefined,gm.cookie);
  assert.equal(ownerParty.data.party.members.length,1);
  const invitedAgain=await call('parties/'+id+'/invitations','POST',{
    revision:ownerParty.data.party.revision,username:'partyplayer'
  },gm.cookie);
  assert.equal(invitedAgain.status,200);
  const unfriended=await call('friends/'+player.id,'DELETE',{},gm.cookie);
  assert.equal(unfriended.status,200);
  const blockedInvitation=await call('parties/'+id+'/invitations/accept','POST',{
    revision:invitedAgain.data.party.revision
  },player.cookie);
  assert.equal(blockedInvitation.status,400,
    'an invitation cannot be accepted after the owner revokes friendship');
});

test('party deletion, character-deletion cleanup and retired demo routes',async t=>{
  const {call,user,base}=await fixture(t);
  const gm=await user('cleanupgm');
  const character=await call('characters','POST',{name:'Temporary Hero'},gm.cookie);
  const created=await call('parties','POST',{name:'Temporary Party'},gm.cookie);
  const id=created.data.party.id;
  const added=await call('parties/'+id+'/characters','POST',{
    revision:1,characterId:character.data.character.id
  },gm.cookie);
  assert.equal(added.status,200);
  const deleted=await call('characters/'+character.data.character.id,'DELETE',{
    revision:character.data.character.revision,confirm:true
  },gm.cookie);
  assert.equal(deleted.status,200);
  const roster=await call('parties/'+id,'GET',undefined,gm.cookie);
  assert.equal(roster.data.party.characters.length,0);
  assert.equal(roster.data.party.revision,added.data.party.revision+1);
  const removed=await call('parties/'+id,'DELETE',{
    revision:roster.data.party.revision
  },gm.cookie);
  assert.equal(removed.status,200);
  assert.equal((await call('parties/'+id,'GET',undefined,gm.cookie)).status,404);

  const root=await fetch(base+'/');
  assert.equal(root.status,200);
  assert.match(await root.text(),/CHARACTER STUDIO/);
  const partyPage=await fetch(base+'/web/parties.html');
  assert.equal(partyPage.status,200);
  assert.match(await partyPage.text(),/ADVENTURES TOGETHER/);
  for(const path of ['index.html','visual.html','encounter.html','editor.html','composition.html']){
    const response=await fetch(base+'/web/'+path);
    assert.equal(response.status,404,'Retired demo page '+path+' must not be served');
  }
  for(const path of ['party-api.mjs','community-api.mjs','community-model.mjs','party-api.test.mjs']){
    assert.equal((await fetch(base+'/web/'+path)).status,404,'Server source stays private: '+path);
  }
});
