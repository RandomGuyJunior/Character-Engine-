import { createEncounterDemo, lifeSiphonInput } from '../dist/examples/encounter-life-siphon.js';
const encounter = createEncounterDemo(),
  definition = encounter.actions.get(lifeSiphonInput.definition);
const $ = id => document.getElementById(id);
const selected = {};
const labels = {
  mage: ['🪄', 'Mage'],
  knight: ['🛡️', 'Knight'],
  goblin1: ['👺', 'Goblin Scout'],
  goblin2: ['⚔️', 'Goblin Warrior']
};
let casted = false;
for (const slot of definition.targets) {
  selected[slot.id] = encounter
    .eligible(definition.id, slot.id, lifeSiphonInput.source)
    .slice(0, slot.min);
}
function renderRoster() {
  const host = $('roster');
  host.replaceChildren();
  for (const group of ['allies', 'enemies']) {
    const label = document.createElement('div');
    label.className = 'encounter-group-label';
    label.textContent = group.toUpperCase();
    host.append(label);
    const grid = document.createElement('div');
    grid.className = 'encounter-roster';
    for (const id of encounter.members(group)) {
      const engine = encounter.actor(id),
        hp = Number(engine.read('stats.hp')),
        max = Number(engine.read('stats.maxHp'));
      const card = document.createElement('article');
      card.className = 'actor-card';
      const head = document.createElement('div');
      head.className = 'actor-head';
      const avatar = document.createElement('span');
      avatar.className = 'actor-avatar';
      avatar.textContent = labels[id]?.[0] ?? '◇';
      const box = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'actor-name';
      name.textContent = labels[id]?.[1] ?? id;
      const actorId = document.createElement('div');
      actorId.className = 'actor-id';
      actorId.textContent = id;
      box.append(name, actorId);
      head.append(avatar, box);
      const value = document.createElement('div');
      value.className = 'actor-stat';
      value.textContent = `Health ${hp} / ${max}`;
      const track = document.createElement('div');
      track.className = 'actor-track';
      const fill = document.createElement('div');
      fill.style.width = `${Math.max(0, Math.min(100, (hp / max) * 100))}%`;
      track.append(fill);
      card.append(head, value, track);
      grid.append(card);
    }
    host.append(grid);
  }
}
function renderSlots() {
  const host = $('slots');
  host.replaceChildren();
  for (const slot of definition.targets) {
    const section = document.createElement('section');
    section.className = 'slot-box';
    const title = document.createElement('h3');
    title.textContent = `${slot.id[0].toUpperCase() + slot.id.slice(1)} · ${slot.min === slot.max ? slot.min : `${slot.min}–${slot.max}`} target(s)`;
    const description = document.createElement('p');
    description.textContent = slot.group
      ? `Select from ${slot.group}`
      : 'Select any encounter character';
    const options = document.createElement('div');
    options.className = 'slot-options';
    for (const id of encounter.eligible(definition.id, slot.id, lifeSiphonInput.source)) {
      const button = document.createElement('button');
      button.className = 'target-pill';
      button.type = 'button';
      button.textContent = labels[id]?.[1] ?? id;
      button.disabled = casted;
      button.setAttribute('aria-pressed', String(selected[slot.id].includes(id)));
      button.onclick = () => {
        const current = selected[slot.id];
        if (current.includes(id)) {
          selected[slot.id] = current.filter(x => x !== id);
        } else if (current.length < slot.max) {
          selected[slot.id] = [...current, id];
        } else if (slot.max === 1) {
          selected[slot.id] = [id];
        }
        renderSlots();
      };
      options.append(button);
    }
    section.append(title, description, options);
    host.append(section);
  }
}
function renderHistory() {
  const text = encounter.log.join('\n');
  $('history').textContent = text || 'Select targets and use Life Siphon to create an operation.';
  renderRoster();
}
function resolve() {
  const result = encounter.run();
  renderHistory();
  const choice = $('choice');
  choice.replaceChildren();
  choice.hidden = true;
  if (result.status === 'waiting' && result.operation?.waiting) {
    const waiting = result.operation.waiting;
    choice.hidden = false;
    const title = document.createElement('strong');
    title.textContent = waiting.prompt;
    choice.append(title);
    for (const option of waiting.choices) {
      const button = document.createElement('button');
      button.textContent = option;
      button.type = 'button';
      button.onclick = () => {
        encounter.decide(result.operation.id, option);
        resolve();
      };
      choice.append(button);
    }
  }
  if (result.status === 'error') {
    $('history').textContent += `\nError: ${result.error}`;
  }
}
$('cast').onclick = () => {
  if (casted) {
    return;
  }
  try {
    encounter.submit({ ...lifeSiphonInput, targets: structuredClone(selected) });
    casted = true;
    $('cast').disabled = true;
    renderSlots();
    resolve();
  } catch (error) {
    $('history').textContent = String(error);
  }
};
$('reset').onclick = () => window.location.reload();
renderSlots();
renderHistory();
