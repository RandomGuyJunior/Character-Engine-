import { Engine } from '../dist/src/engine.js';
import { Presentation } from '../dist/src/presentation.js';
import {
  FEATURES,
  linkedProperties,
  elementFeatures,
  fieldSuggestions,
  interpolate,
  valueForLinkedPath,
  isChangedValue,
  addFeature,
  removeFeature
} from './sheet-features.mjs';
import {
  PART_KINDS,
  PART_PLACEMENTS,
  COMPONENT_DESCRIPTIONS,
  BAR_LABEL_PLACEMENTS,
  BAR_CAPTION_PLACEMENTS,
  DISPLAY_MODES,
  CONDITIONAL_OPERATORS,
  displayParts,
  displayMode,
  effectiveDetailMode,
  visibleParts,
  newPart,
  movePart,
  hexColor,
  upgradeLegacyElement,
  validDropReference
} from './composable-parts.mjs';
import { renderComposedCard, renderFocusedContent } from './composable-renderer.mjs';
import {
  compileFormula,
  parseAuthoredValue,
  resolveFormulaReference
} from './formula-language.mjs';
import { FormulaSuggestionIndex } from './formula-index.mjs';
import { formatFormula } from './formula-display.mjs';
import { PROPERTY_VALUE_TYPES, authoredFieldConfig } from './value-input.mjs';
import { createStudioControls } from './studio-controls.mjs';
import { setupCommunityUI } from './community-ui.mjs';

const $ = id => document.getElementById(id);
// -- Canonical Studio state; browser widgets receive it through dependency injection --
const state = {
  user: null,
  guest: false,
  characters: [],
  current: null,
  engine: null,
  presentation: null,
  edit: false,
  tab: 'overview',
  selected: null,
  expanded: new Set(),
  authMode: 'login',
  theme: 'dark',
  uiLinks: new Map(),
  cardNodes: new Map(),
  focusedId: null,
  drag: null,
  formulaIndex: new FormulaSuggestionIndex()
};
const {
  el,
  notify,
  dismissToast,
  field,
  button,
  selectField,
  helpLabel,
  editDialog,
  confirmDialog,
  attachVariableCompletion,
  attachFormulaCompletion,
  pretty,
  api
} = createStudioControls({ $, state, fieldSuggestions, hexColor });
const community = setupCommunityUI({
  $, state, api, el, button, editDialog, notify,
  onCharacterSaved: record => { hydrate(record); render(); },
  onSelectCharacter: id => selectCharacter(id),
  onCreateCharacter: game => openCreate(game),
  onHydratedCharacter: () => render()
});
function setTheme(value) {
  state.theme = value;
  document.body.dataset.theme = value;
  $('theme').textContent = value === 'dark' ? '☼ Light' : '☾ Dark';
  try {
    localStorage.setItem('ajourney-theme', value);
  } catch {}
}
$('theme').addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));
try {
  setTheme(localStorage.getItem('ajourney-theme') === 'light' ? 'light' : 'dark');
} catch {
  setTheme('dark');
}
function authMode(mode) {
  state.authMode = mode;
  $('login-tab').classList.toggle('selected', mode === 'login');
  $('register-tab').classList.toggle('selected', mode === 'register');
  $('auth-title').textContent = mode === 'login' ? 'Welcome back' : 'Create your account';
  $('auth-submit').textContent = mode === 'login' ? 'Sign in' : 'Create account';
  $('password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('password').minLength = mode === 'login' ? 1 : 12;
}
$('login-tab').addEventListener('click', () => authMode('login'));
$('register-tab').addEventListener('click', () => authMode('register'));
$('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const result = await api(state.authMode === 'login' ? 'login' : 'register', 'POST', {
      username: $('username').value,
      password: $('password').value
    });
    $('password').value = '';
    state.user = result.user;
    state.guest = false;
    await enterStudio();
  } catch (e) {
    notify(e.message, true);
  }
});
$('logout').addEventListener('click', async () => {
  try {
    await api('logout', 'POST', {});
  } catch {}
  closeFocus();
  state.user = null;
  state.guest = false;
  state.current = null;
  community.reset();
  state.characters = [];
  disposeEngine();
  $('auth-screen').hidden = false;
  $('studio').hidden = true;
  $('logout').hidden = true;
  $('party-nav').hidden = true;
});
// -- Authentication, character library and server-backed editing --
async function enterStudio() {
  $('auth-screen').hidden = true;
  $('studio').hidden = false;
  $('logout').hidden = false;
  $('party-nav').hidden = false;
  $('account-label').textContent = state.user.username + "'s characters";
  await refreshLibrary();
  await community.refresh();
}
async function refreshLibrary() {
  const { characters } = await api('characters');
  state.characters = characters;
  renderLibrary();
  if (!state.current) {
    $('empty-state').hidden = false;
    $('character-area').hidden = true;
  }
}
function renderLibrary() {
  const host = $('characters');
  host.replaceChildren();
  for (const character of state.characters) {
    const link = button(
      character.name,
      () => selectCharacter(character.id),
      'character-link' + (character.id === state.current?.id ? ' selected' : '')
    );
    host.append(link);
  }
  if (!state.characters.length) {
    host.append(el('p', 'No characters yet.', 'hint'));
  }
}
function disposeEngine() {
  state.presentation?.dispose();
  state.presentation = null;
  state.engine = null;
}
function hydrate(record, mutations = null) {
  const sameCharacter = state.formulaIndex.characterId === record.id;
  disposeEngine();
  state.current = record;
  state.engine = Engine.fromGame(record.game);
  if (sameCharacter && Array.isArray(mutations)) {
    state.formulaIndex.update(state.engine, mutations);
  } else {
    state.formulaIndex.load(state.engine, record.id);
  }
  state.presentation = new Presentation(state.engine, record.sheet, { id: 'studio', tokens: {} });
  if (!record.sheet.tabs.some(t => t.id === state.tab)) {
    state.tab = record.sheet.tabs[0]?.id ?? 'overview';
  }
  // UI cards are read-only projections; recompute only when a *linked*
  // property's field value changes. No UI-element dependency nodes are added
  // to the character's mathematical graph.
  state.engine.subscribeChanges(changes => {
    const changed = new Set();
    for (const change of changes) {
      if (isChangedValue(change)) {
        const sep = change.path.lastIndexOf('.');
        if (sep < 0) {
          continue;
        }
        for (const id of state.uiLinks.get(change.path.slice(0, sep)) ?? []) {
          changed.add(id);
        }
      }
    }
    for (const id of changed) {
      refreshCard(id);
    }
  });
}
async function selectCharacter(id) {
  try {
    const { character } = await api('characters/' + encodeURIComponent(id));
    closeFocus();
    state.selected = null;
    state.edit = false;
    state.expanded.clear();
    hydrate(character);
    render();
    await community.refreshChoices();
  } catch (e) {
    notify(e.message, true);
  }
}
async function edit(mutations, other = {}) {
  if (!state.current) {
    throw Error('Select a character first');
  }
  const id = state.current.id;
  try {
    const { character } = await api('characters/' + encodeURIComponent(id), 'PATCH', {
      revision: state.current.revision,
      mutations,
      ...other
    });
    hydrate(character, mutations);
    render();
    await community.refreshChoices();
    return character;
  } catch (e) {
    if (e.status === 409) {
      const { character } = await api('characters/' + encodeURIComponent(id));
      hydrate(character);
      render();
    }
    throw e;
  }
}
$('create-character').addEventListener('click', openCreate);
$('empty-create').addEventListener('click', openCreate);
function openCreate(game = '') {
  $('new-character-name').value = '';
  community.fillCreateGameOptions(typeof game === 'string' ? game : '');
  $('create-dialog').showModal();
  $('new-character-name').focus();
}
$('cancel-create').addEventListener('click', () => $('create-dialog').close());
$('create-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const { character } = await api('characters', 'POST', {
      name: $('new-character-name').value,
      ...community.creationFields()
    });
    $('create-dialog').close();
    await refreshLibrary();
    await selectCharacter(character.id);
    notify('Character created');
  } catch (e) {
    notify(e.message, true);
  }
});
$('delete-character').addEventListener('click', () => {
  if (!state.current) {
    return;
  }
  const character = state.current;
  editDialog({
    title: 'Delete character',
    description:
      'This permanently removes ' +
      character.name +
      ' from your local account. This action cannot be undone. Type DELETE to confirm.',
    submit: 'Delete character',
    fields: [
      {
        key: 'confirmation',
        label: 'Type DELETE to confirm',
        required: true,
        help: 'This extra confirmation prevents accidental character deletion.'
      }
    ],
    onSave: async ({ confirmation }) => {
      if (confirmation !== 'DELETE') {
        throw Error('Type DELETE exactly to delete this character.');
      }
      await api('characters/' + encodeURIComponent(character.id), 'DELETE', {
        revision: character.revision,
        confirm: true
      });
      disposeEngine();
      state.current = null;
      state.selected = null;
      state.edit = false;
      await refreshLibrary();
      render();
      notify('Character deleted');
    }
  });
});
$('rename-character').addEventListener('click', () =>
  editDialog({
    title: 'Rename character',
    description: 'The character ID and all its properties remain unchanged.',
    fields: [
      {
        key: 'name',
        label: 'Character name',
        required: true,
        value: state.current?.name ?? '',
        maxLength: 100
      }
    ],
    onSave: async ({ name }) => {
      await edit([], { name });
      notify('Character renamed');
    }
  })
);
$('edit-mode').addEventListener('click', () => {
  state.edit = !state.edit;
  state.selected = null;
  render();
});
$('inspector-close').addEventListener('click', () => {
  state.selected = null;
  renderInspector();
});
function render() {
  const permission = state.current?.permission ?? 'owner';
  if (permission !== 'owner') { state.edit = false; state.selected = null; }
  // Shared Play access is gameplay operation, not a license to rewrite a
  // character's formulas, fields or sheet; the server enforces this too.
  $('edit-mode').hidden = state.guest || permission !== 'owner';
  $('rename-character').hidden = state.guest || permission !== 'owner';
  $('delete-character').hidden = state.guest || permission !== 'owner';
  $('share-character').hidden = state.guest || permission !== 'owner';
  $('create-character').hidden = state.guest;
    $('empty-state').hidden = Boolean(state.current);
  $('character-area').hidden = !state.current;
  renderLibrary();
  if (!state.current) {
    $('player-choice-panel').hidden = true;
    return;
  }
  $('character-name').textContent = state.current.name;
  $('character-id').textContent = '';
  $('edit-mode').textContent = state.edit ? '✓ Finish editing' : '✎ Edit Mode';
  $('edit-mode').setAttribute('aria-pressed', String(state.edit));
  $('editing-banner').hidden = !state.edit;
  $('property-explorer').hidden = !state.edit;
  $('inspector').hidden = !state.edit;
  for (const id of ['add-element', 'add-tab', 'rename-tab', 'remove-tab']) {
    $(id).hidden = !state.edit;
  }
  $('columns-label').hidden = !state.edit;
  $('edit-guidance').hidden = !state.edit;
  renderPropertyTree();
  renderTabs();
  renderSheet();
  renderInspector();
}
// -- Character hierarchy navigation and sheet tabs --
function renderTabs() {
  const host = $('sheet-tabs');
  host.replaceChildren();
  for (const tab of state.presentation.tabs.values()) {
    const tabButton = button(
      tab.title,
      () => {
        state.tab = tab.id;
        renderTabs();
        renderSheet();
      },
      'tab' + (tab.id === state.tab ? ' selected' : '')
    );
    tabButton.title = 'View this tab. In Edit Mode, drop a UI card here to move it between tabs.';
    tabButton.addEventListener('dragover', event => {
      if (state.edit && state.drag?.kind === 'element') {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }
    });
    tabButton.addEventListener('drop', event => {
      if (!state.edit || state.drag?.kind !== 'element') {
        return;
      }
      event.preventDefault();
      const dragged = state.drag.id;
      state.drag = null;
      mutate({ kind: 'element.move', id: dragged, tab: tab.id, index: tab.elements.length });
    });
    host.append(tabButton);
  }
}
function propertyHierarchy() {
  const ids = state.engine.propertyIds(),
    all = new Set(ids),
    result = [],
    seen = new Set();
  const children = new Map();
  for (const id of ids) {
    const parent = state.engine.parentOf(id);
    if (parent && all.has(parent)) {
      if (!children.has(parent)) {
        children.set(parent, []);
      }
      children.get(parent).push(id);
    }
  }
  function visit(id, depth) {
    if (seen.has(id)) {
      return;
    }
    seen.add(id);
    result.push({ id, depth });
    for (const child of children.get(id) ?? []) {
      visit(child, depth + 1);
    }
  }
  for (const id of ids) {
    if (!state.engine.parentOf(id)) {
      visit(id, 0);
    }
  }
  for (const id of ids) {
    visit(id, 0);
  }
  return result;
}
function renderPropertyTree() {
  const host = $('property-tree');
  host.replaceChildren();
  if (!state.edit) {
    return;
  }
  for (const { id, depth } of propertyHierarchy()) {
    const prop = state.engine.require(id);
    const value = Object.keys(prop.fields)
      .slice(0, 2)
      .map(f => f + ': ' + pretty(state.engine.read(id + '.' + f)))
      .join(' · ');
    const row = button(
      (depth ? '↳ ' : '') + (prop.name ?? id),
      () => {
        state.selected = { kind: 'property', id };
        renderPropertyTree();
        renderInspector();
      },
      'property-row' +
        (state.selected?.kind === 'property' && state.selected.id === id ? ' selected' : '')
    );
    row.style.paddingLeft = Math.min(42, 11 + depth * 12) + 'px';
    row.append(el('small', id + ' · ' + value));
    row.draggable = true;
    row.dataset.propertyId = id;
    row.title =
      'Drag this property into another property to change its parent. Container rules may reject invalid transfers.';
    row.addEventListener('dragstart', event => {
      state.drag = { kind: 'property', id };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', 'property:' + id);
    });
    row.addEventListener('dragover', event => {
      if (state.drag?.kind !== 'property' || state.drag.id === id) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    });
    row.addEventListener('drop', event => {
      if (state.drag?.kind !== 'property' || state.drag.id === id) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const moving = state.drag.id;
      state.drag = null;
      mutate({ kind: 'property.move', id: moving, parent: id });
    });
    row.addEventListener('dragend', () => {
      state.drag = null;
    });
    host.append(row);
  }
  if (!host.childNodes.length) {
    host.append(el('p', 'No properties. Use + Add.', 'hint'));
  }
}
function dataPath(bind) {
  return bind && 'property' in bind ? bind.property + '.' + bind.field : undefined;
}
function infoForProperty(id) {
  const prop = state.engine.require(id);
  return Object.entries(prop.fields).map(
    ([field]) => field + ': ' + pretty(state.engine.read(id + '.' + field))
  );
}
function refreshCard(id) {
  const old = state.cardNodes.get(id);
  const spec = state.presentation.elements.get(id);
  if (!old || !spec) {
    return;
  }
  const card = makeCard(spec);
  if (state.edit) {
    card.draggable = true;
  }
  addNestedCards(spec, card, new Set());
  old.replaceWith(card);
  state.cardNodes.set(id, card);
  refreshFocus(id);
}
function renderModularCard(spec, card) {
  const props = spec.props ?? {},
    linked = linkedProperties(spec);
  const features = elementFeatures(spec);
  const render = value => interpolate(value, state.engine, linked);
  if (!features.length) {
    card.append(
      el('div', 'No display features. Enter Edit Mode and use + Add feature.', 'sheet-description')
    );
    if (state.edit) {
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', 'Edit ' + (spec.text ?? spec.id));
      card.addEventListener('click', () => selectElement(spec.id));
      card.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectElement(spec.id);
        }
      });
    }
    return card;
  }
  if (features.includes('tooltip')) {
    const tooltip = render(props.tooltip ?? '');
    if (tooltip) {
      card.title = tooltip;
    }
    card.setAttribute('aria-label', ((spec.text ?? spec.id) + ' — ' + tooltip).trim());
  }
  for (const feature of features) {
    if (feature === 'text') {
      card.append(el('div', render(props.textContent ?? spec.text ?? ''), 'feature-text'));
    }
    if (feature === 'bar') {
      const current = valueForLinkedPath(props.barCurrent, state.engine, linked);
      const max = valueForLinkedPath(props.barMaximum, state.engine, linked);
      const track = el('div', null, 'meter'),
        fill = el('span');
      const ratio =
        typeof current === 'number' && typeof max === 'number' && max > 0
          ? Math.max(0, Math.min(100, (100 * current) / max))
          : 0;
      fill.style.width = ratio + '%';
      track.append(fill);
      card.append(track);
      const caption = render(props.barLabel ?? '');
      card.append(
        el('small', caption || pretty(current) + ' / ' + pretty(max), 'sheet-description')
      );
    }
    if (feature === 'tooltip' && props.tooltip) {
      const hint = el('span', 'ⓘ', 'feature-tooltip-icon');
      hint.title = render(props.tooltip);
      hint.tabIndex = 0;
      hint.setAttribute('aria-label', render(props.tooltip));
      card.append(hint);
    }
    if (feature === 'expand') {
      const open = state.expanded.has(spec.id);
      if (open) {
        const details = el('div', render(props.expandText ?? ''), 'feature-expand');
        card.append(details);
        if (props.expandAllFields) {
          for (const id of linked) {
            if (!state.engine.hasProperty(id)) {
              continue;
            }
            for (const detail of infoForProperty(id)) {
              card.append(el('div', detail, 'detail-line'));
            }
          }
        }
      }
      if (!state.edit) {
        card.append(
          button(
            open ? '⌃ Collapse' : '⌄ More information',
            () => {
              if (open) {
                state.expanded.delete(spec.id);
              } else {
                state.expanded.add(spec.id);
              }
              refreshCard(spec.id);
            },
            'card-toggle'
          )
        );
      }
    }
    if (feature === 'button' && !state.edit) {
      card.append(
        button(
          render(props.buttonLabel ?? 'Action'),
          () => {
            if (props.buttonAction === 'expand') {
              if (state.expanded.has(spec.id)) {
                state.expanded.delete(spec.id);
              } else {
                state.expanded.add(spec.id);
              }
              refreshCard(spec.id);
            } else if (props.buttonAction === 'command') {
              if (!state.presentation.dispatch(spec.id, 'click')) {
                notify('No action has been configured for this button.', true);
              }
            }
          },
          'feature-button'
        )
      );
    }
  }
  if (state.edit) {
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', 'Edit ' + (spec.text ?? spec.id));
    card.addEventListener('click', () => selectElement(spec.id));
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectElement(spec.id);
      }
    });
  }
  return card;
}
function closeFocus() {
  const dialog = $('focus-dialog');
  if (dialog.open) {
    dialog.close();
  }
  state.focusedId = null;
}
$('focus-close').addEventListener('click', closeFocus);
$('focus-dialog').addEventListener('close', () => {
  state.focusedId = null;
});
async function triggerLibraryAction(actionId) {
  if (!state.current?.libraryId || !actionId) {
    notify('Choose an action from the game library first', true);
    return;
  }
  if (state.current.permission === 'look') {
    notify('Look permission does not allow using character actions', true);
    return;
  }
  try {
    const { character, granted = [] } = await api(
      'characters/' + encodeURIComponent(state.current.id) + '/actions/' +
        encodeURIComponent(actionId), 'POST', { revision: state.current.revision }
    );
    hydrate(character);
    render();
    await community.refreshChoices();
    notify(granted.length ? 'Action applied library content' : 'Action opened a player choice');
  } catch (error) {
    notify(error.message, true);
  }
}
function openFocus(spec) {
  if (effectiveDetailMode(spec, state.engine, linkedProperties(spec)) !== 'focus') {
    return;
  }
  state.focusedId = spec.id;
  const appearance = spec.props?.appearance ?? {};
  const focusTop = $('focus-dialog').querySelector('.focus-top');
  focusTop.style.backgroundColor = hexColor(appearance.headerBackground, '');
  focusTop.style.color = hexColor(appearance.headerForeground, '');
  $('focus-heading').textContent =
    (spec.icon ? spec.icon + '  ' : '') +
    interpolate(spec.text ?? 'Details', state.engine, linkedProperties(spec));
  renderFocusedContent(spec, state.engine, $('focus-content'), {
    onCommand: () => state.presentation.dispatch(spec.id, 'click'),
    onLibraryAction: actionId => triggerLibraryAction(actionId)
  });
  if (!$('focus-dialog').open) {
    $('focus-dialog').showModal();
  }
}
function refreshFocus(id) {
  if (state.focusedId !== id || !$('focus-dialog').open) {
    return;
  }
  const spec = state.presentation.elements.get(id);
  if (!spec || effectiveDetailMode(spec, state.engine, linkedProperties(spec)) !== 'focus') {
    closeFocus();
    return;
  }
  renderFocusedContent(spec, state.engine, $('focus-content'), {
    onCommand: () => state.presentation.dispatch(spec.id, 'click'),
    onLibraryAction: actionId => triggerLibraryAction(actionId)
  });
}
function makeCard(spec) {
  if (Array.isArray(spec.props?.parts)) {
    return renderComposedCard(spec, state.engine, {
      editing: state.edit,
      selected: state.selected?.kind === 'element' && state.selected.id === spec.id,
      expanded: state.expanded.has(spec.id),
      onEdit: () => selectElement(spec.id),
      onExpand: () => {
        if (state.expanded.has(spec.id)) {
          state.expanded.delete(spec.id);
        } else {
          state.expanded.add(spec.id);
        }
        refreshCard(spec.id);
      },
      onFocus: () => openFocus(spec),
      onLibraryAction: actionId => triggerLibraryAction(actionId),
      onCommand: () => {
        if (!state.presentation.dispatch(spec.id, 'click')) {
          notify('No action configured for this button', true);
        }
      }
    });
  }
  const view = state.presentation.view(spec.id);
  const card = el(
    'article',
    null,
    'sheet-card' +
      (state.selected?.kind === 'element' && state.selected.id === spec.id ? ' selected' : '')
  );
  card.dataset.elementId = spec.id;
  card.tabIndex = 0;
  card.dataset.span = String(Math.max(1, Math.min(2, view.grid?.span ?? 1)));
  if (!view.visible) {
    card.hidden = true;
    return card;
  }
  if (Array.isArray(spec.props?.features)) {
    return renderModularCard(spec, card);
  }
  if (spec.props?.tooltip) {
    card.title = String(spec.props.tooltip);
  }
  if (!view.visible) {
    card.hidden = true;
    return card;
  }
  const primaryPath = dataPath(spec.bind);
  const displayOrder = Array.isArray(spec.props?.displayOrder)
    ? spec.props.displayOrder.filter(v =>
        ['label', 'value', 'description', 'bar', 'details'].includes(v)
      )
    : ['label', 'value', 'bar', 'description', 'details'];
  const detailOpen = state.expanded.has(spec.id);
  for (const segment of displayOrder) {
    if (segment === 'label') {
      const label = el('div', null, 'sheet-label');
      if (view.icon) {
        label.append(el('span', view.icon));
      }
      label.append(el('span', view.text ?? spec.id));
      card.append(label);
    }
    if (
      segment === 'value' &&
      view.type !== 'text' &&
      view.type !== 'section' &&
      view.type !== 'collection'
    ) {
      card.append(el('div', pretty(view.value), 'sheet-value'));
    }
    if (segment === 'description' && spec.props?.description) {
      card.append(el('div', String(spec.props.description), 'sheet-description'));
    }
    if (segment === 'bar' && view.type === 'resource') {
      const current = Number(view.value),
        max = Number(view.values.maximum);
      if (Number.isFinite(current) && Number.isFinite(max) && max > 0) {
        const track = el('div', null, 'meter'),
          fill = el('span');
        fill.style.width = Math.max(0, Math.min(100, (current / max) * 100)) + '%';
        track.append(fill);
        card.append(track);
        card.append(el('small', current + ' / ' + max, 'sheet-description'));
      }
    }
    if (segment === 'details' && detailOpen) {
      if (spec.props?.details) {
        card.append(el('div', String(spec.props.details), 'detail-line'));
      }
      if (primaryPath && state.engine.hasProperty(spec.bind.property)) {
        for (const info of infoForProperty(spec.bind.property)) {
          card.append(el('div', info, 'detail-line'));
        }
      }
      for (const child of view.children ?? []) {
        try {
          const v = state.presentation.view(child);
          card.append(el('div', (v.text ?? child) + ': ' + pretty(v.value), 'detail-line'));
        } catch {}
      }
      if (spec.selector) {
        for (const item of view.members ?? []) {
          const property = state.engine.require(item);
          card.append(el('div', property.name ?? item, 'detail-line'));
        }
      }
    }
  }
  if (spec.type === 'collection') {
    for (const member of view.members ?? []) {
      const prop = state.engine.require(member);
      const row = el('div', null, 'collection-row');
      row.append(
        el('span', prop.name ?? member),
        el(
          'span',
          Object.keys(prop.fields)
            .slice(0, 2)
            .map(x => pretty(state.engine.read(member + '.' + x)))
            .join(' · ')
        )
      );
      card.append(row);
    }
  }
  if (!state.edit && (spec.props?.expandable || spec.type === 'section' || view.children?.length)) {
    card.append(
      button(
        detailOpen ? '⌃ Collapse' : '⌄ More information',
        () => {
          if (detailOpen) {
            state.expanded.delete(spec.id);
          } else {
            state.expanded.add(spec.id);
          }
          renderSheet();
        },
        'card-toggle'
      )
    );
  }
  if (state.edit) {
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', 'Edit ' + (view.text ?? spec.id));
    card.addEventListener('click', () => selectElement(spec.id));
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectElement(spec.id);
      }
    });
  } else if (spec.commands?.click) {
    const launch = button(
      'Activate',
      () => {
        try {
          state.presentation.dispatch(spec.id, 'click');
          renderSheet();
        } catch (e) {
          notify(e.message, true);
        }
      },
      'card-toggle'
    );
    card.append(launch);
  }
  return card;
}
function canDragCardInCurrentMode(spec) {
  if (state.edit) return true;
  return state.current?.permission !== 'look' &&
    spec?.props?.draggable === true &&
    linkedProperties(spec).length === 1;
}
function addNestedCards(spec, card, ancestors) {
  if (ancestors.has(spec.id)) {
    return;
  }
  const next = new Set(ancestors);
  next.add(spec.id);
  const children = (spec.children ?? [])
    .map(id => state.presentation.elements.get(id))
    .filter(Boolean);
  if (!children.length) {
    return;
  }
  const body = el('div', null, 'nested-cards');
  for (const child of children) {
    const item = makeCard(child);
    if (canDragCardInCurrentMode(child)) {
      item.draggable = true;
    }
    addNestedCards(child, item, next);
    body.append(item);
    state.cardNodes.set(child.id, item);
  }
  card.append(body);
}
/** HTML drag/drop is an authoring interaction, never an alternate source of game truth. */
function setupSheetDragging(host) {
  if (host.dataset.dragWired === 'true') {
    return;
  }
  host.dataset.dragWired = 'true';
  const elementAt = event => event.target.closest('[data-element-id]');
  host.addEventListener('dragstart', event => {
    const card = elementAt(event);
    if (!card) {
      return;
    }
    const id = card.dataset.elementId,
      spec = state.presentation.elements.get(id);
    if (!canDragCardInCurrentMode(spec)) {
      event.preventDefault();
      return;
    }
    state.drag = { kind: 'element', id, mode: state.edit ? 'design' : 'play' };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', 'element:' + id);
    card.classList.add('is-dragging');
  });
  host.addEventListener('dragend', () => {
    state.drag = null;
    host
      .querySelectorAll('.is-dragging,.drop-over')
      .forEach(node => node.classList.remove('is-dragging', 'drop-over'));
  });
  host.addEventListener('dragover', event => {
    const card = elementAt(event);
    if (state.drag?.kind !== 'element' || !card || state.drag.id === card.dataset.elementId) {
      return;
    }
    if (!state.edit && (
      state.drag.mode !== 'play' ||
      !state.presentation.elements.get(card.dataset.elementId)?.props?.dropTargetEnabled
    )) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    card.classList.add('drop-over');
  });
  host.addEventListener('dragleave', event => {
    const card = elementAt(event);
    if (card && !card.contains(event.relatedTarget)) {
      card.classList.remove('drop-over');
    }
  });
  host.addEventListener('drop', event => {
    const card = elementAt(event),
      drag = state.drag;
    if (!card || drag?.kind !== 'element' || drag.id === card.dataset.elementId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    state.drag = null;
    const targetId = card.dataset.elementId,
      target = state.presentation.elements.get(targetId);
    if (!state.edit) {
      if (drag.mode === 'play' && target?.props?.dropTargetEnabled) {
        mutate({ kind: 'player.element.drop', id: drag.id, parent: targetId });
      } else {
        notify('Drop onto a configured inventory container', true);
      }
      return;
    }
    if (target?.props?.dropTargetEnabled) {
      try {
        if (!state.presentation.canNestElement(drag.id, targetId)) {
          notify('This container rejects the dragged UI element', true);
          return;
        }
        mutate({ kind: 'element.nest', id: drag.id, parent: targetId });
      } catch (error) {
        notify(String(error.message ?? error), true);
      }
    } else {
      const tab = state.presentation.tabs.get(state.tab);
      const index = Math.max(0, tab.elements.indexOf(targetId));
      mutate({ kind: 'element.move', id: drag.id, tab: state.tab, index });
    }
  });
}
// -- Reactive card rendering and drag/drop interaction --
function renderSheet() {
  if (!state.presentation) {
    return;
  }
  const host = $('sheet-elements');
  host.replaceChildren();
  state.uiLinks = new Map();
  state.cardNodes = new Map();
  const tab = state.presentation.tabs.get(state.tab);
  if (!tab) {
    return;
  }
  host.dataset.columns = String(tab.columns ?? 2);
  $('sheet-columns').value = String(tab.columns ?? 2);
  const nested = new Set(
    [...state.presentation.elements.values()].flatMap(spec => spec.children ?? [])
  );
  const ordered = tab.elements
    .map((id, index) => ({ id, index, spec: state.presentation.elements.get(id) }))
    .filter(x => x.spec && !nested.has(x.id))
    .sort((a, b) => (a.spec.order ?? a.index) - (b.spec.order ?? b.index) || a.index - b.index);
  for (const { spec } of ordered) {
    const card = makeCard(spec);
    if (canDragCardInCurrentMode(spec)) {
      card.draggable = true;
    }
    addNestedCards(spec, card, new Set());
    host.append(card);
    state.cardNodes.set(spec.id, card);
    // Index nested cards as well: each child remains independently reactive to
    // its linked properties even though it no longer appears in the tab root list.
    const visited = new Set(),
      stack = [spec];
    while (stack.length) {
      const current = stack.pop();
      if (!current || visited.has(current.id)) {
        continue;
      }
      visited.add(current.id);
      const linked =
        Array.isArray(current.props?.features) || Array.isArray(current.props?.parts)
          ? linkedProperties(current)
          : current.bind && 'property' in current.bind
            ? [current.bind.property]
            : [];
      for (const propertyId of linked) {
        let set = state.uiLinks.get(propertyId);
        if (!set) {
          state.uiLinks.set(propertyId, (set = new Set()));
        }
        set.add(current.id);
      }
      for (const child of current.children ?? []) {
        stack.push(state.presentation.elements.get(child));
      }
    }
  }
  setupSheetDragging(host);
  if (!ordered.length) {
    const empty = el(
      'div',
      state.edit
        ? 'No UI elements yet. Click + UI Element to add one.'
        : 'This character sheet is empty. Enter Edit Mode to add its first element.',
      'sheet-empty'
    );
    host.append(empty);
  }
}
function selectElement(id) {
  state.selected = { kind: 'element', id };
  renderPropertyTree();
  renderSheet();
  renderInspector();
}
function inspectorButton(text, handler, cls = '') {
  return button(text, handler, cls);
}
function appendErrorSafe(host, label, value, handler, opts = {}) {
  host.append(
    field(
      label,
      value,
      async next => {
        try {
          await handler(next);
        } catch (e) {
          notify(e.message, true);
        }
      },
      opts
    )
  );
}
// -- Shared inspector entry point and mutation helpers --
function renderInspector() {
  const host = $('inspector-content');
  host.replaceChildren();
  if (!state.edit) {
    return;
  }
  const target = state.selected;
  if (!target) {
    host.append(
      el(
        'p',
        'Select a character property or a sheet card, or use the + buttons to create one.',
        'hint'
      )
    );
    return;
  }
  if (target.kind === 'property') {
    if (!state.engine.hasProperty(target.id)) {
      state.selected = null;
      renderInspector();
      return;
    }
    renderPropertyInspector(host, target.id);
  } else {
    const spec = state.presentation.elements.get(target.id);
    if (!spec) {
      state.selected = null;
      renderInspector();
      return;
    }
    renderElementInspector(host, spec);
  }
}
function mutate(mutation) {
  return edit([mutation]);
}
function jsonValue(type, value) {
  if (type === 'number') {
    const n = Number(value);
    if (!value.trim() || !Number.isFinite(n)) {
      throw Error('Enter a finite number');
    }
    return n;
  }
  if (type === 'boolean') {
    if (!['true', 'false'].includes(value.trim())) {
      throw Error('Enter true or false');
    }
    return value.trim() === 'true';
  }
  if (type === 'json') {
    return JSON.parse(value);
  }
  return value;
}
// The editor delegates AST formatting to a pure, independently tested module.
const formulaPreview = (formula, engine) => formatFormula(formula, engine, state.formulaIndex);
function containerConfiguration() {
  const saved = state.current?.containerConfig;
  return saved ? structuredClone(saved) : { version: 1, aggregates: [], constraints: [] };
}
// -- Opt-in container constraints and property editing --
function renderContainerRules(host, id) {
  const config = containerConfiguration(),
    rules = config.constraints.filter(rule => rule.container === id);
  const section = el('details', null, 'config-section');
  section.append(el('summary', 'Container admission rules (' + rules.length + ')'));
  const content = el('div', null, 'config-section-body');
  content.append(
    el(
      'p',
      'These declarative rules are enforced by the Engine before changing item hierarchy. No client-side drag bypasses them.',
      'hint'
    )
  );
  const metrics = el('div', null, 'container-metrics');
  for (const aggregate of config.aggregates) {
    const row = el(
      'div',
      aggregate.id + ' = sum of ' + aggregate.sourceField + ' across contained items',
      'constraint-row'
    );
    row.title =
      'Cached numeric aggregate. Updated incrementally when items move or source values change.';
    metrics.append(row);
  }
  content.append(metrics);
  content.append(
    inspectorButton(
      '+ Add aggregate',
      () =>
        editDialog({
          title: 'New container aggregate',
          description: 'Reusable cached total for capacity and other rules.',
          fields: [
            {
              key: 'id',
              label: 'Aggregate identifier',
              required: true,
              placeholder: 'e.g. load',
              help: 'Name used in rules as proposed.load, current.load, or incoming.load.'
            },
            {
              key: 'sourceField',
              label: 'Numeric source subvalue',
              required: true,
              placeholder: 'e.g. weight',
              help: 'A field name on each item; the engine sums it recursively. Missing fields count as zero.'
            }
          ],
          onSave: async ({ id: metric, sourceField }) => {
            const next = containerConfiguration();
            if (next.aggregates.some(x => x.id === metric)) {
              throw Error('Aggregate already exists');
            }
            next.aggregates.push({ id: metric, sourceField });
            await edit([], { containerConfig: next });
          }
        }),
      'accent'
    )
  );
  for (const rule of rules) {
    const line = el('div', null, 'constraint-row');
    const label = el('div', null, 'constraint-description');
    label.append(el('strong', rule.phase + ' · ' + (rule.message || rule.id)));
    label.append(el('small', rule.id));
    line.append(
      label,
      inspectorButton(
        'Remove',
        () =>
          confirmDialog(
            'Remove this admission rule? Existing container contents are not moved.',
            async () => {
              const next = containerConfiguration();
              next.constraints = next.constraints.filter(x => x.id !== rule.id);
              await edit([], { containerConfig: next });
            }
          ),
        'danger'
      )
    );
    content.append(line);
  }
  content.append(
    inspectorButton(
      '+ Add admission rule',
      () =>
        editDialog({
          title: 'Container admission rule',
          description:
            'Only true conditions allow the action. References include item.*, container.*, proposed.*, current.* and incoming.*.',
          fields: [
            {
              key: 'phase',
              label: 'When to evaluate',
              type: 'select',
              value: 'insert',
              options: [
                ['insert', 'Inserting item'],
                ['remove', 'Removing item'],
                ['state', 'Capacity / state after move']
              ],
              help: 'Insert checks the destination, remove checks the source, state checks affected container totals.'
            },
            {
              key: 'message',
              label: 'Rejection message',
              required: true,
              placeholder: 'Cannot fit in this container',
              help: 'Shown to the player when a drag operation is rejected.'
            },
            {
              key: 'condition',
              label: 'Acceptance formula',
              required: true,
              type: 'textarea',
              rows: 3,
              wide: true,
              value: 'proposed.load <= container.maxLoad',
              help: 'A safe true/false expression; e.g. item.metadata.category == "weapon" or proposed.load <= container.maxLoad. No arbitrary JavaScript.'
            }
          ],
          onSave: async ({ phase, message, condition }) => {
            const next = containerConfiguration();
            const resolver = reference => {
              if (
                /^(item|container|proposed|current|incoming)\.[A-Za-z_][A-Za-z_0-9.]*/.test(
                  reference
                )
              ) {
                return reference;
              }
              return resolveFormulaReference(reference, state.engine);
            };
            const allowWhen = compileFormula(condition, state.engine, {
              resolveReference: resolver
            });
            next.constraints.push({
              id: 'rule_' + crypto.randomUUID().replaceAll('-', ''),
              container: id,
              phase,
              message,
              allowWhen
            });
            await edit([], { containerConfig: next });
          }
        }),
      'accent'
    )
  );
  section.append(content);
  host.append(section);
}
function renderPropertyInspector(host, id) {
  const prop = state.engine.require(id);
  host.append(el('div', 'PROPERTY · ' + id, 'eyebrow'), el('h3', prop.name ?? id));
  appendErrorSafe(
    host,
    'Property name',
    prop.name ?? id,
    name => mutate({ kind: 'property.rename', id, name }),
    { help: 'The name people see. The stable property ID stays the same.' }
  );
  host.append(
    selectField(
      'Parent property',
      [
        ['', 'None (root)'],
        ...state.engine
          .propertyIds()
          .filter(x => x !== id)
          .map(x => [x, x])
      ],
      prop.parent ?? '',
      parent => mutate({ kind: 'property.move', id, parent: parent || undefined }),
      'Optional organizational hierarchy. A child property still belongs only to this character.'
    )
  );
  // The canonical value is presented as part of the property itself. The
  // existing internal `value` path is kept for stable dependencies and old saves.
  host.append(el('h3', 'Primary value'));
  const entries = Object.entries(prop.fields).sort(([a], [b]) =>
    a === 'value' ? -1 : b === 'value' ? 1 : 0
  );
  if (!Object.hasOwn(prop.fields, 'value')) {
    host.append(
      inspectorButton(
        '+ Set primary value',
        () =>
          editDialog({
            title: 'Set primary value',
            description: 'Every property can directly hold one typed value.',
            fields: [
              {
                key: 'type',
                label: 'Data type',
                type: 'select',
                value: 'number',
                options: [...Object.entries(PROPERTY_VALUE_TYPES)],
                help: 'The property value datatype.'
              },
              {
                key: 'value',
                label: 'Value / expression',
                value: '',
                help: 'Enter a literal, JSON list like [1, 2], dictionary like {\"name\": \"value\"}, or a formula. Empty input uses the selected type default.',
                formulaAutocomplete: true
              }
            ],
            onSave: async ({ type, value }) => {
              return mutate({
                kind: 'property.field.add',
                id,
                field: 'value',
                config: authoredFieldConfig(value, type, state.engine)
              });
            }
          }),
        'accent'
      )
    );
  }
  if (entries.every(([key]) => key === 'value')) {
    host.append(el('p', 'Optional named subvalues can be added below.', 'hint'));
  }
  let subHeading = false;
  for (const [key, spec] of entries) {
    if (key !== 'value' && !subHeading) {
      host.append(el('h3', 'Subvalues'));
      host.append(el('p', 'Named, typed values referenced as property.subvalue.', 'hint'));
      subHeading = true;
    }
    const section = el('section', null, 'field-row');
    section.append(
      helpLabel(
        (key === 'value' ? 'Primary value' : key) + ' · ' + spec.type,
        'One typed value belonging to this property. Formulas are calculated by the Engine, not by UI elements.'
      )
    );
    const isFormula = spec.formula !== undefined;
    const current = isFormula
      ? '=' + formulaPreview(spec.formula, state.engine)
      : (state.engine.read(id + '.' + key) ?? spec.value);
    const authored = isFormula
      ? current
      : current === undefined
        ? ''
        : spec.type === 'json'
          ? JSON.stringify(current, null, 2)
          : String(current);
    appendErrorSafe(
      section,
      'Value or formula',
      authored,
      async input => {
        const result = parseAuthoredValue(input, spec.type, state.engine);
        if (result.kind === 'formula') {
          await mutate({ kind: 'property.formula.set', id, field: key, formula: result.formula });
        } else if (isFormula) {
          await edit([
            { kind: 'property.formula.set', id, field: key, formula: null },
            { kind: 'property.value.set', id, field: key, value: result.value }
          ]);
        } else {
          await mutate({ kind: 'property.value.set', id, field: key, value: result.value });
        }
      },
      {
        multiline: spec.type === 'json',
        rows: 3,
        help: 'Enter a literal or safe formula such as endurance + 5, mana.current, or `Hit Points`. Start with = to force formula mode.',
        formulaAutocomplete: true
      }
    );
    if (isFormula) {
      section.append(
        el('small', 'Calculated: ' + pretty(state.engine.read(id + '.' + key)), 'formula-result')
      );
    } else {
      section.append(
        el('small', 'Tip: use =max(0, endurance * 2) for a calculated value.', 'hint')
      );
    }
    if (key !== 'value') {
      section.append(
        inspectorButton(
          'Remove subvalue',
          () =>
            confirmDialog(
              'Remove ' +
                key +
                ' from ' +
                (prop.name ?? id) +
                '? This can affect formulas that use it.',
              () => mutate({ kind: 'property.field.remove', id, field: key })
            ),
          'danger'
        )
      );
    }
    host.append(section);
  }
  host.append(
    inspectorButton(
      '+ Add subvalue',
      () =>
        editDialog({
          title: 'Add subvalue',
          description: 'Choose the field name, its type and an optional starting value.',
          submit: 'Add subvalue',
          fields: [
            {
              key: 'name',
              label: 'Subvalue ID',
              required: true,
              placeholder: 'e.g. current, maximum, score',
              help: 'A stable field identifier. Its variable name will be propertyId.subvalueId.'
            },
            {
              key: 'type',
              label: 'Value type',
              type: 'select',
              value: 'number',
              options: [...Object.entries(PROPERTY_VALUE_TYPES)]
            },
            {
              key: 'value',
              label: 'Initial value (optional)',
              placeholder: 'Leave blank for no initial value',
              help: 'Enter a literal or formula such as mana * 2. The field is optional and does not create another property.',
              formulaAutocomplete: true
            }
          ],
          onSave: ({ name, type, value }) =>
            mutate({
              kind: 'property.field.add',
              id,
              field: name,
              config: authoredFieldConfig(value, type, state.engine, { optional: true })
            })
        }),
      'accent'
    )
  );
  renderContainerRules(host, id);
  host.append(el('h3', 'Metadata'));
  host.append(
    el(
      'p',
      'Optional tags and attributes for organizing, selecting and describing properties.',
      'hint'
    )
  );
  for (const [key, value] of Object.entries(prop.metadata ?? {})) {
    appendErrorSafe(host, key, String(value), v =>
      mutate({ kind: 'property.metadata.set', id, key, value: jsonValue(typeof value, v) })
    );
  }
  host.append(
    inspectorButton('+ Add metadata', () =>
      editDialog({
        title: 'Add metadata',
        description: 'Metadata is optional and does not create a calculated subvalue.',
        fields: [
          { key: 'key', label: 'Metadata key', required: true, placeholder: 'e.g. category' },
          { key: 'value', label: 'Text value', required: true, placeholder: 'e.g. attribute' }
        ],
        onSave: ({ key, value }) => mutate({ kind: 'property.metadata.set', id, key, value })
      })
    )
  );
  host.append(
    inspectorButton(
      'Delete property',
      () =>
        confirmDialog(
          'Delete property ' +
            id +
            '? Remove its children first. Existing sheet links may become unavailable.',
          async () => {
            await mutate({ kind: 'property.remove', id });
            state.selected = null;
            render();
          }
        ),
      'danger'
    )
  );
}
function elementFieldOptions() {
  const out = [['', 'No binding']];
  for (const id of state.engine.propertyIds()) {
    const prop = state.engine.require(id);
    for (const key of Object.keys(prop.fields)) {
      out.push([id + '.' + key, (prop.name ?? id) + ' · ' + key]);
    }
  }
  return out;
}
function splitPath(path) {
  const i = path.lastIndexOf('.');
  return { property: path.slice(0, i), field: path.slice(i + 1) };
}
function updateElement(spec, patch) {
  return mutate({ kind: 'element.update', element: { ...structuredClone(spec), ...patch } });
}
function updateProps(spec, partial) {
  return updateElement(spec, { props: { ...spec.props, ...partial } });
}
/** Structured inspector for composable cards. Legacy feature-only elements keep
 * the older editor until they are explicitly upgraded.
 */
/**
 * Searchable linked-property selector: large property lists are filtered
 * rather than all rendered at once. Chips remove individual links.
 */
function linkedPropertyPicker(host, selectedIds, onSave) {
  const chosen = new Set(selectedIds),
    wrapper = el('div', null, 'linked-picker');
  const selected = el('div', null, 'linked-chips'),
    search = el('input'),
    results = el('div', null, 'linked-results');
  search.type = 'search';
  search.placeholder = 'Search properties by name or ID…';
  search.setAttribute('aria-label', 'Search character properties');
  search.setAttribute('autocomplete', 'off');
  const propertyIds = state.engine.propertyIds();
  function render() {
    selected.replaceChildren();
    for (const id of chosen) {
      const name = state.engine.hasProperty(id) ? (state.engine.require(id).name ?? id) : id;
      selected.append(
        button(
          name + ' ×',
          () => {
            chosen.delete(id);
            render();
          },
          'linked-chip'
        )
      );
    }
    results.replaceChildren();
    const query = search.value.trim().toLowerCase();
    if (!query) {
      results.hidden = true;
      return;
    }
    results.hidden = false;
    const matches = propertyIds
      .filter(
        id =>
          !chosen.has(id) &&
          (id.toLowerCase().includes(query) ||
            (state.engine.require(id).name ?? '').toLowerCase().includes(query))
      )
      .slice(0, 15);
    for (const id of matches) {
      results.append(
        button(
          state.engine.require(id).name ?? id,
          () => {
            chosen.add(id);
            search.value = '';
            render();
            search.focus();
          },
          'linked-result'
        )
      );
    }
    if (!matches.length) {
      results.append(el('small', 'No matching properties', 'hint'));
    }
  }
  search.addEventListener('input', render);
  wrapper.append(selected, search, results);
  host.append(
    wrapper,
    inspectorButton('Save linked properties', () => onSave([...chosen]), 'accent')
  );
  render();
}
function renderDragControls(host, spec) {
  const props = spec.props ?? {},
    section = el('details');
  section.className = 'config-section';
  section.append(el('summary', 'Drag & drop'));
  const content = el('div', null, 'config-section-body');
  const role =
    props.draggable && props.dropTargetEnabled
      ? 'both'
      : props.draggable
        ? 'item'
        : props.dropTargetEnabled
          ? 'container'
          : 'none';
  content.append(
    selectField(
      'Drag-and-drop role',
      [
        ['none', 'Disabled'],
        ['item', 'Draggable item'],
        ['container', 'Drop container'],
        ['both', 'Item and container']
      ],
      role,
      value =>
        updateProps(spec, {
          draggable: value === 'item' || value === 'both',
          dropTargetEnabled: value === 'container' || value === 'both'
        }),
      'Edit Mode always supports visual reordering. These roles enable separate player-mode inventory dragging (requires one linked source property and one linked container property).'
    )
  );
  if (props.dropTargetEnabled) {
    appendErrorSafe(
      content,
      'Accepted UI types',
      Array.isArray(props.acceptedElementTypes) ? props.acceptedElementTypes.join(', ') : '',
      text =>
        updateProps(spec, {
          acceptedElementTypes: text
            .split(',')
            .map(x => x.trim())
            .filter(Boolean)
        }),
      {
        help: 'Comma-separated UI element types allowed into this card. Leave empty to accept any type.'
      }
    );
    appendErrorSafe(
      content,
      'Conditional drop admission',
      props.dropWhen ? '=' + formulaPreview(props.dropWhen, state.engine) : '',
      text => {
        if (!text.trim()) {
          const copy = structuredClone(spec);
          delete copy.props.dropWhen;
          return mutate({ kind: 'element.update', element: copy });
        }
        const dropWhen = compileFormula(text, state.engine, {
          resolveReference: reference => {
            if (!validDropReference(reference)) {
              throw Error(
                'Only drag.* and container.* UI references can be used in this condition'
              );
            }
            return reference;
          }
        });
        return updateProps(spec, { dropWhen });
      },
      {
        help: 'Optional boolean formula evaluated before a UI element may enter. Example: container.nextCount <= 3 && drag.type == "text". Available: drag.id, drag.type, drag.props.<name>, container.id, container.type, container.childCount, container.nextCount, container.props.<name>. This never changes character data.'
      }
    );
  }
  section.append(content);
  host.append(section);
}
/** Editor layout controls apply to every element, even without gameplay drag. */
function renderDesignerLayoutControls(host, spec) {
  const section = el('details');
  section.className = 'config-section';
  section.append(el('summary', 'Designer layout & ordering'));
  const content = el('div', null, 'config-section-body');
  content.append(el('p',
    'Edit Mode always supports visual dragging. These controls also allow keyboard-friendly placement and never change inventory properties.',
    'hint'));
  const containers = [...state.presentation.elements.values()].filter(target => {
    try {
      return state.presentation.canNestElement(spec.id, target.id);
    } catch {
      return false;
    }
  });
  content.append(
    selectField(
      'Move into another UI container',
      [
        ['', 'Choose destination...'],
        ...containers.map(target => [target.id, target.text ?? target.id])
      ],
      '',
      targetId =>
        targetId ? mutate({ kind: 'element.nest', id: spec.id, parent: targetId }) : undefined,
      'Accessible alternative to dragging: nest this UI element into the selected container. The server validates the destination.'
    )
  );
  content.append(
    selectField(
      'Move to another tab',
      [
        ['', 'Choose tab...'],
        ...[...state.presentation.tabs.values()].map(tab => [tab.id, tab.title])
      ],
      '',
      tabId =>
        tabId
          ? mutate({
              kind: 'element.move',
              id: spec.id,
              tab: tabId,
              index: state.presentation.tabs.get(tabId)?.elements.length ?? 0
            })
          : undefined,
      'Moves this visual element to the selected sheet tab. Does not move character properties.'
    )
  );

  const tab = state.presentation.tabs.get(state.tab);
  const index = tab?.elements.indexOf(spec.id) ?? -1;
  if (index >= 0) {
    const buttons = el('div', null, 'composer-row');
    buttons.append(
      inspectorButton('↑ Earlier', () =>
        mutate({ kind: 'element.move', id: spec.id, tab: state.tab, index: Math.max(0, index - 1) })),
      inspectorButton('↓ Later', () =>
        mutate({ kind: 'element.move', id: spec.id, tab: state.tab,
          index: Math.min(tab.elements.length - 1, index + 1) }))
    );
    content.append(buttons);
  }
  section.append(content);
  host.append(section);
}
function renderComposedInspector(host, spec) {
  const props = spec.props ?? {},
    linked = linkedProperties(spec),
    parts = displayParts(spec);
  const mode = displayMode(spec),
    appearance = props.appearance ?? {};
  const saveParts = next => updateProps(spec, { parts: next });
  const changePart = (part, patch) =>
    saveParts(parts.map(x => (x.id === part.id ? { ...x, ...patch } : x)));
  host.append(
    el('div', 'COMPOSABLE ELEMENT · ' + spec.id, 'eyebrow'),
    el('h3', spec.text ?? spec.id)
  );
  host.append(
    el(
      'p',
      'This is a container for independently positioned textboxes, icons, bars and buttons. None of its parts creates a calculation dependency.',
      'hint'
    )
  );
  appendErrorSafe(host, 'Header title', spec.text ?? '', text => updateElement(spec, { text }), {
    help: 'Text displayed in the separate header, like the green book-title bar in your example. You may use linked variables.'
  });
  appendErrorSafe(
    host,
    'Header icon / symbol',
    spec.icon ?? '',
    icon => updateElement(spec, { icon }),
    {
      help: 'An optional Unicode icon or symbol displayed beside the header title.'
    }
  );
  const head = el('h3', 'Linked properties');
  head.title = 'Select the character properties whose subvalues this element may display.';
  host.append(head);
  linkedPropertyPicker(host, linked, ids => updateProps(spec, { linkedProperties: ids }));
  const options = fieldSuggestions(state.engine, linked).map(x => [
    x.path,
    x.path + ' · ' + pretty(x.value)
  ]);
  if (options.length) {
    const details = el('details'),
      summary = el('summary', 'Available variables (' + options.length + ')');
    details.append(summary);
    const list = el('div', null, 'linked-fields');
    for (const [path] of options.slice(0, 150)) {
      list.append(el('code', '{{' + path + '}}'));
    }
    details.append(list);
    host.append(details);
  }
  host.append(el('h3', 'Card appearance'));
  host.append(selectField(
    'Outer card shell',
    [
      ['false', 'Normal — background and border'],
      ['true', 'Transparent — show only the contained components']
    ],
    String(appearance.transparent === true),
    value => updateProps(spec,{
      appearance:{...appearance,transparent:value==='true'}
    }),
    'Remove the original card background, outer border and shadow while preserving the individual component styles.'
  ));
  host.append(
    selectField(
      'Show title header',
      [
        ['true', 'Yes'],
        ['false', 'No']
      ],
      String(appearance.header !== false),
      value =>
        updateProps(spec, {
          appearance: { ...appearance, header: value === 'true' }
        }),
      'A separate full-width header above the body, with its own color.'
    )
  );
  function appearanceColor(label, key, description, fallback) {
    appendErrorSafe(
      host,
      label,
      appearance[key] ?? fallback,
      value => {
        if (!hexColor(value)) {
          throw Error('Use a six-digit hex color, e.g. #785638');
        }
        return updateProps(spec, { appearance: { ...appearance, [key]: value } });
      },
      { help: description, colorPicker: true, colorFallback: fallback }
    );
  }
  appearanceColor(
    'Header background',
    'headerBackground',
    'The colored bar behind the title; try #785638 for your example.',
    '#785638'
  );
  appearanceColor(
    'Header text',
    'headerForeground',
    'Color of the title and header icon.',
    '#ffffff'
  );
  appearanceColor('Card background', 'background', 'Background of the whole card body.', '#20272a');
  appearanceColor(
    'Default card text',
    'foreground',
    'Default text color, unless a part overrides it.',
    '#ede1cd'
  );
  host.append(
    selectField(
      'Outer border',
      [
        ['true', 'Visible'],
        ['false', 'None']
      ],
      String(appearance.border !== false),
      value =>
        updateProps(spec, {
          appearance: { ...appearance, border: value === 'true' }
        }),
      'An optional border around the entire card.'
    )
  );
  if (appearance.border !== false) {
    appearanceColor('Outer border color', 'borderColor', 'Border around the card.', '#374147');
  }
  if (appearance.border !== false) {
    appendErrorSafe(
      host,
      'Card border thickness (0–12 pixels)',
      String(appearance.borderWidth ?? 1),
      value => {
        const width = Number(value);
        if (!Number.isInteger(width) || width < 0 || width > 12) {
          throw Error('Border thickness must be a whole number from 0 to 12');
        }
        return updateProps(spec, { appearance: { ...appearance, borderWidth: width } });
      },
      {
        type: 'number',
        help: 'Set an exact border thickness in pixels. Zero hides the line without changing other colors.'
      }
    );
  }
  renderDesignerLayoutControls(host, spec);
  host.append(el('h3', 'Card placement'));
  const columns = state.presentation.tabs.get(state.tab)?.columns ?? 2;
  const width = Number(spec.grid?.span ?? 1);
  host.append(
    selectField(
      'Card width',
      Array.from({ length: columns }, (_, i) => [
        String(i + 1),
        i + 1 + ' ' + (i === 0 ? 'column' : 'columns')
      ]),
      String(Math.min(width, columns)),
      value =>
        updateElement(spec, { grid: { ...spec.grid, span: Number(value), column: undefined } }),
      'On a three-column tab choose 1, 2 or 3 columns. Two columns can cover left+middle or middle+right.'
    )
  );
  const starts = [['', 'Automatic position']];
  for (let col = 1; col <= columns - width + 1; col++) {
    starts.push([String(col), col === 1 ? 'Left' : col === 2 ? 'Middle' : 'Right']);
  }
  host.append(
    selectField(
      'Start column',
      starts,
      String(spec.grid?.column ?? ''),
      value =>
        updateElement(spec, { grid: { ...spec.grid, column: value ? Number(value) : undefined } }),
      'A width of 2 starting at column 1 covers left+middle; starting at column 2 covers middle+right.'
    )
  );
  if (props.tooltip !== undefined) {
    host.append(el('h3', 'Tooltip component'));
    appendErrorSafe(
      host,
      'Hover or focus text',
      props.tooltip,
      tooltip => updateProps(spec, { tooltip }),
      {
        help:
          COMPONENT_DESCRIPTIONS.tooltip +
          ' Linked values such as {{health.current}} are supported.',
        variables: linked
      }
    );
    host.append(
      inspectorButton('Remove tooltip component', () => {
        const updated = structuredClone(spec);
        delete updated.props.tooltip;
        return mutate({ kind: 'element.update', element: updated });
      })
    );
  }
  if (mode !== 'none') {
    host.append(el('h3', 'Click behavior component'));
    host.append(
      selectField(
        'On card click',
        [
          ['expand', 'Expand this card inline'],
          ['focus', 'Open a large foreground popup']
        ],
        mode,
        value => updateProps(spec, { detailMode: value }),
        'Expansion reveals extra text only within this card; focused popup enlarges the card and optional rich details.'
      )
    );
    host.append(
      inspectorButton('Remove click behavior', () => updateProps(spec, { detailMode: 'none' }))
    );
    if (mode === 'expand' && !visibleParts(spec, state.engine, linked, 'expanded').length) {
      host.append(
        el('p', 'Add an expanded textbox to provide content when this card is opened.', 'hint')
      );
    }
  }
  host.append(el('h3', 'Contents · ordered components'));
  const note = el(
    'p',
    'Each part has its own text, position, colors, border and optional visibility condition. You can add the same type multiple times.',
    'hint'
  );
  host.append(note);
  const componentChoices = [
    ['text-display', 'Text box'],
    ['text-expanded', 'Expanded rich text'],
    ['text-focus', 'Popup rich text'],
    ['text-hidden', 'Conditional text box'],
    ['icon', 'Icon'],
    ['bar', 'Progress bar'],
    ['button', 'Action button'],
    ...(props.tooltip === undefined ? [['tooltip', 'Tooltip']] : []),
    ...(!props.draggable ? [['drag', 'Draggable item']] : []),
    ...(!props.dropTargetEnabled ? [['container', 'Drop container']] : []),
    ...(mode !== 'expand' ? [['expand', 'Click to expand']] : []),
    ...(mode !== 'focus' ? [['focus', 'Click to open popup']] : [])
  ];
  host.append(
    inspectorButton(
      '+ Add component',
      () =>
        editDialog({
          title: 'Choose UI component',
          description:
            'Select a component to add. Each option explains what it does; all additions can be configured or removed afterward.',
          submit: 'Add selected component',
          fields: [
            {
              key: 'choice',
              label: 'Component and purpose',
              type: 'choice-list',
              required: true,
              options: componentChoices.map(([id, name]) => [
                id,
                name + ' — ' + COMPONENT_DESCRIPTIONS[id]
              ]),
              help: 'Textboxes display rich text; drag-and-drop manages the visual layout, tooltips explain cards, and click behavior opens inline or popup details.'
            }
          ],
          onSave: async ({ choice }) => {
            if (choice === 'tooltip') {
              return updateProps(spec, { tooltip: '' });
            }
            if (choice === 'drag') {
              return updateProps(spec, { draggable: true });
            }
            if (choice === 'container') {
              return updateProps(spec, { dropTargetEnabled: true });
            }
            if (choice === 'focus') {
              return updateProps(spec, { detailMode: 'focus' });
            }
            if (choice === 'expand') {
              const nextParts = parts.some(p => p.slot === 'expanded')
                ? parts
                : [...parts, { ...newPart('text', 'expanded'), text: 'Expanded details' }];
              return updateProps(spec, { detailMode: 'expand', parts: nextParts });
            }
            const isHidden = choice === 'text-hidden';
            const kind = choice.startsWith('text-') ? 'text' : choice;
            const slot =
              choice === 'text-expanded'
                ? 'expanded'
                : choice === 'text-focus'
                  ? 'focus'
                  : 'display';
            const part = newPart(kind, slot);
            if (kind === 'text') {
              part.text = 'Edit this text';
            }
            if (isHidden) {
              if (!options.length) {
                throw Error('Link a property first to create a conditional textbox');
              }
              part.condition = {
                path: resolveFormulaReference(options[0][0], state.engine),
                op: 'exists'
              };
            }
            const patch = { parts: [...parts, part] };
            if (slot === 'expanded') {
              patch.detailMode = 'expand';
            }
            if (slot === 'focus') {
              patch.detailMode = 'focus';
            }
            return updateProps(spec, patch);
          }
        }),
      'accent'
    )
  );
  if (props.draggable || props.dropTargetEnabled) {
    renderDragControls(host, spec);
    host.append(
      inspectorButton('Remove drag & drop component', () =>
        updateProps(spec, {
          draggable: false,
          dropTargetEnabled: false
        })
      )
    );
  }
  const manager = el('div', null, 'part-manager');
  for (const [index, part] of parts.entries()) {
    const block = el('div', null, 'feature-section');
    const head = el('div', null, 'feature-head');
    const text =
      PART_KINDS[part.kind] +
      ' · ' +
      PART_PLACEMENTS[part.slot] +
      (part.condition ? ' · Conditional' : '');
    head.append(
      helpLabel(
        text,
        'Ordered component ' +
          (index + 1) +
          '. Only displayed in its chosen section when its condition is true.'
      )
    );
    const controls = el('div', null, 'feature-controls');
    controls.append(
      inspectorButton('↑', () => saveParts(movePart(parts, part.id, -1))),
      inspectorButton('↓', () => saveParts(movePart(parts, part.id, 1))),
      inspectorButton('Edit', () => editPartDialog(spec, part, options)),
      inspectorButton(
        '×',
        () =>
          confirmDialog('Remove this component?', () =>
            saveParts(parts.filter(x => x.id !== part.id))
          ),
        'danger'
      )
    );
    head.append(controls);
    block.append(head);
    block.append(
      el('div', part.text ?? part.label ?? part.symbol ?? part.title ?? '', 'part-preview')
    );
    manager.append(block);
  }
  host.append(manager);
  const row = el('div', null, 'button-row');
  const tab = state.presentation.tabs.get(state.tab),
    index = tab?.elements.indexOf(spec.id) ?? -1;
  row.append(
    inspectorButton('↑ Move card', () =>
      mutate({ kind: 'element.move', id: spec.id, tab: state.tab, index: Math.max(0, index - 1) })
    ),
    inspectorButton('↓ Move card', () =>
      mutate({ kind: 'element.move', id: spec.id, tab: state.tab, index: index + 1 })
    ),
    inspectorButton(
      'Delete card',
      () =>
        confirmDialog('Remove this card? Its linked properties remain.', async () => {
          await mutate({ kind: 'element.remove', id: spec.id });
          state.selected = null;
          render();
        }),
      'danger'
    )
  );
  host.append(row);
  const advanced = el('details');
  advanced.append(el('summary', 'Advanced configuration'));
  appendErrorSafe(
    advanced,
    'Complete element JSON',
    JSON.stringify(spec, null, 2),
    value => {
      const element = JSON.parse(value);
      if (element.id !== spec.id) {
        throw Error('Cannot rename the element ID in JSON');
      }
      return mutate({ kind: 'element.update', element });
    },
    {
      multiline: true,
      rows: 10,
      help: 'For advanced settings, including rules and commands. Not required for normal authoring.'
    }
  );
  host.append(advanced);
}
function parseConditionValue(text) {
  const input = String(text ?? '').trim();
  if (!input) {
    return '';
  }
  try {
    return JSON.parse(input);
  } catch {
    return input;
  }
}
function editPartDialog(spec, part, options) {
  const linked = linkedProperties(spec),
    parts = displayParts(spec);
  const fields = [
    {
      key: 'title',
      label: 'Optional label',
      value: part.title ?? '',
      help: 'For example Quantity, Description, or Weight.'
    },
    {
      key: 'slot',
      label: 'Display placement',
      type: 'select',
      value: part.slot,
      options: [
        ['display', 'Visible in tab'],
        ...(displayMode(spec) === 'expand' ? [['expanded', 'Expanded inside card']] : []),
        ...(displayMode(spec) === 'focus' ? [['focus', 'Focused popup']] : [])
      ],
      help: 'The focus and expansion modes are mutually exclusive.'
    }
  ];
  if (part.kind === 'text') {
    fields.push({
      key: 'text',
      label: 'Text / rich text',
      type: 'textarea',
      rows: 6,
      value: part.text ?? '',
      variables: linked,
      help: 'Write regular text and insert linked values by typing {{. Use **bold**, *italic*, and bullet lines.'
    });
  }
  if (part.kind === 'icon') {
    fields.push({ key: 'symbol', label: 'Symbol', value: part.symbol ?? '✧' });
  }
  if (part.kind === 'button') {
    fields.push(
      { key: 'text', label: 'Button caption', value: part.text ?? 'Action', variables: linked },
      {
        key: 'action',
        label: 'Button action',
        type: 'select',
        value: part.action ?? 'none',
        options: [
          ['none', 'No action'],
          ['details', 'Expand/focus details'],
          ['command', 'Run configured click command'],
          ['library', 'Trigger game-library action or grant a buff']
        ]
      },
      {
        key: 'actionId',
        label: 'Game-library action ID',
        value: part.actionId ?? '',
        help: 'When the button triggers a library action, enter the action ID from its choice rule.'
      }
    );
  }
  if (part.kind === 'bar') {
    fields.push(
      {
        key: 'current',
        label: 'Current / HP value',
        type: 'select',
        value: part.current ?? '',
        options: [['', 'Choose...'], ...options]
      },
      {
        key: 'maximum',
        label: 'Maximum / Max HP',
        type: 'select',
        value: part.maximum ?? '',
        options: [['', 'Choose...'], ...options]
      },
      { key: 'label', label: 'Bar caption (optional)', value: part.label ?? '', variables: linked },
      {
        key: 'captionPlacement',
        label: 'Caption position',
        type: 'select',
        value: part.captionPlacement ?? 'above',
        options: Object.entries(BAR_CAPTION_PLACEMENTS),
        help: 'Choose above, below, left, right, or inside the bar independently from the HP numbers.'
      },
      {
        key: 'barColor',
        label: 'Bar fill color',
        value: part.barColor ?? '',
        colorPicker: true,
        colorFallback: '#c4864d',
        help: 'Color of the filled portion of the HP bar.'
      },
      {
        key: 'trackColor',
        label: 'Empty-track color',
        value: part.trackColor ?? '',
        colorPicker: true,
        colorFallback: '#30373b',
        help: 'Color of the bar behind the filled portion.'
      },
      {
        key: 'textColor',
        label: 'Number text color',
        value: part.textColor ?? '#ffffff',
        colorPicker: true,
        colorFallback: '#ffffff',
        help: 'Color of the number text over the HP bar.'
      },
      {
        key: 'barHeight',
        label: 'Bar height (8–96 pixels)',
        type: 'number',
        value: String(part.barHeight ?? 28),
        help: 'Controls the height of the entire bar, including centered numbers.'
      },
      {
        key: 'barLabelPlacement',
        label: 'Value label position',
        type: 'select',
        value: part.barLabelPlacement ?? (part.barTextInside ? 'inside' : 'below'),
        options: Object.entries(BAR_LABEL_PLACEMENTS),
        help: 'Show exact current and/or maximum values centered over the bar, to the left or right, or below.'
      },
      {
        key: 'barShowCurrent',
        label: 'Display current value',
        type: 'select',
        value: String(part.barShowCurrent !== false),
        options: [
          ['true', 'Yes'],
          ['false', 'No']
        ],
        help: 'Display the current numeric resource value, rather than only the fill percentage.'
      },
      {
        key: 'barShowMaximum',
        label: 'Display maximum value',
        type: 'select',
        value: String(part.barShowMaximum !== false),
        options: [
          ['true', 'Yes'],
          ['false', 'No']
        ],
        help: 'Display the maximum capacity alongside or instead of the current resource value.'
      }
    );
  }
  fields.push(
    {
      key: 'span',
      label: 'Component width',
      type: 'select',
      value: String(part.span ?? 3),
      options: [
        ['1', 'One inner column'],
        ['2', 'Two inner columns'],
        ['3', 'Full width']
      ]
    },
    {
      key: 'column',
      label: 'Start inner column',
      type: 'select',
      value: String(part.column ?? ''),
      options: [
        ['', 'Automatic'],
        ['1', 'Left'],
        ['2', 'Middle'],
        ['3', 'Right']
      ]
    },
    {
      key: 'align',
      label: 'Text alignment',
      type: 'select',
      value: part.align ?? 'left',
      options: [
        ['left', 'Left'],
        ['center', 'Center'],
        ['right', 'Right']
      ]
    },
    {
      key: 'foreground',
      label: 'Text color (hex)',
      value: part.foreground ?? '',
      colorPicker: true,
      colorFallback: '#ede1cd',
      placeholder: '#ede1cd',
      help: 'Leave empty to inherit the card text color.'
    },
    {
      key: 'background',
      label: 'Background color (hex)',
      value: part.background ?? '',
      placeholder: '#20272a',
      colorPicker: true,
      colorFallback: '#20272a'
    },
    {
      key: 'border',
      label: 'Border',
      type: 'select',
      value: String(!!part.border),
      options: [
        ['false', 'No border'],
        ['true', 'Border']
      ]
    },
    {
      key: 'borderColor',
      label: 'Border color (hex)',
      value: part.borderColor ?? '',
      placeholder: '#374147',
      colorPicker: true,
      colorFallback: '#374147'
    },
    {
      key: 'bold',
      label: 'Bold',
      type: 'select',
      value: String(!!part.bold),
      options: [
        ['false', 'No'],
        ['true', 'Yes']
      ]
    },
    {
      key: 'italic',
      label: 'Italic',
      type: 'select',
      value: String(!!part.italic),
      options: [
        ['false', 'No'],
        ['true', 'Yes']
      ]
    },
    {
      key: 'conditionPath',
      label: 'Visibility condition (optional)',
      type: 'select',
      options: [['', 'Always visible'], ...options],
      value: part.condition?.path ?? '',
      help: 'When the condition is false, the part disappears entirely. This applies to display, expanded, and focused textboxes.'
    },
    {
      key: 'conditionOp',
      label: 'Comparison',
      type: 'select',
      value: part.condition?.op ?? 'truthy',
      options: Object.entries(CONDITIONAL_OPERATORS).map(([id, label]) => [id, label])
    },
    {
      key: 'conditionValue',
      label: 'Compare against',
      value: part.condition?.value === undefined ? '' : JSON.stringify(part.condition.value),
      help: 'Used for equals, greater-than and other comparisons. Example: true or 10.'
    }
  );
  editDialog({
    title: 'Edit ' + PART_KINDS[part.kind],
    description: 'Position, text and styling belong only to this component.',
    fields,
    submit: 'Save component',
    onSave: values => {
      const span = Number(values.span),
        col = values.column ? Number(values.column) : undefined;
      if (col && col + span > 4) {
        throw Error('Part width exceeds the 3-column container. Choose another start or width.');
      }
      for (const color of ['foreground', 'background', 'borderColor']) {
        if (values[color] && !hexColor(values[color])) {
          throw Error('Use #RRGGBB colors');
        }
      }
      const edited = {
        ...part,
        title: values.title,
        slot: values.slot,
        span,
        column: col,
        align: values.align,
        foreground: values.foreground,
        background: values.background,
        border: values.border === 'true',
        borderColor: values.borderColor,
        bold: values.bold === 'true',
        italic: values.italic === 'true'
      };
      if (part.kind === 'text' || part.kind === 'button') {
        edited.text = values.text;
      }
      if (part.kind === 'icon') {
        edited.symbol = values.symbol;
      }
      if (part.kind === 'bar') {
        edited.current = values.current;
        edited.maximum = values.maximum;
        edited.label = values.label;
        for (const key of ['barColor', 'trackColor', 'textColor']) {
          if (values[key] && !hexColor(values[key])) {
            throw Error('Invalid ' + key + ' color');
          }
        }
        const height = Number(values.barHeight);
        if (!Number.isInteger(height) || height < 8 || height > 96) {
          throw Error('Bar height must be 8–96 pixels');
        }
        edited.barColor = values.barColor;
        edited.trackColor = values.trackColor;
        edited.textColor = values.textColor;
        edited.barHeight = height;
        edited.barLabelPlacement = values.barLabelPlacement;
        edited.captionPlacement = values.captionPlacement;
        edited.barShowCurrent = values.barShowCurrent === 'true';
        edited.barShowMaximum = values.barShowMaximum === 'true';
        edited.barTextInside = values.barLabelPlacement === 'inside';
      }
      if (part.kind === 'button') {
        edited.action = values.action;
        edited.actionId = values.actionId;
      }
      if (values.conditionPath) {
        edited.condition = {
          path: values.conditionPath,
          op: values.conditionOp,
          ...(['eq', 'ne', 'gt', 'gte', 'lt', 'lte'].includes(values.conditionOp)
            ? { value: parseConditionValue(values.conditionValue) }
            : {})
        };
      } else {
        delete edited.condition;
      }
      return updateProps(spec, { parts: parts.map(x => (x.id === part.id ? edited : x)) });
    }
  });
}
// -- Composable UI element authoring --
function renderElementInspector(host, spec) {
  if (Array.isArray(spec.props?.parts)) {
    return renderComposedInspector(host, spec);
  }
  renderDragControls(host, spec);
  renderDesignerLayoutControls(host, spec);
  host.append(
    inspectorButton(
      'Convert to composable card',
      () =>
        confirmDialog(
          'Convert this older element to ordered parts? Its original feature configuration will be retained, and you can edit the new parts afterward.',
          () => mutate({ kind: 'element.update', element: upgradeLegacyElement(spec) })
        ),
      'accent'
    )
  );
  const props = spec.props ?? {},
    linked = linkedProperties(spec),
    features = elementFeatures(spec);
  host.append(el('div', 'UI ELEMENT · ' + spec.id, 'eyebrow'), el('h3', spec.text ?? spec.id));
  host.append(
    el(
      'p',
      'This element displays linked character properties. Its display features do not change the Engine calculation graph.',
      'hint'
    )
  );
  appendErrorSafe(host, 'Element name', spec.text ?? '', text => updateElement(spec, { text }), {
    help: 'A display label that identifies this UI element. It is not a character property.'
  });
  const linkedHeading = el('div', null, 'section-heading');
  linkedHeading.append(
    helpLabel(
      'Linked properties',
      'Select one or more character properties. Their subvalues become available in the variable suggestions below. A UI link only reads their values; it does not create a calculation dependency.'
    )
  );
  host.append(linkedHeading);
  linkedPropertyPicker(host, linked, ids =>
    updateElement(spec, {
      bind: undefined,
      bindings: undefined,
      props: { ...props, linkedProperties: ids }
    })
  );
  const suggestions = fieldSuggestions(state.engine, linked);
  if (suggestions.length) {
    const details = el('details'),
      summary = el('summary', 'Available variables (' + suggestions.length + ')');
    summary.title =
      'Insert these into feature text as {{propertyId.subvalueId}}, or type {{ to get suggestions.';
    details.append(summary);
    const variableList = el('div', null, 'linked-fields');
    for (const x of suggestions.slice(0, 150)) {
      const line = el('div');
      const code = el('code', '{{' + x.path + '}}');
      code.title = x.label + ' = ' + pretty(x.value);
      line.append(code, el('small', '  ' + pretty(x.value)));
      variableList.append(line);
    }
    details.append(variableList);
    host.append(details);
  }
  host.append(el('h3', 'Display features'));
  host.append(
    el(
      'p',
      'Only added features appear on this element. Add, remove, and reorder them to control what is displayed and where.',
      'hint'
    )
  );
  const missing = Object.entries(FEATURES).filter(([key]) => !features.includes(key));
  if (missing.length) {
    const addRow = el('div', null, 'feature-add-row'),
      dropdown = el('select');
    for (const [key, entry] of missing) {
      const o = el('option', entry.label);
      o.value = key;
      dropdown.append(o);
    }
    addRow.append(
      dropdown,
      inspectorButton(
        '+ Add feature',
        () =>
          mutate({
            kind: 'element.update',
            element: addFeature(spec, dropdown.value)
          }),
        'accent'
      )
    );
    host.append(addRow);
  } else {
    host.append(el('p', 'All available features have been added.', 'hint'));
  }
  if (!features.length) {
    host.append(el('div', 'No features yet. Use + Add feature above.', 'empty-subvalues'));
  }
  const options = suggestions.map(x => [x.path, x.path + ' · ' + pretty(x.value)]);
  for (const [index, feature] of features.entries()) {
    const entry = FEATURES[feature],
      section = el('section', null, 'feature-section'),
      head = el('div', null, 'feature-head');
    head.append(helpLabel(entry.label, entry.help));
    const controls = el('div', null, 'feature-controls');
    const reorder = delta => {
      const moved = [...features],
        next = index + delta;
      if (next < 0 || next >= moved.length) {
        return;
      }
      [moved[index], moved[next]] = [moved[next], moved[index]];
      return updateProps(spec, { features: moved });
    };
    controls.append(
      inspectorButton('↑', () => reorder(-1)),
      inspectorButton('↓', () => reorder(1)),
      inspectorButton(
        '×',
        () => mutate({ kind: 'element.update', element: removeFeature(spec, feature) }),
        'danger'
      )
    );
    head.append(controls);
    section.append(head);
    if (feature === 'text') {
      appendErrorSafe(
        section,
        'Text content',
        props.textContent ?? '',
        textContent => updateProps(spec, { textContent }),
        {
          multiline: true,
          rows: 3,
          variables: linked,
          help: 'Type ordinary text. Insert subvalues with {{propertyId.subvalueId}}; type {{ for variable suggestions.'
        }
      );
    }
    if (feature === 'bar') {
      section.append(
        selectField(
          'Current value',
          [['', 'Select value'], ...options],
          props.barCurrent ?? '',
          barCurrent => updateProps(spec, { barCurrent }),
          'The numeric linked subvalue shown by the bar, such as HP current.'
        )
      );
      section.append(
        selectField(
          'Maximum value',
          [['', 'Select maximum'], ...options],
          props.barMaximum ?? '',
          barMaximum => updateProps(spec, { barMaximum }),
          'The linked numeric subvalue representing the full bar, such as maximum HP.'
        )
      );
      appendErrorSafe(
        section,
        'Bar caption',
        props.barLabel ?? '',
        barLabel => updateProps(spec, { barLabel }),
        {
          variables: linked,
          help: 'Optional text beneath the bar. Insert linked values using {{...}}.'
        }
      );
    }
    if (feature === 'tooltip') {
      appendErrorSafe(
        section,
        'Tooltip text',
        props.tooltip ?? '',
        tooltip => updateProps(spec, { tooltip }),
        {
          multiline: true,
          rows: 2,
          variables: linked,
          help: 'Information shown on hover or keyboard focus. You may insert linked subvalues.'
        }
      );
    }
    if (feature === 'expand') {
      appendErrorSafe(
        section,
        'Expanded information',
        props.expandText ?? '',
        expandText => updateProps(spec, { expandText }),
        {
          multiline: true,
          rows: 4,
          variables: linked,
          help: 'Hidden until the viewer clicks More information. Supports linked variables.'
        }
      );
      section.append(
        selectField(
          'Show all linked subvalues',
          [
            ['false', 'No'],
            ['true', 'Yes']
          ],
          String(!!props.expandAllFields),
          value => updateProps(spec, { expandAllFields: value === 'true' }),
          'Include a list of all current subvalue names and values from the linked properties.'
        )
      );
    }
    if (feature === 'button') {
      appendErrorSafe(
        section,
        'Button text',
        props.buttonLabel ?? 'Action',
        buttonLabel => updateProps(spec, { buttonLabel }),
        { variables: linked, help: 'Visible caption on the button; may include linked variables.' }
      );
      section.append(
        selectField(
          'On click',
          [
            ['expand', 'Toggle expanded information'],
            ['command', 'Run configured action']
          ],
          props.buttonAction ?? 'expand',
          buttonAction => updateProps(spec, { buttonAction }),
          'Toggle the details on this card or execute the click action specified in Advanced configuration.'
        )
      );
      if (props.buttonAction === 'command') {
        section.append(
          el(
            'p',
            'To run an Engine command, define its commands.click in Advanced configuration. No unconfigured command will run.',
            'hint'
          )
        );
      }
    }
    host.append(section);
  }
  host.append(el('h3', 'Placement'));
  host.append(
    selectField(
      'Card width',
      [
        ['1', 'One column'],
        ['2', 'Two columns']
      ],
      String(spec.grid?.span ?? 1),
      value => updateElement(spec, { grid: { ...spec.grid, span: Number(value) } }),
      'How many columns this element occupies in its sheet tab.'
    )
  );
  const controls = el('div', null, 'button-row'),
    tab = state.presentation.tabs.get(state.tab);
  const index = tab?.elements.indexOf(spec.id) ?? -1;
  controls.append(
    inspectorButton('↑ Move up', () =>
      mutate({ kind: 'element.move', id: spec.id, tab: state.tab, index: Math.max(0, index - 1) })
    )
  );
  controls.append(
    inspectorButton('↓ Move down', () =>
      mutate({ kind: 'element.move', id: spec.id, tab: state.tab, index: index + 1 })
    )
  );
  controls.append(
    inspectorButton(
      'Delete',
      () =>
        confirmDialog(
          'Remove this UI element? Its linked character properties will remain.',
          async () => {
            await mutate({ kind: 'element.remove', id: spec.id });
            state.selected = null;
            render();
          }
        ),
      'danger'
    )
  );
  host.append(controls);
  const advanced = el('details'),
    summary = el('summary', 'Advanced element configuration');
  summary.title =
    'Optional raw JSON settings for advanced visibility, child elements, selectors and supported commands.';
  advanced.append(
    summary,
    el(
      'p',
      'Optional specialist options, such as visibility rules, selectors and commands. Most elements do not need these.',
      'hint'
    )
  );
  appendErrorSafe(
    advanced,
    'Complete UI element JSON',
    JSON.stringify(spec, null, 2),
    value => {
      const element = JSON.parse(value);
      if (element.id !== spec.id) {
        throw Error('The element identifier cannot be changed here');
      }
      return mutate({ kind: 'element.update', element });
    },
    {
      multiline: true,
      rows: 10,
      help: 'Advanced JSON for developers. Use the normal feature controls whenever possible.'
    }
  );
  host.append(advanced);
}
$('sheet-columns').addEventListener('change', async () => {
  try {
    await mutate({
      kind: 'tab.columns.set',
      id: state.tab,
      columns: Number($('sheet-columns').value)
    });
  } catch (e) {
    notify(e.message, true);
  }
});
$('add-tab').addEventListener('click', () =>
  editDialog({
    title: 'Create sheet tab',
    description: 'Add an empty tab. You can place UI elements inside it afterward.',
    submit: 'Create tab',
    fields: [
      {
        key: 'id',
        label: 'Tab ID',
        required: true,
        value: 'tab_' + crypto.randomUUID().slice(0, 8),
        help: 'A stable identifier for the tab. It is different from its displayed title.'
      },
      { key: 'title', label: 'Tab title', required: true, value: 'New tab', maxLength: 100 }
    ],
    onSave: async ({ id, title }) => {
      await mutate({ kind: 'tab.add', id, title });
      state.tab = id;
      render();
    }
  })
);
$('rename-tab').addEventListener('click', () => {
  const current = state.presentation.tabs.get(state.tab);
  if (!current) {
    return;
  }
  editDialog({
    title: 'Rename sheet tab',
    description: 'Only its display title changes.',
    fields: [
      { key: 'title', label: 'New tab title', required: true, value: current.title, maxLength: 100 }
    ],
    onSave: ({ title }) => mutate({ kind: 'tab.rename', id: state.tab, title })
  });
});
$('remove-tab').addEventListener('click', () => {
  const current = state.presentation.tabs.get(state.tab);
  if (!current) {
    return;
  }
  confirmDialog('Remove ' + current.title + '? Only empty tabs may be removed.', async () => {
    await mutate({ kind: 'tab.remove', id: state.tab });
    state.tab = state.presentation.tabs.keys().next().value;
    render();
  });
});
$('add-property').addEventListener('click', () => {
  const currentParent = state.selected?.kind === 'property' ? state.selected.id : '';
  editDialog({
    title: 'Create property',
    description:
      'Choose the data type and starting value. Optional subvalues can be added afterward.',
    submit: 'Create property',
    fields: [
      {
        key: 'name',
        label: 'Property name',
        required: true,
        placeholder: 'e.g. Mana',
        help: 'The display name is also a readable variable alias, such as {{Mana}} or {{Mana.current}}.'
      },
      {
        key: 'type',
        label: 'Data type',
        type: 'select',
        value: 'number',
        options: [...Object.entries(PROPERTY_VALUE_TYPES)],
        help: 'The native type of this property. Its primary value is referenced by name; the internal value field is retained for backward compatibility.'
      },
      {
        key: 'value',
        label: 'Initial value (optional)',
        placeholder: 'e.g. 10',
        help: 'Type a literal, or a formula such as endurance + 5. Prefix with = to force expression mode. Blank uses the default value for the selected type.'
      },
      {
        key: 'parent',
        label: 'Parent (optional)',
        type: 'select',
        value: currentParent,
        options: [
          ['', 'None (root)'],
          ...state.engine.propertyIds().map(x => [x, state.engine.getPropertyName(x) ?? x])
        ],
        help: 'Optional grouping under another property. It does not change computational dependencies.'
      }
    ],
    onSave: async ({ name, type, value, parent }) => {
      const id = 'prop_' + crypto.randomUUID().replaceAll('-', '');
      const config = authoredFieldConfig(value, type, state.engine);
      await mutate({
        kind: 'property.add',
        property: { id, name, ...(parent ? { parent } : {}), fields: { value: config } }
      });
      state.selected = { kind: 'property', id };
      render();
    }
  });
});
$('add-element').addEventListener('click', () => {
  const selectedProp = state.selected?.kind === 'property' ? state.selected.id : '';
  editDialog({
    title: 'Create UI element',
    description:
      'An element displays data from linked character properties. Choose its features afterward.',
    submit: 'Create UI element',
    fields: [
      {
        key: 'name',
        label: 'Name',
        required: true,
        value: 'New element',
        help: 'The name of this UI element in Edit Mode. Add a Text feature to display text on the sheet.'
      },
      {
        key: 'property',
        label: 'Start linked to (optional)',
        type: 'select',
        value: selectedProp,
        options: [
          ['', 'No initial link'],
          ...state.engine.propertyIds().map(id => [id, state.engine.getPropertyName(id) ?? id])
        ],
        help: 'You can select several linked properties in the inspector after creating this element.'
      }
    ],
    onSave: async ({ name, property }) => {
      const id = 'ui_' + crypto.randomUUID().replaceAll('-', '');
      const element = {
        id,
        type: 'text',
        text: name,
        grid: { span: 1 },
        props: {
          linkedProperties: property ? [property] : [],
          parts: [],
          detailMode: 'none',
          appearance: {
            header: true,
            border: true,
            headerBackground: '#785638',
            headerForeground: '#ffffff'
          }
        }
      };
      await mutate({ kind: 'element.add', tab: state.tab, element });
      state.selected = { kind: 'element', id };
      render();
    }
  });
});
$('export-character').addEventListener('click', () => {
  if (!state.current) {
    return;
  }
  const body = JSON.stringify(state.current, null, 2),
    blob = new Blob([body], { type: 'application/json' });
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = state.current.name.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
  a.click();
  URL.revokeObjectURL(url);
});
// -- Application initialization --
async function start() {
  const params = new URLSearchParams(location.search);
  const sharedCharacter = params.get('share');
  if (sharedCharacter) {
    try {
      const { character } = await api('shared/characters/' + encodeURIComponent(sharedCharacter));
      state.guest = true;
      state.user = null;
      state.characters = [];
      state.edit = false;
      hydrate(character);
      $('auth-screen').hidden = true;
      $('studio').hidden = false;
      $('logout').hidden = true;
      $('party-nav').hidden = true;
      $('account-label').textContent = 'Shared character · Look only';
      render();
      return;
    } catch (error) {
      notify('Unable to open shared character: ' + error.message, true);
    }
  }
  try {
    const { user } = await api('session');
    state.user = user;
    state.guest = false;
    await enterStudio();
    const requestedCharacter = params.get('character');
    if (requestedCharacter) await selectCharacter(requestedCharacter);
  } catch (error) {
    $('auth-screen').hidden = false;
    $('studio').hidden = true;
  }
  const libraryToken = params.get('library');
  if (libraryToken) await community.openLinkedLibrary(libraryToken);
}
start();
