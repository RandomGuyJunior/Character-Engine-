import { createDemo, light, dark } from '../dist/examples/fire-strike.js';
const $ = id => document.getElementById(id);
const { engine, presentation } = createDemo();
let theme = light,
  tab = 'overview',
  unsubscribe = [],
  layoutEditing = false,
  selectedItem = null;
const slotIds = new Map();
const icons = { heart: '♥', shield: '⬡', sword: '⚔' };
function updateTheme() {
  for (const [name, value] of Object.entries(theme.tokens)) {
    document.documentElement.style.setProperty(`--${name}`, String(value));
  }
  document.documentElement.style.colorScheme = theme.id === 'dark' ? 'dark' : 'light';
  $('theme-toggle').textContent = theme.id === 'dark' ? '☀ Light mode' : '☾ Dark mode';
  $('alternate-theme').textContent = theme.id === 'dark' ? 'Light' : 'Dark';
  if (theme.id === 'dark') {
    document.documentElement.style.setProperty('--panel', '#23262c');
    document.documentElement.style.setProperty('--page', '#1b1f25');
    document.documentElement.style.setProperty('--border', '#3b414c');
    document.documentElement.style.setProperty('--soft', '#2d323a');
  } else {
    for (const name of ['--panel', '--page', '--border', '--soft']) {
      document.documentElement.style.removeProperty(name);
    }
  }
}
function displayValue(value) {
  if (value === undefined || value === null) {
    return '—';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}
function moveInventoryItem(itemId, containerId) {
  const item = engine.properties.get(itemId);
  if (!item || item.metadata?.category !== 'item' || !item.fields.container) {
    return;
  }
  engine.transaction(() => {
    if (containerId === 'hand') {
      for (const other of engine.select({
        where: { category: 'item' },
        fields: { equipped: true }
      })) {
        if (other !== itemId && engine.require(other).fields.equipped) {
          engine.set(`${other}.equipped`, false);
        }
      }
    }
    engine.set(`${itemId}.container`, containerId);
    if (item.fields.equipped) {
      engine.set(`${itemId}.equipped`, containerId === 'hand');
    }
    const hand =
      engine.select({ where: { category: 'item' }, fields: { equipped: true } })[0] ?? '';
    engine.set('equipment.weapon', hand);
  });
  selectedItem = null;
  updateStatus();
}
function renderView(id, host, flash = false) {
  const view = presentation.view(id);
  host.hidden = !view.visible;
  host.replaceChildren();
  if (!view.visible) {
    return;
  }
  const el = document.createElement('article');
  el.className = `property-card ${view.type}${view.active === false ? ' inactive' : ''}`;
  const label = document.createElement('div');
  label.className = 'label';
  if (view.icon) {
    const i = document.createElement('span');
    i.textContent = icons[view.icon] ?? view.icon;
    label.append(i);
  }
  const title = document.createElement('span');
  title.textContent = view.text ?? view.id;
  label.append(title);
  if (view.type === 'collection') {
    el.classList.add('inventory-container');
    el.append(label);
    const containerId = String(presentation.elements.get(id)?.props?.container ?? '');
    const grid = document.createElement('div');
    grid.className = 'inventory-items';
    el.tabIndex = 0;
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', `Inventory container ${view.text ?? containerId}`);
    el.addEventListener('keydown', event => {
      if (event.target === el && selectedItem && event.key === 'Enter') {
        event.preventDefault();
        moveInventoryItem(selectedItem, containerId);
      }
    });
    for (const itemId of view.members ?? []) {
      const item = engine.require(itemId),
        card = document.createElement('div');
      card.className = 'inventory-item';
      card.draggable = true;
      card.dataset.propertyId = itemId;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', `Select ${item.name ?? itemId} for moving`);
      card.addEventListener('keydown', event => {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          selectedItem = selectedItem === itemId ? null : itemId;
          card.setAttribute('aria-pressed', String(selectedItem === itemId));
        }
      });
      const i = document.createElement('span');
      i.className = 'item-icon';
      i.textContent = String(item.metadata?.icon ?? '◈');
      const name = document.createElement('div');
      name.className = 'item-title';
      name.textContent = item.name ?? item.id;
      const details = document.createElement('small');
      details.textContent = `Damage ${displayValue(engine.read(`${itemId}.damage`))}`;
      card.append(i, name, details);
      card.addEventListener('dragstart', event => {
        event.dataTransfer?.setData('text/plain', itemId);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
        }
      });
      grid.append(card);
    }
    if (!view.members?.length) {
      const placeholder = document.createElement('p');
      placeholder.className = 'secondary';
      placeholder.textContent = 'Drop an item here';
      grid.append(placeholder);
    }
    el.append(grid);
    el.addEventListener('dragover', event => {
      event.preventDefault();
      el.classList.add('drop-active');
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'move';
      }
    });
    el.addEventListener('dragleave', event => {
      if (!el.contains(event.relatedTarget)) {
        el.classList.remove('drop-active');
      }
    });
    el.addEventListener('drop', event => {
      event.preventDefault();
      el.classList.remove('drop-active');
      const itemId = event.dataTransfer?.getData('text/plain');
      if (itemId) {
        moveInventoryItem(itemId, containerId);
      }
    });
  } else if (view.type === 'section') {
    el.classList.add('section');
    el.append(label);
    const arrow = document.createElement('span');
    arrow.className = 'arrow';
    arrow.textContent = view.expanded ? '⌄' : '›';
    el.append(arrow);
    el.addEventListener('click', () => presentation.setExpanded(id, !presentation.expanded(id)));
  } else if (view.type === 'text') {
    el.classList.add('text');
    if (id === 'warning') {
      el.classList.add('warning');
    }
    el.append(label);
  } else {
    el.append(label);
    const value = document.createElement('div');
    value.className = 'main-value';
    value.textContent = displayValue(view.value);
    el.append(value);
    if (view.type === 'resource') {
      const maximum = Number(view.values.maximum ?? 0);
      const current = Number(view.value ?? 0);
      const track = document.createElement('div');
      track.className = 'bar-track';
      const bar = document.createElement('div');
      bar.className = 'bar-value';
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, maximum ? current / maximum : 0))})`;
      track.append(bar);
      el.append(track);
      const caption = document.createElement('p');
      caption.className = 'secondary';
      caption.textContent = `${current} of ${maximum} · ${Math.round(maximum ? (100 * current) / maximum : 0)}%`;
      el.append(caption);
    }
  }
  if (view.animation && flash && theme.id === 'light') {
    el.classList.add('flash');
  }
  if (view.grid?.span) {
    host.style.gridColumn = `span ${Math.max(1, Math.min(2, view.grid.span))}`;
  }
  host.append(el);
  if (layoutEditing) {
    const controls = document.createElement('div');
    controls.className = 'layout-controls';
    for (const [symbol, offset, label] of [
      ['↑', -1, 'Move up'],
      ['↓', 1, 'Move down']
    ]) {
      const button = document.createElement('button');
      button.className = 'small';
      button.textContent = symbol;
      button.title = label;
      button.setAttribute('aria-label', `${label}: ${view.text ?? id}`);
      button.onclick = () => {
        const list = presentation.tabs.get(tab)?.elements ?? [];
        const index = list.indexOf(id);
        if (index >= 0) {
          presentation.moveElement(id, tab, index + offset);
        }
      };
      controls.append(button);
    }
    host.append(controls);
  }
}
function openTab(id) {
  tab = id;
  for (const off of unsubscribe) {
    off();
  }
  unsubscribe = [];
  $('tabs').replaceChildren();
  for (const t of presentation.tabs.values()) {
    const button = document.createElement('button');
    button.className = 'tab' + (t.id === tab ? ' active' : '');
    button.textContent = (t.id === tab ? '● ' : '○ ') + t.title;
    button.addEventListener('click', () => openTab(t.id));
    $('tabs').append(button);
  }
  const current = presentation.tabs.get(tab);
  $('tab-title').textContent = current.title;
  $('sheet').replaceChildren();
  slotIds.clear();
  const ids = [...current.elements];
  for (const id of ids) {
    const host = document.createElement('div');
    host.className = 'ui-host';
    host.dataset.elementId = id;
    if (id === 'extraInfo') {
      host.classList.add('nested-card');
    }
    $('sheet').append(host);
    slotIds.set(id, host);
    renderView(id, host);
    unsubscribe.push(
      presentation.subscribe(id, change => {
        renderView(id, host, change.reason === 'data');
      })
    );
  }
  $('element-count').textContent = `${current.elements.length} UI elements`;
}
function updateStatus() {
  $('attacker-hp').textContent = String(engine.read('attacker.hp'));
  $('character-count').textContent = `${engine.properties.size} properties`;
  $('toggle-resist').textContent = engine.active('heatResistance') ? 'Deactivate' : 'Activate';
  $('equip').textContent =
    engine.read('equipment.weapon') === 'ironSword' ? 'Equip steel' : 'Equip iron';
  $('timeline').replaceChildren();
  for (const line of engine.log.slice(-12)) {
    const entry = document.createElement('div');
    entry.className = 'timeline-item';
    entry.textContent = line;
    $('timeline').append(entry);
  }
  if (!engine.log.length) {
    const empty = document.createElement('div');
    empty.className = 'timeline-empty';
    empty.textContent = 'No operations yet. Launch Fire Strike to see the queue resolve.';
    $('timeline').append(empty);
  }
}
function runEngine() {
  const result = engine.run();
  $('run-status').textContent = result.status;
  const decision = result.operation?.waiting;
  if (result.status === 'waiting' && decision) {
    $('decision-prompt').textContent = decision.prompt;
    $('decision').classList.remove('hidden');
    $('accept').onclick = () => resolveDecision(result.operation.id, 'yes');
    $('decline').onclick = () => resolveDecision(result.operation.id, 'no');
  } else {
    $('decision').classList.add('hidden');
  }
  updateStatus();
}
function resolveDecision(id, choice) {
  engine.decide(id, choice);
  $('decision').classList.add('hidden');
  runEngine();
}
$('strike').onclick = () => {
  engine.submit({
    definition: 'fire_strike',
    source: 'attacker',
    target: 'defender',
    speed: 5,
    payload: {
      type: 'heat',
      potency: 1,
      amount: 10,
      hpPath: 'defender.hp',
      attackerHpPath: 'attacker.hp'
    }
  });
  runEngine();
};
$('equip').onclick = () => {
  const next = engine.read('equipment.weapon') === 'ironSword' ? 'steelSword' : 'ironSword';
  engine.transaction(() => {
    for (const id of ['ironSword', 'steelSword']) {
      engine.set(`${id}.equipped`, id === next);
      engine.set(`${id}.container`, id === next ? 'hand' : 'backpack');
    }
    engine.set('equipment.weapon', next);
  });
  updateStatus();
};
$('toggle-resist').onclick = () => {
  engine.activate('heatResistance', !engine.active('heatResistance'));
  updateStatus();
};
function switchTheme() {
  theme = theme.id === 'light' ? dark : light;
  presentation.setTheme(theme);
  updateTheme();
}
$('theme-toggle').onclick = switchTheme;
$('alternate-theme').onclick = switchTheme;
$('export-layout').onclick = () => {
  $('snapshot-title').textContent = 'Independent UI layout JSON';
  $('layout-json').textContent = JSON.stringify(presentation.exportLayout(), null, 2);
  $('json-dialog').showModal();
};
$('export-game').onclick = () => {
  $('snapshot-title').textContent = 'Complete game snapshot (no UI layout)';
  $('layout-json').textContent = JSON.stringify(engine.exportGame(), null, 2);
  $('json-dialog').showModal();
};
$('layout-mode').onclick = () => {
  layoutEditing = !layoutEditing;
  $('layout-mode').textContent = layoutEditing ? 'Finish editing' : 'Edit layout';
  openTab(tab);
};
presentation.subscribeLayout(() => openTab(tab));
$('close-dialog').onclick = () => $('json-dialog').close();
updateTheme();
openTab('overview');
updateStatus();
