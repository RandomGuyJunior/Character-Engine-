import { Engine } from '../dist/src/engine.js';
import { Encounter } from '../dist/src/encounter.js';
import { PartyRegistry } from '../dist/src/parties.js';
import { EncounterRounds } from '../dist/src/rounds.js';
const $ = id => document.getElementById(id);
const characterData = [
  ['theodore', 'Theodore Vale', 26, 30, 13, 15],
  ['mira', 'Mira', 18, 25, 11, 18],
  ['goblin', 'Goblin Warrior', 14, 20, 9, 13],
  ['scout', 'Goblin Scout', 12, 16, 16, 14],
  ['sentinel', 'Sentinel', 22, 22, 8, 12]
];
const engines = new Map(),
  names = new Map();
for (const [id, label, hp, maxHp, initiative, deftness] of characterData) {
  const engine = new Engine();
  engine.add({
    id: 'stats',
    fields: {
      hp: { type: 'number', value: hp },
      maxHp: { type: 'number', value: maxHp },
      initiative: { type: 'number', value: initiative },
      deftness: { type: 'number', value: deftness }
    }
  });
  engine.registerCondition({
    id: 'slow',
    contributions: [],
    duration: { event: 'round', ticks: 3 },
    reapply: 'refresh'
  });
  engines.set(id, engine);
  names.set(id, label);
}
const resolve = id => {
  const engine = engines.get(id);
  if (!engine) {
    throw Error('Character not found ' + id);
  }
  return engine;
};
const parties = new PartyRegistry();
const health = [{ id: 'health', label: 'HP', path: 'stats.hp', maximumPath: 'stats.maxHp' }];
parties.create({
  id: 'heroes',
  name: 'The Party',
  initiative: 'party',
  members: ['theodore', 'mira'],
  overview: health
});
parties.create({
  id: 'monsters',
  name: 'Monsters',
  initiative: 'individual',
  members: ['goblin', 'scout'],
  overview: health
});
let selected = 'heroes',
  encounter = null,
  rounds = null,
  nextParty = 1,
  nextField = 1;
// Only re-render the selected party's overview when one of its members changes.
for (const [id, engine] of engines) {
  engine.subscribeChanges(() => {
    if (selected && parties.get(selected)?.members.includes(id)) {
      renderOverview();
    }
  });
}
const included = new Set(['heroes', 'monsters']),
  rollScores = new Map(characterData.map(([id, , , , initiative]) => [id, Number(initiative)]));
const status = (message, error = false) => {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
};
const button = (text, handler, disabled = false) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.disabled = disabled;
  b.addEventListener('click', () => {
    try {
      handler();
    } catch (error) {
      status(String(error), true);
    }
  });
  return b;
};
function renderParties() {
  const list = $('party-list');
  list.replaceChildren();
  for (const party of parties.list()) {
    const b = button(party.name + ' · ' + party.members.length, () => {
      selected = party.id;
      render();
    });
    b.className = 'party-row' + (party.id === selected ? ' active' : '');
    list.append(b);
  }
  const available = $('available');
  available.replaceChildren();
  if (!selected) {
    return;
  }
  const current = parties.require(selected);
  for (const [id, label] of names) {
    const row = document.createElement('div');
    row.className = 'row';
    row.style.margin = '6px 0';
    const title = document.createElement('span');
    title.textContent = label;
    title.style.flex = '1';
    row.append(
      title,
      button(
        current.members.includes(id) ? 'Remove' : 'Add',
        () => {
          if (current.members.includes(id)) {
            parties.removeMember(selected, id);
          } else {
            parties.addMember(selected, id);
          }
          render();
        },
        !!rounds
      )
    );
    available.append(row);
  }
  const targets = $('encounter-parties');
  targets.replaceChildren();
  for (const party of parties.list()) {
    const label = document.createElement('label');
    label.className = 'row';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = included.has(party.id);
    check.disabled = !!rounds;
    check.addEventListener('change', () => {
      if (check.checked) {
        included.add(party.id);
      } else {
        included.delete(party.id);
      }
      renderRolls();
    });
    label.append(
      check,
      document.createTextNode(' ' + party.name + ' (' + party.members.length + ')')
    );
    targets.append(label);
  }
}
function renderOverview() {
  const party = selected ? parties.require(selected) : undefined;
  $('selected-info').textContent = party
    ? party.name + ' · ' + party.members.length + ' members'
    : 'Select a party';
  $('initiative-mode').disabled = !party || !!rounds;
  $('initiative-mode').value = party?.initiative ?? 'party';
  const fields = $('overview-fields');
  fields.replaceChildren();
  if (!party) {
    return;
  }
  for (const field of party.overview) {
    const row = document.createElement('div');
    row.className = 'field-row';
    const label = document.createElement('strong');
    label.textContent = field.label;
    const path = document.createElement('small');
    path.textContent = field.path;
    const maximum = document.createElement('small');
    maximum.textContent = field.maximumPath ?? '—';
    row.append(
      label,
      path,
      maximum,
      button('×', () => {
        parties.setOverview(
          selected,
          parties.require(selected).overview.filter(x => x.id !== field.id)
        );
        render();
      })
    );
    fields.append(row);
  }
  const host = $('member-overview');
  host.replaceChildren();
  for (const member of parties.overview(selected, resolve)) {
    const card = document.createElement('div');
    card.className = 'member';
    const heading = document.createElement('strong');
    heading.textContent = names.get(member.id) ?? member.id;
    card.append(heading);
    for (const field of party.overview) {
      const value = member.values[field.id];
      const line = document.createElement('div');
      line.className = 'row';
      const title = document.createElement('span');
      title.textContent = field.label + ':';
      const number = document.createElement('span');
      number.textContent =
        String(value.value ?? '—') + (value.maximum === undefined ? '' : ' / ' + value.maximum);
      line.append(title, number);
      card.append(line);
      if (
        typeof value.value === 'number' &&
        typeof value.maximum === 'number' &&
        value.maximum > 0
      ) {
        const track = document.createElement('div');
        track.className = 'meter';
        const fill = document.createElement('span');
        fill.style.width = Math.max(0, Math.min(100, (100 * value.value) / value.maximum)) + '%';
        track.append(fill);
        card.append(track);
      }
    }
    host.append(card);
  }
}
function renderRolls() {
  const host = $('rolls');
  host.replaceChildren();
  if ($('score-source').value !== 'provided') {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  const actors = new Set();
  for (const id of included) {
    for (const actor of parties.get(id)?.members ?? []) {
      actors.add(actor);
    }
  }
  for (const id of actors) {
    const label = document.createElement('label');
    label.textContent = 'Initiative roll · ' + names.get(id);
    const input = document.createElement('input');
    input.type = 'number';
    input.step = 'any';
    input.value = rollScores.get(id) ?? 0;
    input.disabled = !!rounds;
    input.addEventListener('change', () => rollScores.set(id, Number(input.value)));
    host.append(label, input);
  }
}
function renderConditions() {
  const select = $('condition-target');
  const selected = select.value;
  select.replaceChildren();
  const actorIds = rounds ? [...new Set(rounds.turns().map(slot => slot.rolledBy))] : [];
  for (const id of actorIds) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = names.get(id) ?? id;
    option.selected = id === selected;
    select.append(option);
  }
  select.disabled = !rounds;
  $('apply-slow').disabled = !rounds;
  const active = [];
  for (const id of actorIds) {
    const remaining = resolve(id).merging.getCondition('slow-demo-' + id)?.remaining;
    if (remaining !== undefined) {
      active.push(
        (names.get(id) ?? id) +
          ': Slow (' +
          remaining +
          ' round' +
          (remaining === 1 ? '' : 's') +
          ')'
      );
    }
  }
  $('condition-status').textContent = active.length
    ? active.join(' · ')
    : 'No active demonstration conditions.';
}
function renderTurns() {
  $('round-number').textContent = rounds?.round || '—';
  const list = $('turns');
  list.replaceChildren();
  $('next-round').disabled = !rounds || !!rounds.currentTurn();
  $('complete-turn').disabled = !rounds || !rounds.currentTurn();
  renderConditions();
  if (!rounds) {
    return;
  }
  const current = rounds.currentTurn();
  for (const slot of rounds.turns()) {
    const box = document.createElement('div');
    box.className =
      'slot' + (current?.id === slot.id ? ' current' : '') + (slot.completed ? ' done' : '');
    const row = document.createElement('div');
    row.className = 'row';
    const title = document.createElement('strong');
    title.textContent = '#' + slot.order + ' · ' + slot.score;
    const owner = document.createElement('span');
    owner.textContent =
      slot.owner.kind === 'party'
        ? (parties.get(slot.owner.id)?.name ?? slot.owner.id) + ' slot'
        : (names.get(slot.owner.id) ?? slot.owner.id);
    row.append(title, owner);
    box.append(row);
    const info = document.createElement('small');
    info.textContent = slot.completed
      ? 'Completed'
      : slot.assigned
        ? 'Acting: ' + (names.get(slot.assigned) ?? slot.assigned)
        : 'Unassigned party slot';
    box.append(info);
    if (current?.id === slot.id && slot.owner.kind === 'party') {
      const select = document.createElement('select');
      const placeholder = document.createElement('option');
      placeholder.textContent = 'Choose this round’s actor';
      placeholder.value = '';
      select.append(placeholder);
      const already = new Set(
        rounds
          .turns()
          .filter(s => s.id !== slot.id)
          .map(s => s.assigned)
          .filter(Boolean)
      );
      for (const id of parties.require(slot.owner.id).members) {
        if (already.has(id)) {
          continue;
        }
        const option = document.createElement('option');
        option.value = id;
        option.textContent = names.get(id) ?? id;
        option.selected = slot.assigned === id;
        select.append(option);
      }
      select.addEventListener('change', () => {
        if (!select.value) {
          return;
        }
        try {
          rounds.assign(select.value);
          renderTurns();
          status('Assigned ' + names.get(select.value));
        } catch (error) {
          status(String(error), true);
        }
      });
      box.append(select);
    }
    list.append(box);
  }
}
function render() {
  renderParties();
  renderOverview();
  renderRolls();
  renderTurns();
  const locked = !!rounds;
  for (const id of [
    'create-party',
    'party-name',
    'start',
    'score-source',
    'initiative-field',
    'order',
    'tiebreak',
    'encounter-name'
  ]) {
    $(id).disabled = locked;
  }
}
$('create-party').addEventListener('click', () => {
  try {
    const title = $('party-name').value.trim();
    if (!title) {
      throw Error('Enter a party name');
    }
    let id;
    do {
      id = 'party_' + nextParty++;
    } while (parties.get(id));
    parties.create({ id, name: title, initiative: 'party', members: [], overview: health });
    selected = id;
    included.add(id);
    $('party-name').value = '';
    render();
  } catch (error) {
    status(String(error), true);
  }
});
$('initiative-mode').addEventListener('change', () => {
  if (!selected || rounds) {
    return;
  }
  try {
    parties.setInitiative(selected, $('initiative-mode').value);
    render();
  } catch (error) {
    status(String(error), true);
  }
});
$('add-overview').addEventListener('click', () => {
  if (!selected) {
    return;
  }
  try {
    const label = $('overview-label').value.trim(),
      path = $('overview-path').value.trim(),
      maximumPath = $('overview-max').value.trim();
    const next = {
      id: 'field_' + nextField++,
      label,
      path,
      ...(maximumPath ? { maximumPath } : {})
    };
    parties.setOverview(selected, [...parties.require(selected).overview, next]);
    $('overview-label').value = '';
    $('overview-path').value = '';
    $('overview-max').value = '';
    render();
  } catch (error) {
    status(String(error), true);
  }
});
$('score-source').addEventListener('change', renderRolls);
$('start').addEventListener('click', () => {
  try {
    const name = $('encounter-name').value.trim();
    if (!name) {
      throw Error('Encounter name is required');
    }
    const active = parties.list().filter(p => included.has(p.id));
    if (!active.length) {
      throw Error('Select a party to attach');
    }
    const target = new Encounter(name),
      session = new EncounterRounds(target);
    for (const party of active) {
      session.attachParty(party, resolve);
    }
    const field = $('initiative-field').value.trim();
    const source =
      $('score-source').value === 'provided'
        ? { kind: 'provided' }
        : { kind: 'field', path: field };
    const tie = $('tiebreak').value.trim();
    const initiative = {
      source,
      order: $('order').value,
      ...(tie ? { ties: [{ path: tie, order: 'highest' }] } : {})
    };
    session.start(initiative, Object.fromEntries(rollScores));
    encounter = target;
    rounds = session;
    status('Encounter started: all initiative slots are ready.');
    render();
  } catch (error) {
    status(String(error), true);
  }
});
$('complete-turn').addEventListener('click', () => {
  try {
    const slot = rounds.completeTurn();
    status((names.get(slot.assigned) ?? slot.assigned) + ' finished turn ' + slot.order);
    renderTurns();
  } catch (error) {
    status(String(error), true);
  }
});
$('apply-slow').addEventListener('click', () => {
  try {
    if (!rounds) {
      throw Error('Start an encounter first');
    }
    const actor = $('condition-target').value;
    if (!actor) {
      throw Error('Choose a character');
    }
    resolve(actor).applyCondition({
      id: 'slow-demo-' + actor,
      definition: 'slow',
      source: 'gm-demo'
    });
    renderConditions();
    status('Applied Slow to ' + (names.get(actor) ?? actor) + ' for 3 encounter rounds.');
  } catch (error) {
    status(String(error), true);
  }
});
$('next-round').addEventListener('click', () => {
  try {
    const number = rounds.nextRound();
    status('Round ' + number + ' begins; all participants’ round conditions ticked once.');
    renderTurns();
    renderOverview();
  } catch (error) {
    status(String(error), true);
  }
});
render();
