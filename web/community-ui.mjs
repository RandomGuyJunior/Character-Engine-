/**
 * Game libraries, social permissions and player choices for Character Studio.
 *
 * No community data is authoritative in the browser. The server enforces
 * ownership, link access and Look/Play for every mutation.
 */
import {captureContent} from './library-authoring.mjs';

const plain = value => String(value ?? '').trim();
const tagsFrom = value => plain(value).split(',').map(x => x.trim()).filter(Boolean);
const query = value => encodeURIComponent(value);
const shareUrl = path => new URL(path, location.origin).href;

export function setupCommunityUI({
  $, state, api, el, button, editDialog, notify, onCharacterSaved,
  onSelectCharacter, onCreateCharacter, onHydratedCharacter
}) {
  let owned = [];
  let publicLibraries = [];
  let friends = {friends:[],incoming:[],outgoing:[]};
  let friendCharacters = [];
  let currentView = 'my';
  let selectedLibrary = null;
  let linkedToken = new URLSearchParams(location.search).get('library') ?? '';
  const libDialog = $('library-dialog');
  const friendsDialog = $('friends-dialog');
  const add = (host, child) => {host.append(child);return child;};
  const note = text => el('p',text,'hint');
  function heading(host,title,description){
    host.append(el('h3',title));
    if(description) host.append(note(description));
  }
  function action(host,label,handler,style=''){
    const control=button(label,handler,style);
    host.append(control);
    return control;
  }
  function listEntry(host,title,description,actions=[]){
    const row=el('div',null,'community-list-entry');
    const copy=el('div');
    copy.append(el('strong',title),el('p',description??'','hint'));
    const controls=el('div',null,'community-row-actions');
    for(const [label,handler] of actions)action(controls,label,handler);
    row.append(copy,controls);host.append(row);return row;
  }
  function displayLink(host,url){
    const row=el('div',null,'community-share-link');
    const field=el('input');
    field.readOnly=true;field.value=shareUrl(url);
    const copy=button('Copy link',async()=>{
      try{
        await navigator.clipboard.writeText(field.value);
        notify('Link copied');
      }catch{
        field.select();
        notify('Select the link above to copy it');
      }
    });
    row.append(field,copy);host.append(row);
  }
  function show(dialog){
    if(!dialog.open)dialog.showModal();
  }
  function close(dialog){if(dialog.open)dialog.close();}
  function toastError(error){notify(error.message??String(error),true);}
  async function refresh(){
    if(!state.user)return reset();
    const [mine,community,social,shared]=await Promise.all([
      api('libraries'),api('libraries/public'),api('friends'),api('characters/friends')
    ]);
    owned=mine.libraries;publicLibraries=community.libraries;
    friends=social;friendCharacters=shared.characters;
    renderSidebar();
    if(libDialog.open && !selectedLibrary) renderBrowser();
    if(friendsDialog.open && !$('friends-dialog-content').dataset.sharing)renderFriends();
  }
  function reset(){
    owned=[];publicLibraries=[];friendCharacters=[];
    friends={friends:[],incoming:[],outgoing:[]};
    $('browse-libraries').hidden=!state.user;
    $('friends-menu').hidden=!state.user;
    $('create-library').hidden=!state.user;
    $('friend-characters').replaceChildren();
    $('my-libraries').replaceChildren();
  }
  function renderSidebar(){
    $('browse-libraries').hidden=!state.user;
    $('friends-menu').hidden=!state.user;
    $('create-library').hidden=!state.user;
    const other=$('friend-characters');other.replaceChildren();
    const grouped=new Map();
    for(const character of friendCharacters){
      let entries=grouped.get(character.owner);
      if(!entries)grouped.set(character.owner,(entries=[]));
      entries.push(character);
    }
    for(const [owner,characters] of grouped){
      const section=el('section',null,'friend-account-group');
      section.append(el('strong',owner+' · '+characters.length+' shared'));
      for(const character of characters){
        action(section,character.name+' · '+(character.permission==='play'?'Play':'Look'),
          ()=>onSelectCharacter(character.id),'character-link');
      }
      other.append(section);
    }
    if(!friendCharacters.length)other.append(note('No shared characters from friends.'));
    const mine=$('my-libraries');mine.replaceChildren();
    for(const library of owned){
      action(mine,library.name,()=>openLibrary(library.id),'character-link');
    }
    if(!owned.length)mine.append(note('Create a game library to store templates and content.'));
  }
  function fillCreateGameOptions(preselected=''){
    const selector=$('new-character-library');
    const previous=typeof preselected==='string'&&preselected ? preselected : selector.value;
    selector.replaceChildren();
    const options=[['','Blank character (no game library)']];
    const available=new Map([...owned,...publicLibraries].filter(l=>l.hasTemplate).map(l=>[l.id,l]));
    for(const library of available.values()){
      options.push([library.id,library.name+' · '+library.owner]);
    }
    options.push(['__link','Link-only game library (enter share token)']);
    for(const [value,label] of options){
      const option=el('option',label);option.value=value;selector.append(option);
    }
    selector.value=options.some(([id])=>id===previous)?previous:'';
    const linkRow=$('new-character-link-row');
    linkRow.hidden=selector.value!=='__link';
    if(linkedToken)$('new-character-link').value=linkedToken;
  }
  function creationFields(){
    const selection=$('new-character-library').value;
    if(selection==='__link'){
      const raw=plain($('new-character-link').value);
      const token=raw.includes('?library=')?new URL(raw,location.origin).searchParams.get('library'):raw;
      if(!/^[A-Za-z0-9_-]{43}$/.test(token??''))throw Error('Paste a valid link-only game token');
      return {libraryToken:token};
    }
    return selection?{libraryId:selection}:{};
  }
  function browse(tab='my'){
    currentView=tab;selectedLibrary=null;
    $('library-dialog-title').textContent='Game libraries';
    $('library-tabs').hidden=false;
    renderBrowser();
    show(libDialog);
  }
  function renderBrowser(){
    const host=$('library-dialog-content');host.replaceChildren();
    $('library-my-tab').classList.toggle('selected',currentView==='my');
    $('library-public-tab').classList.toggle('selected',currentView==='public');
    const libraries=currentView==='my'?owned:publicLibraries;
    heading(host,currentView==='my'?'Your games':'Community games',
      currentView==='my'
        ? 'Each game holds a starting template and searchable content; only you can edit your libraries.'
        : 'The directory loads only names, descriptions and counts. Open a game to inspect its content.');
    for(const lib of libraries){
      listEntry(host,lib.name+' · '+lib.owner,
        (lib.description||'No description')+' · '+lib.contentCount+' content entries'+
        (lib.hasTemplate?' · Ready for characters':' · Template not configured'),
        [['View game',()=>openLibrary(lib.id)]]);
    }
    if(!libraries.length)host.append(note('No games in this section yet.'));
  }
  async function openLibrary(id,token=''){
    try{
      const data=await api(token?'shared/libraries/'+query(token):'libraries/'+query(id));
      selectedLibrary=data.library;
      selectedLibrary._token=token;
      $('library-dialog-title').textContent=data.library.name;
      $('library-tabs').hidden=true;
      renderLibraryDetail();
      show(libDialog);
    }catch(error){toastError(error);}
  }
  async function updateLibrary(path,method,body){
    const lib=selectedLibrary;
    const result=await api('libraries/'+query(lib.id)+path,method,{revision:lib.revision,...body});
    selectedLibrary=result.library;
    renderLibraryDetail();
    await refresh();
    return result;
  }
  function renderLibraryDetail(){
    const lib=selectedLibrary,host=$('library-dialog-content');
    host.replaceChildren();
    action(host,'← Back to games',()=>browse(currentView));
    heading(host,lib.name,lib.description||'No description provided');
    host.append(note('By '+lib.owner+' · '+lib.visibility+
      ' · '+(lib.hasTemplate?'Starting template ready':'No starting template yet')));
    if(state.user && lib.hasTemplate){
      action(host,'Create a character using this game',()=>{
        close(libDialog);
        if(lib._token)linkedToken=lib._token;
        onCreateCharacter(lib._token?'__link':lib.id);
      },'primary');
    }else if(!state.user){
      host.append(note('Sign in to create a character from this game.'));
    }
    if(lib.canEdit){
      heading(host,'Library settings','The template is copied into a character when the player chooses this game.');
      action(host,'Use selected character as starting template',async()=>{
        if(!state.current||state.current.permission!=='owner'){
          throw Error('Select one of your characters to use as the starting template');
        }
        await updateLibrary('/template','PUT',{characterId:state.current.id});
        notify('Starting template saved');
      });
      action(host,'Edit name and description',()=>editDialog({
        title:'Edit game library',description:'These details appear in the public game directory.',
        fields:[
          {key:'name',label:'Game name',value:lib.name,required:true},
          {key:'description',label:'Game description',type:'textarea',value:lib.description??''}
        ],onSave:async({name,description})=>{
          await updateLibrary('','PATCH',{name,description});
        }
      }));
      const visibilityRow=el('div',null,'community-row-actions');
      for(const value of ['private','public']){
        action(visibilityRow,(lib.visibility===value?'✓ ':'')+
          (value==='private'?'Private library':'Public library'),async()=>{
          await updateLibrary('','PATCH',{visibility:value});
          notify('Library visibility updated');
        });
      }
      action(visibilityRow,'Create / rotate link-only URL',async()=>{
        const result=await updateLibrary('/link','POST',{});
        notify('A new link-only URL was created; previous links were revoked');
        const host=$('library-dialog-content');
        displayLink(host,result.url);
      });
      host.append(visibilityRow);
      heading(host,'Reusable content',
        'Save properties and their optional UI cards into the searchable content catalog. Tags are indexed.');
      action(host,'Add from selected property',()=>addSelectedContent());
      action(host,'Add definition as JSON',()=>addRawContent());
    }else{
      heading(host,'Available content','This library exposes compact content previews instead of loading entire property trees.');
    }
    const searchRow=el('div',null,'community-share-link');
    const tagInput=el('input');
    tagInput.placeholder='Search by tags, e.g. martial, rare';
    tagInput.setAttribute('aria-label','Search this game library by tags');
    const matches=el('div',null,'community-dialog-content');
    const showEntries=entries=>{
      matches.replaceChildren();
      for(const entry of entries){
        listEntry(matches,(entry.icon??'✧')+' '+(entry.name??entry.id),
          (entry.description??'')+' · '+(entry.tags??[]).join(', '),[
            ...(lib.canEdit?[['Edit',()=>editContent(entry)],['Remove',async()=>{
              await updateLibrary('/content/'+query(entry.id),'DELETE',{});
            }]]:[])
          ]);
      }
      if(!entries.length)matches.append(note('No content matches these tags.'));
    };
    action(searchRow,'Search indexed content',async()=>{
      const source=lib._token
        ? 'shared/libraries/'+query(lib._token)+'/content'
        : 'libraries/'+query(lib.id)+'/content';
      const result=await api(source+'?tags='+query(tagInput.value));
      showEntries(result.content);
    });
    searchRow.prepend(tagInput);
    host.append(searchRow,matches);
    showEntries(lib.content??[]);
    if(lib.contentCount>50)host.append(note(
      'Showing the first 50 previews. Search by tag to retrieve matching entries from the indexed catalog.'
    ));
    if(lib.canEdit){
      heading(host,'Choice and action rules',
        'A player can select from tag-matched abilities, unlock them on a condition, or use a configured action.');
      action(host,'+ Add choice or action rule',()=>editChoiceRule());
    }
    for(const rule of lib.choices??[]){
      listEntry(host,rule.name,
        (rule.description??'')+' · '+rule.count+' from '+rule.offerCount+' · '+
        (rule.tags??[]).join(', ')+' · '+rule.trigger.kind,
        lib.canEdit?[['Edit',()=>editChoiceRule(rule)],['Remove',async()=>{
          await updateLibrary('/choices/'+query(rule.id),'DELETE',{});
        }]]:[]);
    }
  }
  function captureSelected(values){
    if(!state.engine||!state.presentation||state.selected?.kind!=='property'){
      throw Error('Select a character property in Edit Mode before adding content');
    }
    return captureContent(state.engine,state.presentation,state.selected.id,{
      id:values.id,name:values.name,icon:values.icon,
      description:values.description,tags:tagsFrom(values.tags),
      includeUi:values.includeUi==='true'
    });
  }
  function addSelectedContent(){
    const selected=state.selected?.kind==='property'&&state.engine?.hasProperty(state.selected.id)
      ?state.engine.require(state.selected.id):null;
    if(!selected)throw Error('Select a character property first');
    editDialog({
      title:'Save property as library content',
      description:'The property subtree and related UI cards become a reusable ability or item; the character stays unchanged.',
      fields:[
        {key:'id',label:'Unique content ID',value:selected.id,required:true,
          help:'Use an immutable ID for this reusable ability or item.'},
        {key:'name',label:'Display name',value:selected.name??selected.id,required:true},
        {key:'icon',label:'Icon',value:'✧'},
        {key:'description',label:'Short description',type:'textarea',value:''},
        {key:'tags',label:'Search tags, comma-separated',value:'ability',
          help:'Player choices intersect tag caches. Example: arcane, fire, level2.'},
        {key:'includeUi',label:'Include related UI cards',type:'select',value:'true',
          options:[['true','Yes'],['false','Only properties']]}
      ],
      onSave:async values=>{
        await updateLibrary('/content','POST',{entry:captureSelected(values)});
        notify('Content saved to game library');
      }
    });
  }
  function addRawContent(){
    editDialog({
      title:'Add reusable definition',description:'Advanced authoring: supply a property-root definition and optional UI elements.',
      fields:[{key:'entry',label:'Content JSON',type:'textarea',rows:12,required:true,
        value:JSON.stringify({definition:{id:'new_ability',name:'New Ability',
          icon:'✧',description:'An example ability',tags:['ability'],
          root:{key:'root',name:'Ability',fields:{value:{type:'number',value:1}}}},
          uiElements:[]},null,2),
        help:'Use the engine LibraryDefinition format. The server validates property trees and UI components.'}],
      onSave:async({entry})=>updateLibrary('/content','POST',{entry:JSON.parse(entry)})
    });
  }
  function editContent(entry){
    editDialog({
      title:'Edit reusable content',description:'Names, icons, descriptions and tags are indexed without changing the content ID.',
      fields:[
        {key:'name',label:'Display name',value:entry.name??entry.id,required:true},
        {key:'icon',label:'Icon',value:entry.icon??''},
        {key:'description',label:'Description',type:'textarea',value:entry.description??''},
        {key:'tags',label:'Tags, comma-separated',value:(entry.tags??[]).join(', ')}
      ],
      onSave:async values=>{
        const saved=await api('libraries/'+query(selectedLibrary.id)+'/content/'+query(entry.id));
        const item=saved.entry;
        Object.assign(item.definition,{
          name:values.name,icon:values.icon,
          description:values.description,tags:tagsFrom(values.tags)
        });
        await updateLibrary('/content/'+query(entry.id),'PUT',{entry:item});
      }
    });
  }
  function editChoiceRule(existing=null){
    const rule=existing??{id:'choice_'+Math.random().toString(36).slice(2,10),
      name:'New choice',description:'',tags:[],count:1,offerCount:3,
      trigger:{kind:'manual'},automatic:false,repeatable:false};
    editDialog({
      title:existing?'Edit choice or action':'Add choice or action',
      description:'Offer tagged content as a player choice. Conditions can unlock a choice, and an action can offer or automatically grant content.',
      fields:[
        {key:'id',label:'Rule ID',value:rule.id,required:true},
        {key:'name',label:'Player-facing name',value:rule.name,required:true},
        {key:'description',label:'Explanation',value:rule.description??'',type:'textarea'},
        {key:'tags',label:'Search tags',value:(rule.tags??[]).join(', '),
          help:'All listed tags must match. Example: level2, martial.'},
        {key:'count',label:'Number player picks',type:'number',value:String(rule.count)},
        {key:'offerCount',label:'Number of offers',type:'number',value:String(rule.offerCount)},
        {key:'trigger',label:'When available',type:'select',value:rule.trigger.kind,
          options:[['manual','Manually available'],['condition','When a character condition is true'],
            ['action','When the player uses an action']]},
        {key:'conditionPath',label:'Condition value path',value:rule.trigger.path??'',
          help:'For a condition trigger, use a full property.field path such as level.value.'},
        {key:'conditionOp',label:'Condition comparison',type:'select',
          value:rule.trigger.op??'gte',
          options:[['truthy','Truthful'],['eq','Equals'],['gte','At least'],
            ['gt','Greater than'],['lte','At most'],['lt','Less than'],['ne','Not equal']]},
        {key:'conditionValue',label:'Compare against',value:JSON.stringify(rule.trigger.value??2)},
        {key:'actionId',label:'Action ID',value:rule.trigger.actionId??'',
          help:'For action triggers. This becomes a playable action button.'},
        {key:'automatic',label:'Automatically grant matching content',type:'select',
          value:String(!!rule.automatic),options:[['false','Player chooses'],['true','Grant first eligible entries']]},
        {key:'repeatable',label:'Allow repeated grants',type:'select',
          value:String(!!rule.repeatable),options:[['false','Once per trigger key'],['true','Repeatable']]},
        {key:'repeatKey',label:'Repeat when this value changes (optional)',
          value:rule.repeatKey??'',help:'E.g. level.value to offer a new choice at each new level.'}
      ],
      onSave:async values=>{
        const trigger=values.trigger==='condition'?{
          kind:'condition',path:values.conditionPath,op:values.conditionOp,
          ...(values.conditionOp==='truthy'?{}:{value:parseLiteral(values.conditionValue)})
        }:values.trigger==='action'?{kind:'action',actionId:values.actionId}:{kind:'manual'};
        await updateLibrary('/choices','POST',{rule:{
          id:values.id,name:values.name,description:values.description,
          tags:tagsFrom(values.tags),count:Number(values.count),
          offerCount:Number(values.offerCount),trigger,
          automatic:values.automatic==='true',
          repeatable:values.repeatable==='true',
          ...(plain(values.repeatKey)?{repeatKey:plain(values.repeatKey)}:{})
        }});
      }
    });
  }
  function parseLiteral(value){
    try{return JSON.parse(value);}catch{return value;}
  }
  function openFriends(){
    delete $('friends-dialog-content').dataset.sharing;
    $('friends-dialog-title').textContent='Friends';
    renderFriends();show(friendsDialog);
  }
  function renderFriends(){
    const host=$('friends-dialog-content');host.replaceChildren();
    heading(host,'Friends','Find a friend by username or shareable contact code. Both players must accept.');
    if(friends.code){
      const ownCode=el('div',null,'friend-code');
      ownCode.append(el('span','Your friend code: '+friends.code));
      action(ownCode,'Copy code',async()=>{
        try{
          await navigator.clipboard.writeText(friends.code);
          notify('Friend code copied');
        }catch{notify('Copy this code: '+friends.code);}
      });
      host.append(ownCode);
    }
    action(host,'+ Send friend request',()=>editDialog({
      title:'Add friend',
      description:'Enter a username or an AJ- contact code shared by another player.',
      fields:[{key:'identifier',label:'Username or friend code',required:true,
        help:'Friend codes begin with AJ-. You can also enter the exact username.'}],
      onSave:async({identifier})=>{
        const value=String(identifier).trim();
        const payload=/^AJ-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}$/.test(value)
          ? {code:value}:{username:value};
        await api('friends/requests','POST',payload);
        await refresh();renderFriends();notify('Friend request sent');
      }
    }),'primary');
    const playerSearch=el('section',null,'community-friend-search');
    const searchLabel=el('label','Search usernames (at least 2 letters)');
    const searchInput=el('input');
    searchInput.type='search';
    searchInput.placeholder='Type part of a username';
    searchInput.setAttribute('aria-label','Search for players by username');
    const results=el('div',null,'community-dialog-content');
    const lookup=async()=>{
      const q=plain(searchInput.value);
      if(q.length<2){notify('Enter at least 2 username characters',true);return;}
      const found=await api('friends/search?q='+query(q));
      results.replaceChildren();
      if(!found.users.length)results.append(note('No matching usernames.'));
      for(const person of found.users){
        listEntry(results,person.username,'Account match',[
          ['Send request',async()=>{
            await api('friends/requests','POST',{username:person.username});
            await refresh();renderFriends();notify('Friend request sent');
          }]
        ]);
      }
    };
    searchLabel.append(searchInput);
    playerSearch.append(searchLabel);
    action(playerSearch,'Search players',lookup,'accent');
    playerSearch.append(results);
    host.append(playerSearch);
    heading(host,'Accepted friends');
    for(const friend of friends.friends){
      listEntry(host,friend.username,'Can view characters shared with friends.',
        [['Remove friendship',async()=>{
          await api('friends/'+query(friend.id),'DELETE',{});await refresh();renderFriends();
        }]]);
    }
    heading(host,'Incoming requests');
    for(const incoming of friends.incoming){
      listEntry(host,incoming.username,'Wants to be friends',[
        ['Accept',async()=>{
          await api('friends/requests/'+query(incoming.id)+'/accept','POST',{});
          await refresh();renderFriends();
        }],
        ['Decline',async()=>{
          await api('friends/requests/'+query(incoming.id)+'/decline','POST',{});
          await refresh();renderFriends();
        }]
      ]);
    }
    heading(host,'Outgoing requests');
    for(const pending of friends.outgoing)host.append(note('Waiting for '+pending.username));
  }
  function onSharingSaved(result){
    onCharacterSaved(result.character);
    renderSharing();
  }
  function openSharing(){
    if(!state.current || state.current.permission!=='owner')throw Error('Only the owner can share a character');
    $('friends-dialog-content').dataset.sharing='true';
    $('friends-dialog-title').textContent='Share '+state.current.name;
    renderSharing();show(friendsDialog);
  }
  function renderSharing(){
    const record=state.current;
    if(!record)return;
    const host=$('friends-dialog-content');host.replaceChildren();
    heading(host,'Who can see this character?',
      'Look allows viewing only. Play lets a friend change values, add items and move cards. Only the owner controls permissions.');
    const visibility=record.sharing?.visibility??'private';
    const visibilityRow=el('div',null,'community-row-actions');
    for(const [mode,label] of [
      ['private','Private'],['friends','Friends can look'],['link','Link-only viewing']
    ]){
      action(visibilityRow,(visibility===mode?'✓ ':'')+label,async()=>{
        const result=await api('characters/'+query(record.id)+'/sharing','POST',{
          revision:record.revision,visibility:mode
        });
        onSharingSaved(result);
        if(result.url)displayLink($('friends-dialog-content'),result.url);
      });
    }
    host.append(visibilityRow);
    if(visibility==='link')host.append(note('Create/rotate a new link to copy it. Older links stop working.'));
    heading(host,'Specific Look or Play permissions',
      'Permissions can be granted only to accepted friends. Removing a friendship also removes access.');
    action(host,'+ Grant friend permission',()=>editDialog({
      title:'Grant character access',description:'Look is read-only. Play can edit the character but never change its sharing settings.',
      fields:[
        {key:'username',label:'Friend username',required:true,
          type:'select',options:[['','Choose friend'],...friends.friends.map(x=>[x.username,x.username])]},
        {key:'role',label:'Permission',type:'select',value:'look',
          options:[['look','Look — view only'],['play','Play — edit character']]}
      ],
      onSave:async values=>{
        const result=await api('characters/'+query(record.id)+'/grants','POST',{
          revision:record.revision,...values
        });
        onSharingSaved(result);
      }
    }));
    for(const grant of record.sharing?.grants??[]){
      const friend=friends.friends.find(x=>x.id===grant.userId);
      listEntry(host,(friend?.username??grant.userId)+' · '+grant.role,
        grant.role==='play'?'May edit values and layout':'May view only',[
          ['Revoke',async()=>{
            const result=await api('characters/'+query(record.id)+'/grants/'+query(grant.userId),
              'DELETE',{revision:record.revision});
            onSharingSaved(result);
          }]
        ]);
    }
  }
  async function refreshChoices(){
    const record=state.current;
    const host=$('player-choices'),panel=$('player-choice-panel');
    host.replaceChildren();panel.hidden=true;
    if(!record?.libraryId||record.permission==='look'||!state.user)return;
    let result;
    try{result=await api('characters/'+query(record.id)+'/choices');}
    catch(error){toastError(error);return;}
    if(state.current?.id!==record.id)return;
    const {choices=[],actions=[]}=result;
    if(!choices.length&&!actions.length)return;
    panel.hidden=false;
    for(const offer of choices){
      const block=el('div',null,'player-choice-card');
      heading(block,offer.rule.name,offer.rule.description||
        'Select '+offer.rule.count+' from '+offer.options.length+' available entries.');
      const options=el('div',null,'player-choice-options');
      const selected=new Set();
      for(const entry of offer.options){
        const label=el('label',null,'player-choice-option');
        const input=el('input');
        input.type=offer.rule.count===1?'radio':'checkbox';
        input.name='choice-'+offer.rule.id;input.value=entry.id;
        input.addEventListener('change',()=>{
          if(offer.rule.count===1)selected.clear();
          if(input.checked)selected.add(entry.id);else selected.delete(entry.id);
        });
        label.append(input,el('strong',(entry.icon??'✦')+' '+entry.name),
          el('span',entry.description??'','hint'));
        options.append(label);
      }
      block.append(options);
      action(block,'Learn selected '+offer.rule.count,async()=>{
        const ids=[...selected];
        if(ids.length!==offer.rule.count)throw Error('Select exactly '+offer.rule.count+' entries');
        const result=await api('characters/'+query(record.id)+'/choices/'+query(offer.rule.id),
          'POST',{revision:state.current.revision,definitionIds:ids});
        onCharacterSaved(result.character);
        await refreshChoices();
        notify('Choice added to your character');
      },'primary');
      host.append(block);
    }
    for(const actionSpec of actions){
      const block=el('div',null,'player-choice-card');
      heading(block,actionSpec.name,actionSpec.description);
      action(block,'Use action: '+actionSpec.name,async()=>{
        const result=await api('characters/'+query(record.id)+'/actions/'+query(actionSpec.id),
          'POST',{revision:state.current.revision});
        onCharacterSaved(result.character);
        await refreshChoices();
        notify(result.granted?.length?'Action granted library content':'Action offered a player choice');
      });
      host.append(block);
    }
  }
  async function openLinkedLibrary(token){
    linkedToken=token;
    await openLibrary(null,token);
  }

  $('library-dialog-close').addEventListener('click',()=>close(libDialog));
  $('friends-dialog-close').addEventListener('click',()=>close(friendsDialog));
  $('browse-libraries').addEventListener('click',()=>browse('public'));
  $('library-my-tab').addEventListener('click',()=>browse('my'));
  $('library-public-tab').addEventListener('click',()=>browse('public'));
  $('friends-menu').addEventListener('click',openFriends);
  $('share-character').addEventListener('click',openSharing);
  $('create-library').addEventListener('click',()=>editDialog({
    title:'Create game library',description:'A game library separates its starting character template from reusable searchable content.',
    fields:[
      {key:'name',label:'Game name',required:true},
      {key:'description',label:'Short game description',type:'textarea'}
    ],
    onSave:async values=>{
      const result=await api('libraries','POST',values);
      await refresh();
      await openLibrary(result.library.id);
    }
  }));
  $('new-character-library').addEventListener('change',()=>{
    $('new-character-link-row').hidden=$('new-character-library').value!=='__link';
  });
  reset();
  return {refresh,reset,refreshChoices,fillCreateGameOptions,creationFields,
    openLinkedLibrary,openLibrary,openSharing,renderSidebar};
}
