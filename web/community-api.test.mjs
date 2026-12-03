import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAppServer} from './serve.mjs';

async function fixture(t){
  const dataDir=await mkdtemp(join(tmpdir(),'ajourney-community-test-'));
  const server=createAppServer({dataDir});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await rm(dataDir,{recursive:true,force:true});
  });
  const root='http://127.0.0.1:'+server.address().port;
  const call=async(path,method='GET',body,cookie)=>{
    const response=await fetch(root+'/api/'+path,{
      method,headers:{
        ...(body===undefined?{}:{'content-type':'application/json'}),
        ...(cookie?{cookie}:{})
      },body:body===undefined?undefined:JSON.stringify(body)
    });
    return {status:response.status,data:await response.json(),
      cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  async function user(username){
    const response=await call('register','POST',{username,password:'local-test-password-very-long-'+username});
    assert.equal(response.status,201,JSON.stringify(response.data));
    return {cookie:response.cookie,id:response.data.user.id,username};
  }
  return {call,user};
}
const definition=(id,tags)=>({
  id,name:id,description:'Grants '+id,icon:'✦',tags,
  root:{key:'root',name:id,fields:{value:{type:'number',value:5}}}
});
const libraryRule=(id,tags,trigger,extra={})=>({
  id,name:id,description:'Choose an ability',tags,count:1,offerCount:3,trigger,...extra
});
test('libraries have separate template/content, public metadata browsing and indexed player choice',async t=>{
  const {call,user}=await fixture(t),author=await user('gameAuthor'),player=await user('playerOne');
  const base=await call('characters','POST',{name:'Starter'},author.cookie);
  assert.equal(base.status,201);
  const characterId=base.data.character.id;
  const addLevel=await call('characters/'+characterId,'PATCH',{
    revision:1,mutations:[{
      kind:'property.add',
      property:{id:'level',name:'Level',fields:{value:{type:'number',value:1}}}
    }]
  },author.cookie);
  assert.equal(addLevel.status,200,JSON.stringify(addLevel.data));
  const created=await call('libraries','POST',{name:'Ajourney RPG',description:'Fantasy system'},author.cookie);
  assert.equal(created.status,201);
  const id=created.data.library.id;
  const template=await call('libraries/'+id+'/template','PUT',{
    revision:1,characterId
  },author.cookie);
  assert.equal(template.status,200,JSON.stringify(template.data));
  for(const [n,tag] of [['Sword','martial'],['Shield','martial'],['Spear','martial'],
    ['Flame','fire'],['Ward','buff'],['Potion','consumable']]){
    const state=await call('libraries/'+id, 'GET',undefined,author.cookie);
    const added=await call('libraries/'+id+'/content','POST',{
      revision:state.data.library.revision,entry:{
        definition:definition(n,[tag]),
        uiElements:n==='Sword'?[{id:'ability-card',type:'text',
          text:'Ability',props:{parts:[],linkedProperties:['$root']}}]:[]
      }
    },author.cookie);
    assert.equal(added.status,200,JSON.stringify(added.data));
  }
  const stored=await call('libraries/'+id+'/content?tags=martial', 'GET',undefined,author.cookie);
  assert.equal(stored.status,200);
  assert.deepEqual(stored.data.content.map(x=>x.id),['Sword','Shield','Spear']);
  assert.equal('root' in stored.data.content[0],false);
  let state=await call('libraries/'+id,'GET',undefined,author.cookie);
  const manual=await call('libraries/'+id+'/choices','POST',{
    revision:state.data.library.revision,
    rule:libraryRule('levelup',['martial'],{kind:'manual'})
  },author.cookie);
  assert.equal(manual.status,200,JSON.stringify(manual.data));
  state=await call('libraries/'+id,'GET',undefined,author.cookie);
  const automatic=await call('libraries/'+id+'/choices','POST',{
    revision:state.data.library.revision,
    rule:libraryRule('reachLevel2',['buff'],{
      kind:'condition',path:'level.value',op:'gte',value:2
    },{automatic:true,offerCount:1})
  },author.cookie);
  assert.equal(automatic.status,200,JSON.stringify(automatic.data));
  state=await call('libraries/'+id,'GET',undefined,author.cookie);
  const action=await call('libraries/'+id+'/choices','POST',{
    revision:state.data.library.revision,
    rule:libraryRule('drinkPotion',['consumable'],{
      kind:'action',actionId:'drink_potion'
    },{automatic:true,offerCount:1,repeatable:true})
  },author.cookie);
  assert.equal(action.status,200,JSON.stringify(action.data));
  state=await call('libraries/'+id,'PATCH',{
    revision:action.data.library.revision,visibility:'public'
  },author.cookie);
  assert.equal(state.status,200);
  const discovery=await call('libraries/public','GET');
  assert.equal(discovery.status,200);
  assert.ok(discovery.data.libraries.some(x=>x.id===id));
  assert.equal('content' in discovery.data.libraries.find(x=>x.id===id),false,
    'public directory only returns small summaries');
  const privateDetail=await call('libraries/'+id,'GET',undefined,player.cookie);
  assert.equal(privateDetail.status,200);
  assert.equal('template' in privateDetail.data.library,false,
    'reading another library does not fetch its full template');
  const playerChar=await call('characters','POST',{
    name:'Hero',libraryId:id
  },player.cookie);
  assert.equal(playerChar.status,201,JSON.stringify(playerChar.data));
  const hero=playerChar.data.character;
  assert.equal(hero.libraryId,id);
  assert.equal(hero.game.character.properties.find(x=>x.id==='level').fields.value.value,1);
  const offer=await call('characters/'+hero.id+'/choices','GET',undefined,player.cookie);
  assert.equal(offer.status,200);
  assert.deepEqual(offer.data.choices.map(x=>x.rule.id),['levelup']);
  assert.equal(offer.data.choices[0].options.length,3);
  const invalidChoice=await call('characters/'+hero.id+'/choices/levelup','POST',{
    revision:hero.revision,definitionIds:['Flame']
  },player.cookie);
  assert.equal(invalidChoice.status,400,'server rejects out-of-tag choices');
  const choice=await call('characters/'+hero.id+'/choices/levelup','POST',{
    revision:hero.revision,definitionIds:['Sword'],instanceIds:['learnedSword']
  },player.cookie);
  assert.equal(choice.status,200,JSON.stringify(choice.data));
  assert.equal(choice.data.character.game.character.properties.find(x=>x.id==='learnedSword').fields.value.value,5);
  assert.ok(choice.data.character.sheet.elements.some(x=>x.id==='ui_learnedSword_ability-card'));
  const beforeLevel=await call('characters/'+hero.id,'GET',undefined,player.cookie);
  const leveled=await call('characters/'+hero.id,'PATCH',{
    revision:beforeLevel.data.character.revision,
    mutations:[{kind:'property.value.set',id:'level',field:'value',value:2}]
  },player.cookie);
  assert.equal(leveled.status,200,JSON.stringify(leveled.data));
  assert.ok(leveled.data.character.game.character.properties.some(x=>x.definitionId?.includes('Ward')),
    'automatic condition grants matching content');
  const drank=await call('characters/'+hero.id+'/actions/drink_potion','POST',{
    revision:leveled.data.character.revision
  },player.cookie);
  assert.equal(drank.status,200,JSON.stringify(drank.data));
  assert.equal(drank.data.granted.length,1);
  const again=await call('characters/'+hero.id+'/actions/drink_potion','POST',{
    revision:drank.data.character.revision
  },player.cookie);
  assert.equal(again.status,200,'repeatable action can grant another instance');
  assert.equal(again.data.granted.length,1);
});

test('friend requests, Look/Play grants, private access and anonymous link revocation',async t=>{
  const {call,user}=await fixture(t),owner=await user('owner'),friend=await user('friend'),
    outsider=await user('outsider');
  const created=await call('characters','POST',{name:'Shared Hero'},owner.cookie);
  const id=created.data.character.id;
  assert.equal((await call('characters/'+id,'GET',undefined,friend.cookie)).status,404);
  const request=await call('friends/requests','POST',{username:'owner'},friend.cookie);
  assert.equal(request.status,200);
  const incoming=await call('friends','GET',undefined,owner.cookie);
  assert.deepEqual(incoming.data.incoming.map(x=>x.id),[friend.id]);
  const accepted=await call('friends/requests/'+friend.id+'/accept','POST',{},owner.cookie);
  assert.equal(accepted.status,200);
  const share=await call('characters/'+id+'/sharing','POST',{
    revision:1,visibility:'friends'
  },owner.cookie);
  assert.equal(share.status,200,JSON.stringify(share.data));
  const list=await call('characters/friends','GET',undefined,friend.cookie);
  assert.equal(list.status,200);
  assert.equal(list.data.characters[0].permission,'look');
  const read=await call('characters/'+id,'GET',undefined,friend.cookie);
  assert.equal(read.status,200);
  assert.equal(read.data.character.permission,'look');
  const mutate={mutations:[{kind:'property.add',property:{
    id:'extra',fields:{value:{type:'number',value:1}}
  }}]};
  const denied=await call('characters/'+id,'PATCH',{
    revision:share.data.character.revision,...mutate
  },friend.cookie);
  assert.equal(denied.status,403,'look-only friend cannot edit any property');
  assert.equal((await call('characters/'+id,'GET',undefined,outsider.cookie)).status,404);
  const grant=await call('characters/'+id+'/grants','POST',{
    revision:share.data.character.revision,username:'friend',role:'play'
  },owner.cookie);
  assert.equal(grant.status,200,JSON.stringify(grant.data));
  const forbiddenDesign=await call('characters/'+id,'PATCH',{
    revision:grant.data.character.revision,...mutate
  },friend.cookie);
  assert.equal(forbiddenDesign.status,403,'Play cannot create or redesign properties');
  const addedByOwner=await call('characters/'+id,'PATCH',{
    revision:grant.data.character.revision,...mutate
  },owner.cookie);
  assert.equal(addedByOwner.status,200,JSON.stringify(addedByOwner.data));
  const forbiddenBatch=await call('characters/'+id,'PATCH',{
    revision:addedByOwner.data.character.revision,
    mutations:[
      {kind:'property.value.set',id:'extra',field:'value',value:99},
      {kind:'property.remove',id:'extra'}
    ]
  },friend.cookie);
  assert.equal(forbiddenBatch.status,403,'mixed Play/design batch is rejected as a whole');
  const afterDenied=await call('characters/'+id,'GET',undefined,owner.cookie);
  assert.equal(afterDenied.data.character.revision,addedByOwner.data.character.revision);
  const play=await call('characters/'+id,'PATCH',{
    revision:addedByOwner.data.character.revision,
    mutations:[{kind:'property.value.set',id:'extra',field:'value',value:2}]
  },friend.cookie);
  assert.equal(play.status,200,JSON.stringify(play.data));
  assert.equal(play.data.character.game.character.properties.find(p=>p.id==='extra').fields.value.value,2);
  assert.equal((await call('characters/'+id,'PATCH',{
    revision:play.data.character.revision,
    mutations:[{kind:'element.update',element:{id:'evil',type:'text',text:'Hi'}}]
  },friend.cookie)).status,403,'Play cannot change sheet layouts');
  const rename=await call('characters/'+id,'PATCH',{
    revision:play.data.character.revision,mutations:[],name:'Hijacked'
  },friend.cookie);
  assert.equal(rename.status,403,'play permission cannot rename character');
  const forbiddenShare=await call('characters/'+id+'/sharing','POST',{
    revision:play.data.character.revision,visibility:'link'
  },friend.cookie);
  assert.equal(forbiddenShare.status,403,'Play may not change link sharing');
  const inviteOutsider=await call('characters/'+id+'/grants','POST',{
    revision:play.data.character.revision,username:'outsider',role:'play'
  },owner.cookie);
  assert.equal(inviteOutsider.status,400,'nonfriends cannot be granted Look/Play');
  const linked=await call('characters/'+id+'/sharing','POST',{
    revision:play.data.character.revision,visibility:'link'
  },owner.cookie);
  assert.equal(linked.status,200);
  const token=new URL('http://localhost'+linked.data.url).searchParams.get('share');
  assert.equal(token.length,43);
  const guest=await call('shared/characters/'+token);
  assert.equal(guest.status,200);
  assert.equal(guest.data.character.permission,'look');
  assert.equal(JSON.stringify(guest.data).includes('linkHash'),false);
  assert.equal(JSON.stringify(guest.data).includes('libraryProof'),false);
  const rotated=await call('characters/'+id+'/sharing','POST',{
    revision:linked.data.character.revision,visibility:'link'
  },owner.cookie);
  assert.equal(rotated.status,200);
  assert.equal((await call('shared/characters/'+token)).status,404,'old link is revoked');
  const unfriend=await call('friends/'+friend.id,'DELETE',{},owner.cookie);
  assert.equal(unfriend.status,200);
  assert.equal((await call('characters/'+id,'GET',undefined,friend.cookie)).status,404,
    'granted friend loses access when the friendship ends');
});

test('link-only game libraries can be opened and used via exact token, then revoked',async t=>{
  const {call,user}=await fixture(t),author=await user('libmaker'),player=await user('libuser');
  const char=await call('characters','POST',{name:'Template'},author.cookie);
  const created=await call('libraries','POST',{name:'Hidden Game'},author.cookie);
  const id=created.data.library.id;
  const template=await call('libraries/'+id+'/template','PUT',{
    revision:1,characterId:char.data.character.id
  },author.cookie);
  assert.equal(template.status,200);
  const linked=await call('libraries/'+id+'/link','POST',{
    revision:template.data.library.revision
  },author.cookie);
  assert.equal(linked.status,200);
  const token=new URL('http://localhost'+linked.data.url).searchParams.get('library');
  assert.equal((await call('libraries/public')).data.libraries.some(x=>x.id===id),false);
  assert.equal((await call('libraries/'+id,'GET',undefined,player.cookie)).status,404);
  assert.equal((await call('shared/libraries/'+token)).status,200);
  const guestSearch=await call('shared/libraries/'+token+'/content?tags=ability');
  assert.equal(guestSearch.status,200,'exact token permits indexed content search');
  assert.deepEqual(guestSearch.data.content,[]);
  const hero=await call('characters','POST',{name:'Hidden hero',libraryToken:token},player.cookie);
  assert.equal(hero.status,201,JSON.stringify(hero.data));
  assert.equal('libraryProof' in hero.data.character,false);
  const renewed=await call('libraries/'+id+'/link','POST',{
    revision:linked.data.library.revision
  },author.cookie);
  assert.equal(renewed.status,200);
  assert.equal((await call('shared/libraries/'+token)).status,404);
  assert.equal((await call('characters','POST',{
    name:'Old Token',libraryToken:token
  },player.cookie)).status,404);
});

test('automatic starting choices apply exactly once when a copied template already meets the condition',async t=>{
  const {call,user}=await fixture(t),author=await user('startingAuthor'),
    player=await user('startingPlayer');
  const source=await call('characters','POST',{name:'Level 5 Starter'},author.cookie);
  const configured=await call('characters/'+source.data.character.id,'PATCH',{
    revision:1,mutations:[{kind:'property.add',property:{
      id:'level',name:'Level',fields:{value:{type:'number',value:5}}
    }}]
  },author.cookie);
  assert.equal(configured.status,200);
  const created=await call('libraries','POST',{name:'Starting Powers'},author.cookie);
  const id=created.data.library.id;
  const templated=await call('libraries/'+id+'/template','PUT',{
    revision:1,characterId:source.data.character.id
  },author.cookie);
  assert.equal(templated.status,200);
  const added=await call('libraries/'+id+'/content','POST',{
    revision:templated.data.library.revision,
    entry:{definition:definition('starterBuff',['buff']),uiElements:[]}
  },author.cookie);
  assert.equal(added.status,200);
  const rules=await call('libraries/'+id+'/choices','POST',{
    revision:added.data.library.revision,
    rule:libraryRule('initialBonus',['buff'],{
      kind:'condition',path:'level.value',op:'gte',value:5
    },{automatic:true,offerCount:1,repeatable:true,repeatKey:'level.value'})
  },author.cookie);
  assert.equal(rules.status,200);
  const published=await call('libraries/'+id,'PATCH',{
    revision:rules.data.library.revision,visibility:'public'
  },author.cookie);
  assert.equal(published.status,200);
  const hero=await call('characters','POST',{name:'New Hero',libraryId:id},player.cookie);
  assert.equal(hero.status,201,JSON.stringify(hero.data));
  const buffs=hero.data.character.game.character.properties.filter(p=>
    p.definitionId?.includes('starterBuff'));
  assert.equal(buffs.length,1,'already-true condition grants on creation');
  const saved=await call('characters/'+hero.data.character.id,'PATCH',{
    revision:1,mutations:[]
  },player.cookie);
  assert.equal(saved.status,200);
  assert.equal(saved.data.character.game.character.properties.filter(p=>
    p.definitionId?.includes('starterBuff')).length,1,
    'recomputing a condition never duplicates its consumed automatic grant');
  const nextLevel=await call('characters/'+hero.data.character.id,'PATCH',{
    revision:saved.data.character.revision,
    mutations:[{kind:'property.value.set',id:'level',field:'value',value:6}]
  },player.cookie);
  assert.equal(nextLevel.status,200);
  assert.equal(nextLevel.data.character.game.character.properties.filter(p=>
    p.definitionId?.includes('starterBuff')).length,2,
    'advancing a repeat-key level grants once for the new value');
});
