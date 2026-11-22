import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAppServer} from './serve.mjs';

test('player-mode inventory drops require configured roles and move matching Engine properties',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'ajourney-player-drag-'));
  const server=createAppServer({dataDir});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await rm(dataDir,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port;
  const call=async(path,method='GET',body,cookie)=>{
    const res=await fetch(base+'/api/'+path,{
      method,headers:{
        ...(body===undefined?{}:{'content-type':'application/json'}),
        ...(cookie?{cookie}:{})
      },body:body===undefined?undefined:JSON.stringify(body)
    });
    return {status:res.status,data:await res.json(),
      cookie:res.headers.get('set-cookie')?.split(';')[0]};
  };
  const registered=await call('register','POST',{
    username:'inventoryplayer',password:'local-inventory-player-password'
  });
  assert.equal(registered.status,201);
  const cookie=registered.cookie;
  const created=await call('characters','POST',{name:'Inventory Hero'},cookie);
  assert.equal(created.status,201);
  const id=created.data.character.id;
  const property=(name)=>({id:name,name,fields:{weight:{type:'number',value:1}}});
  const element=(id,linked,extra={})=>({
    id,type:'text',text:id,
    props:{linkedProperties:[linked],parts:[],detailMode:'none',...extra}
  });
  const saved=await call('characters/'+id,'PATCH',{
    revision:1,mutations:[
      {kind:'property.add',property:property('bag')},
      {kind:'property.add',property:property('sword')},
      {kind:'property.add',property:property('stone')},
      {kind:'element.add',tab:'overview',
        element:element('bag-card','bag',{dropTargetEnabled:true})},
      {kind:'element.add',tab:'overview',
        element:element('sword-card','sword',{draggable:true})},
      {kind:'element.add',tab:'overview',
        element:element('stone-card','stone',{draggable:false})},
      {kind:'element.add',tab:'overview',
        element:element('regular-card','bag',{dropTargetEnabled:false})}
    ]
  },cookie);
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  const noFlag=await call('characters/'+id,'PATCH',{
    revision:saved.data.character.revision,mutations:[
      {kind:'player.element.drop',id:'stone-card',parent:'bag-card'}
    ]
  },cookie);
  assert.equal(noFlag.status,400,'UI item must be explicitly gameplay-draggable');
  const noTarget=await call('characters/'+id,'PATCH',{
    revision:saved.data.character.revision,mutations:[
      {kind:'player.element.drop',id:'sword-card',parent:'regular-card'}
    ]
  },cookie);
  assert.equal(noTarget.status,400,'destination must opt into gameplay drops');
  const dropped=await call('characters/'+id,'PATCH',{
    revision:saved.data.character.revision,mutations:[
      {kind:'player.element.drop',id:'sword-card',parent:'bag-card'}
    ]
  },cookie);
  assert.equal(dropped.status,200,JSON.stringify(dropped.data));
  const sword=dropped.data.character.game.character.properties.find(p=>p.id==='sword');
  assert.equal(sword.parent,'bag','playing inventory moves authoritative Engine hierarchy');
  const bagCard=dropped.data.character.sheet.elements.find(x=>x.id==='bag-card');
  assert.ok(bagCard.children.includes('sword-card'),'visible UI item is nested in its drop target');
  const stone=dropped.data.character.game.character.properties.find(p=>p.id==='stone');
  assert.equal(stone.parent,undefined,'unconfigured items never move as a side effect');
});
