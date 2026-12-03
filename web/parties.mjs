/**
 * Authenticated Party dashboard. The server owns every party, invitation,
 * membership and character reference. This page never fabricates demo heroes.
 */
const $ = id => document.getElementById(id);
const state = {
  user: null,
  parties: [],
  invitations: [],
  friends: [],
  characters: [],
  activeId: new URLSearchParams(location.search).get('party'),
  active: null,
  theme: 'dark'
};

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = String(text);
  if (className) element.className = className;
  return element;
}
function message(text, isError = false) {
  const status = $('party-status');
  status.hidden = !text;
  status.textContent = text || '';
  status.classList.toggle('error', isError);
}
function handle(action) {
  return async event => {
    try {
      await action(event);
    } catch (error) {
      message(error.message ?? String(error), true);
      if (/revision changed|refresh|reload/i.test(String(error.message))) {
        await refresh().catch(() => {});
      }
    }
  };
}
function control(text, action, className) {
  const button = node('button', text, className);
  button.type = 'button';
  button.addEventListener('click', handle(action));
  return button;
}
function link(text, href) {
  const anchor = node('a', text, 'party-link-button');
  anchor.href = href;
  return anchor;
}
function caption(text) {
  return node('p', text, 'hint');
}
function section(title, description) {
  const wrapper = node('section', undefined, 'party-block');
  wrapper.append(node('h3', title));
  if (description) wrapper.append(caption(description));
  return wrapper;
}
function row(host, name, description, actions) {
  const wrapper = node('div', undefined, 'party-person');
  const label = node('div');
  label.append(node('strong', name));
  if (description) label.append(node('small', description));
  wrapper.append(label);
  if (actions.length) {
    const controls = node('div', undefined, 'party-actions');
    controls.append(...actions);
    wrapper.append(controls);
  }
  host.append(wrapper);
}
/** A themed native dialog: one consistent interaction for rename and destructive actions. */
function askParty({title,description,inputValue,confirmLabel='Confirm',danger=false}) {
  const dialog=$('party-dialog');
  dialog.returnValue='';
  $('party-dialog-title').textContent=title;
  $('party-dialog-description').textContent=description;
  const field=$('party-dialog-field');
  const input=$('party-dialog-input');
  field.hidden=inputValue===undefined;
  input.value=inputValue??'';
  const confirmButton=$('party-dialog-confirm');
  confirmButton.textContent=confirmLabel;
  confirmButton.classList.toggle('danger',danger);
  confirmButton.classList.toggle('primary',!danger);
  return new Promise(resolve=>{
    const onClose=()=>{
      dialog.removeEventListener('close',onClose);
      if(dialog.returnValue!=='confirm')resolve(null);
      else resolve(inputValue===undefined?true:input.value.trim());
    };
    dialog.addEventListener('close',onClose);
    dialog.showModal();
    if(inputValue!==undefined)input.focus();
  });
}
function labeledSelect(label, choices) {
  const box = node('label', label);
  const select = node('select');
  for (const [value, title] of choices) {
    const option = node('option', title);
    option.value = value;
    select.append(option);
  }
  box.append(select);
  return {box, select};
}
async function api(path, method = 'GET', body) {
  const response = await fetch('/api/' + path, {
    method,
    headers: body === undefined ? {} : {'content-type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) {
    throw Error(data.error ?? 'Party request failed');
  }
  return data;
}
function setTheme(theme) {
  state.theme = theme;
  document.body.dataset.theme = theme;
  $('party-theme').textContent = theme === 'dark' ? '☼ Light' : '☾ Dark';
  try { localStorage.setItem('ajourney-theme', theme); } catch {}
}
function renderInvitations() {
  const host = $('party-invitations');
  host.replaceChildren();
  if (!state.invitations.length) {
    host.append(caption('No invitations waiting.'));
    return;
  }
  for (const invite of state.invitations) {
    const card = node('div', undefined, 'party-invite');
    const label = node('div');
    label.append(node('strong', invite.name));
    label.append(node('small', 'Invited by ' + invite.owner));
    const actions = node('div', undefined, 'party-actions');
    for (const [verb, action] of [['Accept', 'accept'], ['Decline', 'decline']]) {
      actions.append(control(verb, async () => {
        const answer = await api('parties/' + encodeURIComponent(invite.id) +
          '/invitations/' + action, 'POST', {revision: invite.revision});
        if (action === 'accept') state.activeId = answer.party.id;
        await refresh();
        message(action === 'accept' ? 'You joined ' + invite.name : 'Invitation declined');
      }, verb === 'Accept' ? 'primary' : ''));
    }
    card.append(label, actions);
    host.append(card);
  }
}
function renderList() {
  const host = $('party-list');
  host.replaceChildren();
  for (const party of state.parties) {
    const b = control(party.name, async () => {
      state.activeId = party.id;
      await loadActive();
    }, 'party-entry' + (party.id === state.activeId ? ' selected' : ''));
    b.append(node('small', party.memberCount + ' members · ' + party.characterCount +
      ' characters · ' + (party.role === 'owner' ? 'GM' : 'Member')));
    host.append(b);
  }
  if (!state.parties.length) host.append(caption('You have not joined any parties yet.'));
}
async function change(path, method, extra = {}) {
  if (!state.active) return;
  const id = state.active.id;
  await api('parties/' + encodeURIComponent(id) + path, method, {
    revision: state.active.revision, ...extra
  });
  await refresh();
}
function renderDetail() {
  const host = $('party-detail');
  host.replaceChildren();
  const party = state.active;
  if (!party) {
    const empty = node('div', undefined, 'party-empty');
    empty.append(node('span', '✧', 'party-ornament'));
    empty.append(node('h2', 'Your next adventure'));
    empty.append(caption('Choose a party or create a new one to invite your friends.'));
    host.append(empty);
    return;
  }
  const owner = party.role === 'owner';
  const heading = node('div', undefined, 'party-detail-heading');
  const title = node('div');
  title.append(node('span', 'PARTY · ' + (owner ? 'GAME MASTER' : 'MEMBER'), 'eyebrow'));
  title.append(node('h2', party.name));
  title.append(caption(party.description || 'A shared adventure.'));
  title.append(node('span', 'Created by ' + party.owner + ' · ' + party.memberCount +
    ' members', 'party-badge'));
  heading.append(title);
  const buttons = node('div', undefined, 'party-actions');
  if (owner) {
    buttons.append(control('Rename party', async () => {
      const name = await askParty({title:'Rename party',description:'Enter a new name for this party.',inputValue:party.name,confirmLabel:'Save name'});
      if (!name || name.trim() === party.name) return;
      await change('', 'PATCH', {name: name.trim()});
      message('Party renamed');
    }));
    buttons.append(control('Delete party', async () => {
      if (!await askParty({title:'Delete party?',description:'Delete '+party.name+' and revoke all invitations? This cannot be undone.',confirmLabel:'Delete party',danger:true})) return;
      await change('', 'DELETE');
      state.activeId = null;
      state.active = null;
      await refresh();
      message('Party deleted');
    }, 'danger'));
  } else {
    buttons.append(control('Leave party', async () => {
      if (!await askParty({title:'Leave party?',description:'Leave '+party.name+'? Your characters will be removed from the party too.',confirmLabel:'Leave party',danger:true})) return;
      await change('/members/' + encodeURIComponent(state.user.id), 'DELETE');
      state.activeId = null;
      state.active = null;
      await refresh();
      message('You left the party');
    }, 'danger'));
  }
  heading.append(buttons);
  host.append(heading);
  const columns = node('div', undefined, 'party-grid');
  const members = section('Party members',
    'Each player controls their own characters. Membership does not grant automatic Look or Play access.');
  for (const member of party.members) {
    const remove = owner && member.id !== party.ownerId
      ? [control('Remove', async () => {
        if (!await askParty({title:'Remove party member?',description:'Remove '+member.username+' and their characters from this party?',confirmLabel:'Remove',danger:true})) return;
        await change('/members/' + encodeURIComponent(member.id), 'DELETE');
        message('Party member removed');
      }, 'danger')]
      : [];
    row(members, member.username, member.id === party.ownerId ? 'Game master' : 'Player', remove);
  }
  if (owner) {
    const available = state.friends.filter(friend =>
      !party.members.some(member => member.id === friend.id) &&
      !party.pendingInvitations.some(invitation => invitation.id === friend.id));
    const {box, select} = labeledSelect('Invite an accepted friend',
      available.map(friend => [friend.username, friend.username]));
    members.append(box);
    const invite = control('Send party invitation', async () => {
      if (!select.value) throw Error('Choose a friend to invite');
      await change('/invitations', 'POST', {username: select.value});
      message('Party invitation sent');
    }, 'primary');
    invite.disabled = !available.length;
    members.append(invite);
    if (!available.length) members.append(caption('Add friends in Character Studio to invite them.'));
    if (party.pendingInvitations.length) {
      members.append(node('h3', 'Invitations pending'));
      for (const invitation of party.pendingInvitations) {
        members.append(caption('Waiting for ' + invitation.username));
      }
    }
  }
  columns.append(members);
  const characters = section('Characters in this party',
    'Members add their own characters. You can open a shared character sheet when its owner allows Look or Play.');
  for (const character of party.characters) {
    const actions = [];
    if (['owner','look','play'].includes(character.access)) {
      actions.push(link('Open sheet', '/?character=' + encodeURIComponent(character.id)));
    }
    if (owner || character.ownerId === state.user.id) {
      actions.push(control('Remove', async () => {
        await change('/characters/' + encodeURIComponent(character.id), 'DELETE');
        message('Character removed from the party');
      }));
    }
    row(characters, character.name,
      'Played by ' + character.owner +
      (character.access === 'none' ? ' · Sheet private; ask the owner for Look or Play permission' : ''),
      actions);
  }
  const selectable = state.characters.filter(character =>
    !party.characters.some(existing => existing.id === character.id));
  const {box, select} = labeledSelect('Add one of your characters',
    selectable.map(character => [character.id, character.name]));
  characters.append(box);
  const add = control('+ Add character to party', async () => {
    if (!select.value) throw Error('Choose your character');
    await change('/characters', 'POST', {characterId: select.value});
    message('Character added to the party');
  }, 'primary');
  add.disabled = !selectable.length;
  characters.append(add);
  if (!selectable.length) characters.append(caption('All your available characters are already in this party.'));
  columns.append(characters);
  host.append(columns);
}
async function loadActive() {
  const selected=state.activeId;
  if (!selected) {
    state.active=null;
  } else {
    try {
      const result=await api('parties/' + encodeURIComponent(selected));
      if (state.activeId !== selected) return;
      state.active=result.party;
    } catch {
      state.activeId=null;
      state.active=null;
    }
  }
  renderList();
  renderDetail();
}
async function refresh() {
  const [partyData, friendData, characters] = await Promise.all([
    api('parties'), api('friends'), api('characters')
  ]);
  state.parties=partyData.parties;
  state.invitations=partyData.invitations;
  state.friends=friendData.friends;
  state.characters=characters.characters;
  if (!state.parties.some(p=>p.id===state.activeId)) {
    state.activeId=state.parties[0]?.id??null;
  }
  renderInvitations();
  await loadActive();
}
$('party-create-form').addEventListener('submit',handle(async event=>{
  event.preventDefault();
  const name=$('party-name').value.trim();
  if (!name) throw Error('Enter a party name');
  const created=await api('parties','POST',{
    name,description:$('party-description').value
  });
  state.activeId=created.party.id;
  $('party-name').value='';
  $('party-description').value='';
  await refresh();
  message('Party created. Invite friends to join.');
}));
$('refresh-parties').addEventListener('click',handle(async()=>{
  await refresh();message('Parties refreshed');
}));
$('party-theme').addEventListener('click',()=>{
  setTheme(state.theme==='dark'?'light':'dark');
});
async function start() {
  try {
    setTheme(localStorage.getItem('ajourney-theme')==='light'?'light':'dark');
  } catch {setTheme('dark');}
  try {
    const session=await api('session');
    state.user=session.user;
    $('party-sign-in').hidden=true;
    $('party-app').hidden=false;
    await refresh();
  } catch (error) {
    state.user=null;
    $('party-app').hidden=true;
    $('party-sign-in').hidden=false;
    message('Sign in from the main Ajourney screen to manage parties.');
  }
}
start();
