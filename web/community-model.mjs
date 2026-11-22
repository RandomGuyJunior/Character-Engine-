/**
 * Community catalog and permission primitives for the local account prototype.
 *
 * These helpers are server-side. A UI-hidden control is never an authorization
 * boundary: friend membership, grants and link tokens are checked on every call.
 * No password, session secret or share-link token is returned in public summaries.
 */
import { createHash, randomBytes } from 'node:crypto';
import { Library } from '../dist/src/library.js';
import { Engine } from '../dist/src/engine.js';
import { Presentation } from '../dist/src/presentation.js';
import { validateParts } from './composable-parts.mjs';

const own = (item, key) => Object.prototype.hasOwnProperty.call(item, key);
export const hashToken = token => createHash('sha256').update(token).digest('hex');
export const newLink = () => randomBytes(32).toString('base64url');
export const invalid = message => {
  throw Object.assign(Error(message), { httpStatus: 400 });
};
export const missing = () => {
  throw Object.assign(Error('Resource not found or not accessible'), { httpStatus: 404 });
};
export const conflict = () => {
  throw Object.assign(Error('Revision changed; reload before saving'), { httpStatus: 409 });
};
export function checkRevision(record, revision) {
  if (!Number.isSafeInteger(revision) || revision !== record.revision) conflict();
}
export function safeIdentifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:/-]{1,128}$/.test(value) ||
      ['__proto__', 'constructor', 'prototype'].includes(value)) {
    invalid('Invalid identifier');
  }
  return value;
}
export function safeCatalogId(value) {
  if (typeof value !== 'string' ||
      !/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(value) ||
      value.includes('..')) invalid('Invalid catalog identifier');
  return value;
}
export function safeDescription(value, max = 2000) {
  if (typeof value !== 'string' || value.length > max) invalid('Invalid description');
  return value;
}
export function safeTitle(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) invalid('Invalid title');
  return value.trim();
}
/** A shareable contact code, derived from the account's opaque UUID.
 * This is a lookup identifier, NOT an authentication or invitation secret. */
export function friendCode(user) {
  const digits = createHash('sha256').update('ajourney-contact:' + user.id)
    .digest('hex').slice(0, 12).toUpperCase();
  return 'AJ-' + digits.slice(0, 4) + '-' + digits.slice(4, 8) + '-' + digits.slice(8);
}
export const byFriendCode = (db, code) =>
  db.users.find(user => friendCode(user) === String(code ?? '').trim().toUpperCase());
export const byUsername = (db, username) =>
  db.users.find(u => u.username === String(username ?? '').trim().toLowerCase());
export const byId = (db, id) => db.users.find(u => u.id === id);
export const areFriends = (a, b) =>
  !!a && !!b && (a.friends ?? []).includes(b.id) && (b.friends ?? []).includes(a.id);
export function locateCharacter(db, id) {
  for (const owner of db.users) {
    const character = (owner.characters ?? []).find(c => c.id === id);
    if (character) return {owner, character};
  }
  return null;
}
export function locateLibrary(db, id) {
  for (const owner of db.users) {
    const library = (owner.libraries ?? []).find(l => l.id === id);
    if (library) return {owner, library};
  }
  return null;
}
export function characterRole(viewer, owner, character) {
  if (viewer?.id === owner.id) return 'owner';
  if (!areFriends(viewer, owner)) return null;
  const grant = (character.sharing?.grants ?? []).find(g => g.userId === viewer.id);
  if (grant) return grant.role;
  return character.sharing?.visibility === 'friends' ? 'look' : null;
}
export function publicCharacter(character, role = 'look') {
  // No share-token hash or library-access proof in HTTP responses, ever.
  const {libraryProof, sharing, ...rest} = character;
  return {
    ...structuredClone(rest),
    permission: role,
    sharing: {visibility: sharing?.visibility ?? 'private',
      ...(role === 'owner' ? {grants: structuredClone(sharing?.grants ?? [])} : {})}
  };
}
export function librarySummary(owner, library) {
  return {
    id: library.id,
    owner: owner.username,
    name: library.name,
    description: library.description,
    visibility: library.visibility,
    revision: library.revision,
    contentCount: library.content?.length ?? 0,
    choiceCount: library.choices?.length ?? 0,
    hasTemplate: !!library.template
  };
}
export function canReadLibrary(viewer, owner, library, token) {
  if (viewer?.id === owner.id || library.visibility === 'public') return true;
  return library.visibility === 'link' && typeof token === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(token) &&
    library.linkHash === hashToken(token);
}
export function libraryView(owner, library, viewer) {
  return {
    ...librarySummary(owner, library),
    content: (library.content ?? []).slice(0, 50).map(entry => ({
      id: entry.definition.id,
      name: entry.definition.name ?? entry.definition.root.name ?? entry.definition.id,
      icon: entry.definition.icon,
      description: entry.definition.description,
      tags: entry.definition.tags ?? []
    })),
    choices: structuredClone(library.choices ?? []),
    canEdit: viewer?.id === owner.id
  };
}
export function validateContentEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      !entry.definition || typeof entry.definition !== 'object') invalid('Invalid library content');
  safeCatalogId(entry.definition.id);
  const catalog = new Library();
  catalog.add(entry.definition);
  // Validate the declarative property subtree before it is distributed.
  const engine = new Engine();
  const properties = catalog.prepare(entry.definition.id, 'preview_root');
  if (properties.length > 2000) invalid('Library content exceeds the property limit');
  engine.addMany(properties);
  if (entry.uiElements !== undefined) {
    if (!Array.isArray(entry.uiElements) || entry.uiElements.length > 100) {
      invalid('Too many content UI elements');
    }
    for (const element of entry.uiElements) {
      safeIdentifier(element?.id);
      validateParts(element);
    }
  }
  return structuredClone({definition: entry.definition, uiElements: entry.uiElements ?? []});
}
/** Keep a revision-keyed inverted index so repeated searches do not scan content. */
export function makeContentCache() {
  const caches = new Map();
  function get(library) {
    const current = caches.get(library.id);
    if (current?.revision === library.revision) return current;
    const catalog = new Library();
    const entries = new Map();
    for (const entry of library.content ?? []) {
      catalog.add(entry.definition);
      entries.set(entry.definition.id, entry);
    }
    const cache = {revision: library.revision, catalog, entries};
    caches.set(library.id, cache);
    if (caches.size > 128) caches.delete(caches.keys().next().value);
    return cache;
  }
  return {get, invalidate(id) {caches.delete(id);}};
}
export function validChoiceRule(rule) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) invalid('Invalid choice rule');
  safeCatalogId(rule.id);
  safeTitle(rule.name);
  if (rule.description !== undefined) safeDescription(rule.description);
  const tags = rule.tags ?? [];
  if (!Array.isArray(tags) || tags.length > 32 || tags.some(t =>
      typeof t !== 'string' || !t.trim() || t.length > 64)) invalid('Invalid choice tags');
  if (!Number.isSafeInteger(rule.count) || rule.count < 1 || rule.count > 20 ||
      !Number.isSafeInteger(rule.offerCount) || rule.offerCount < rule.count ||
      rule.offerCount > 1000) invalid('Invalid choice count or offer count');
  if (!['manual', 'condition', 'action'].includes(rule.trigger?.kind)) {
    invalid('Choose a manual, condition, or action trigger');
  }
  if (rule.trigger.kind === 'action') safeCatalogId(rule.trigger.actionId);
  if (rule.trigger.kind === 'condition') {
    safeIdentifier(rule.trigger.path);
    if (!['truthy', 'eq', 'ne', 'gt', 'gte', 'lt', 'lte'].includes(rule.trigger.op)) {
      invalid('Invalid choice condition operator');
    }
    if (rule.trigger.op !== 'truthy' && rule.trigger.value === undefined) {
      invalid('Comparison requires a value');
    }
  }
  if (rule.repeatKey !== undefined) safeIdentifier(rule.repeatKey);
  if (rule.automatic !== undefined && typeof rule.automatic !== 'boolean') {
    invalid('Invalid automatic-choice flag');
  }
  return structuredClone(rule);
}
export function conditionSatisfied(engine, trigger) {
  if (trigger.kind === 'manual') return true;
  if (trigger.kind !== 'condition') return false;
  let value;
  try { value = engine.read(trigger.path); } catch { return false; }
  switch (trigger.op) {
    case 'truthy': return Boolean(value);
    case 'eq': return Object.is(value, trigger.value);
    case 'ne': return !Object.is(value, trigger.value);
    case 'gt': return typeof value === 'number' && value > trigger.value;
    case 'gte': return typeof value === 'number' && value >= trigger.value;
    case 'lt': return typeof value === 'number' && value < trigger.value;
    case 'lte': return typeof value === 'number' && value <= trigger.value;
    default: return false;
  }
}
export function choiceKey(rule, engine) {
  if (!rule.repeatKey) return rule.id;
  let value;
  try { value = engine.read(rule.repeatKey); } catch { return null; }
  if (value === null || value === undefined || typeof value === 'object') return null;
  return rule.id + ':' + String(value);
}
export function optionsForRule(cache, rule) {
  return cache.catalog.searchByTags(rule.tags ?? [], rule.offerCount);
}
export function installLibraryContent(engine, presentation, entry, library, instanceId) {
  const namespace = 'lib_' + library.id.replaceAll('-', '') + '_' + entry.definition.id;
  const existing = engine.library.get(namespace);
  if (!existing) engine.library.add({...entry.definition, id: namespace});
  // Prepare only the selected definition. Resolve captured $root references
  // against this instance so each copy calculates independently.
  const specs = engine.library.prepare(namespace, instanceId);
  function bindFormula(node) {
    if (Array.isArray(node)) return node.map(bindFormula);
    if (!node || typeof node !== 'object') return node;
    if (typeof node.ref === 'string' &&
        (node.ref === '$root' || node.ref.startsWith('$root/'))) {
      // A descendant reference can also point at another granted child.
      return {...node, ref: instanceId + node.ref.slice('$root'.length)};
    }
    if (typeof node.ref === 'string' && node.ref.startsWith('$root.')) {
      return {...node, ref: instanceId + node.ref.slice('$root'.length)};
    }
    return Object.fromEntries(Object.entries(node).map(([k,v])=>[k,bindFormula(v)]));
  }
  for (const property of specs) {
    for (const field of Object.values(property.fields)) {
      if (field.formula) field.formula=bindFormula(field.formula);
    }
  }
  engine.addMany(specs);
  const created = specs.map(property => property.id);
  // A choice can install a reusable UI bundle as well as its properties.
  const mapping = new Map((entry.uiElements ?? []).map(element =>
    [element.id, 'ui_' + instanceId.replace(/[^A-Za-z0-9_]/g, '_') + '_' + element.id]));
  function bind(value) {
    if (typeof value === 'string') return value.replaceAll('$root', instanceId);
    if (Array.isArray(value)) return value.map(bind);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, bind(item)]));
    }
    return value;
  }
  for (const element of entry.uiElements ?? []) {
    const copy = bind(structuredClone(element));
    copy.id = mapping.get(element.id);
    if (copy.children) copy.children = copy.children.map(id => mapping.get(id) ?? id);
    validateParts(copy);
    const tabId = presentation.tabs.has(copy.tab) ? copy.tab :
      presentation.tabs.keys().next().value;
    delete copy.tab;
    presentation.addElement(copy, tabId);
  }
  return created;
}
