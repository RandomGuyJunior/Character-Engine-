/**
 * LOCAL DEVELOPMENT ACCOUNT SERVICE — NOT A PRODUCTION IDENTITY PROVIDER.
 * Uses Node scrypt password hashing and opaque HttpOnly cookie sessions.
 * Single-process JSON persistence is intentionally limited to localhost and
 * must be replaced by a transactional database + security-reviewed auth layer
 * before any public deployment.
 */
import {
  randomBytes,
  randomUUID,
  scrypt as rawScrypt,
  createHash,
  timingSafeEqual
} from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, rename, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { Engine } from '../dist/src/engine.js';
import { Presentation } from '../dist/src/presentation.js';
import { ContainerRuntime } from '../dist/src/containers.js';
import { validateSnapshotInput } from '../dist/src/validate.js';
import { validateParts } from './composable-parts.mjs';
import { linkedProperties } from './sheet-features.mjs';
import { createCommunityApi } from './community-api.mjs';
import { createPartyApi } from './party-api.mjs';

const scrypt = promisify(rawScrypt);
const COOKIE = 'ajourney_session';
const AGE = 7 * 24 * 60 * 60 * 1000;
const invalid = new Error('Invalid email or password');
const isText = (v, min = 1, max = 256) =>
  typeof v === 'string' && v.trim().length >= min && v.length <= max;
const text = v => String(v ?? '');
const secretHash = t => createHash('sha256').update(t).digest('hex');
const hashPassword = async (password, salt) =>
  (
    await scrypt(password, Buffer.from(salt, 'hex'), 64, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024
    })
  ).toString('hex');
const cookie = req =>
  (req.headers.cookie ?? '')
    .split(';')
    .map(s => s.trim())
    .find(s => s.startsWith(COOKIE + '='))
    ?.slice(COOKIE.length + 1);
const allowed = req => {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && origin !== 'http://' + host) {
    return false;
  }
  if (
    req.headers['sec-fetch-site'] &&
    !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])
  ) {
    return false;
  }
  return true;
};
const json = (res, status, value, headers = {}) => {
  // Serialize before writing headers. A serialization error must not leave a
  // half-started HTTP response that the request error handler cannot replace.
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers
  });
  res.end(body);
};
const error = (res, status, message) => json(res, status, { error: message });
const fromBody = async req => {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
    throw Object.assign(Error('Expected application/json'), { httpStatus: 415 });
  }
  let size = 0,
    parts = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) {
      throw Object.assign(Error('Request too large'), { httpStatus: 413 });
    }
    parts.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw Object.assign(Error('Invalid JSON'), { httpStatus: 400 });
  }
  validateSnapshotInput(value, 'Request');
  return value;
};
const identity = username => {
  if (!isText(username, 3, 64) || !/^[a-zA-Z0-9_.-]+$/.test(username)) {
    throw Error('Username must be 3–64 letters, numbers, dots, hyphens or underscores');
  }
  return username.toLowerCase();
};
const checkName = name => {
  if (!isText(name, 1, 100)) {
    throw Error('Name must be 1–100 characters');
  }
  return name.trim();
};
const sheet = id => ({
  id: 'sheet_' + id,
  version: 1,
  tabs: [{ id: 'overview', title: 'Overview', elements: [] }],
  elements: []
});
const safeId = v => {
  if (
    !isText(v, 1, 128) ||
    !/^[a-zA-Z0-9_./:-]+$/.test(v) ||
    ['__proto__', 'constructor', 'prototype'].includes(v)
  ) {
    throw Error('Invalid identifier');
  }
  return v;
};
const applyMutation = (engine, presentation, mutation) => {
  if (!mutation || typeof mutation !== 'object') {
    throw Error('Invalid edit command');
  }
  switch (mutation.kind) {
    case 'property.add': {
      const x = mutation.property;
      safeId(x?.id);
      if (x.parent) {
        safeId(x.parent);
      }
      if (!x.fields || typeof x.fields !== 'object' || Array.isArray(x.fields)) {
        throw Error('Expected property fields');
      }
      engine.add(x);
      break;
    }
    case 'property.rename':
      engine.rename(safeId(mutation.id), checkName(mutation.name));
      break;
    case 'property.move':
      engine.move(safeId(mutation.id), mutation.parent ? safeId(mutation.parent) : undefined);
      break;
    case 'property.remove':
      engine.remove(safeId(mutation.id));
      break;
    case 'property.field.add':
      engine.addField(safeId(mutation.id), safeId(mutation.field), mutation.config);
      break;
    case 'property.field.remove':
      engine.removeField(safeId(mutation.id), safeId(mutation.field));
      break;
    case 'property.value.set':
      engine.set(safeId(mutation.id) + '.' + safeId(mutation.field), mutation.value);
      break;
    case 'property.formula.set':
      engine.setFormula(
        safeId(mutation.id) + '.' + safeId(mutation.field),
        mutation.formula ?? undefined
      );
      break;
    case 'property.metadata.set':
      engine.setMetadata(safeId(mutation.id), safeId(mutation.key), mutation.value);
      break;
    case 'tab.add':
      presentation.addTab({
        id: safeId(mutation.id),
        title: checkName(mutation.title),
        elements: []
      });
      break;
    case 'tab.rename':
      presentation.renameTab(safeId(mutation.id), checkName(mutation.title));
      break;
    case 'tab.columns.set':
      presentation.setTabColumns(safeId(mutation.id), mutation.columns);
      break;
    case 'tab.remove':
      presentation.removeTab(safeId(mutation.id));
      break;
    case 'element.add': {
      safeId(mutation.element?.id);
      validateParts(mutation.element);
      presentation.addElement(mutation.element, safeId(mutation.tab));
      break;
    }
    case 'element.update':
      safeId(mutation.element?.id);
      validateParts(mutation.element);
      presentation.updateElement(mutation.element);
      break;
    case 'element.remove':
      presentation.removeElement(safeId(mutation.id));
      break;
    case 'element.move':
      presentation.moveElement(safeId(mutation.id), safeId(mutation.tab), mutation.index);
      break;
    case 'element.nest':
      presentation.nestElement(safeId(mutation.id), safeId(mutation.parent), mutation.index);
      break;
    case 'player.element.drop': {
      // Player-mode drag/drop is a gameplay action, not a free layout edit.
      // The saved source/target component flags are checked on the server.
      const sourceId = safeId(mutation.id);
      const targetId = safeId(mutation.parent);
      const source = presentation.elements.get(sourceId);
      const target = presentation.elements.get(targetId);
      if (!source?.props?.draggable || !target?.props?.dropTargetEnabled ||
          !presentation.canNestElement(sourceId, targetId)) {
        throw Error('This player drag/drop interaction is not configured or admitted');
      }
      const sourceProperties = linkedProperties(source);
      const targetProperties = linkedProperties(target);
      if (sourceProperties.length !== 1 || targetProperties.length !== 1) {
        throw Error('Playable drag/drop needs exactly one linked source and container property');
      }
      engine.move(sourceProperties[0], targetProperties[0]);
      presentation.nestElement(sourceId, targetId);
      break;
    }
    default:
      throw Error('Unsupported editing command');
  }
};
const route = path => /^\/api\/characters\/([^/]+)$/.exec(path)?.[1];
export function createAccountApi({ dataDir }) {
  const filename = join(dataDir, 'accounts.json');
  const sessions = new Map(); // opaque session-token digest -> {id, expires}
  const attempts = new Map();
  let lock = Promise.resolve();
  const queue = fn => {
    const result = lock.then(fn);
    lock = result.catch(() => {});
    return result;
  };
  async function load() {
    try {
      const data = JSON.parse(await readFile(filename, 'utf8'));
      validateSnapshotInput(data, 'Local account store');
      if (data.version !== 1 || !Array.isArray(data.users)) {
        throw Error('Invalid local account store');
      }
      return data;
    } catch (e) {
      if (e.code === 'ENOENT') {
        return { version: 1, users: [] };
      }
      throw e;
    }
  }
  async function save(data) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const tmp = join(dataDir, '.write-' + randomUUID());
    try {
      await writeFile(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
      await chmod(tmp, 0o600);
      await rename(tmp, filename);
    } catch (e) {
      const { rm } = await import('node:fs/promises');
      await rm(tmp, { force: true });
      throw e;
    }
  }
  function setSession(res, id) {
    const token = randomBytes(32).toString('hex');
    sessions.set(secretHash(token), { id, expires: Date.now() + AGE });
    return {
      ['set-cookie']: COOKIE + '=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800'
    };
  }
  function current(req, db) {
    const token = cookie(req);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
      return null;
    }
    const key = secretHash(token),
      session = sessions.get(key);
    if (!session) {
      return null;
    }
    if (session.expires < Date.now()) {
      sessions.delete(key);
      return null;
    }
    return db.users.find(u => u.id === session.id) ?? null;
  }
  const summary = u => ({ id: u.id, username: u.username });
  const chars = u => u.characters.map(({ id, name, revision }) => ({ id, name, revision }));
  function throttle(req, user) {
    const key = (req.socket.remoteAddress ?? '?') + ':' + user;
    const now = Date.now();
    let a = attempts.get(key);
    if (!a || a.reset < now) {
      a = { count: 0, reset: now + 10 * 60 * 1000 };
      attempts.set(key, a);
    }
    if (a.count >= 10) {
      throw Object.assign(Error('Too many attempts. Try again later.'), { httpStatus: 429 });
    }
    a.count++;
    if (attempts.size > 10000) {
      for (const [id, v] of attempts) {
        if (v.reset < now) {
          attempts.delete(id);
        }
      }
    }
  }
  const community = createCommunityApi({ load, save, queue, fromBody, json, error });
  const partyApi = createPartyApi({ load, save, queue, fromBody, json, error });
  async function handle(req, res, pathname) {
    if (!pathname.startsWith('/api/')) {
      return false;
    }
    if (!allowed(req)) {
      error(res, 403, 'Cross-origin requests denied');
      return true;
    }
    try {
      if (req.method === 'POST' && pathname === '/api/register') {
        const body = await fromBody(req);
        const username = identity(body.username);
        if (!isText(body.password, 12, 256)) {
          throw Error('Password must be 12–256 characters');
        }
        return await queue(async () => {
          const db = await load();
          throttle(req, username);
          if (db.users.some(u => u.username === username)) {
            error(res, 409, 'Username unavailable');
            return true;
          }
          const salt = randomBytes(24).toString('hex');
          const hash = await hashPassword(body.password, salt);
          const user = { id: randomUUID(), username, salt, passwordHash: hash, characters: [] };
          db.users.push(user);
          await save(db);
          json(res, 201, { user: summary(user) }, setSession(res, user.id));
          return true;
        });
      }
      if (req.method === 'POST' && pathname === '/api/login') {
        const body = await fromBody(req);
        const username = identity(body.username);
        if (!isText(body.password, 1, 256)) {
          throw invalid;
        }
        throttle(req, username);
        const db = await load(),
          user = db.users.find(u => u.username === username);
        const dummy = '0'.repeat(48),
          expected = user?.passwordHash ?? '0'.repeat(128);
        const actual = await hashPassword(body.password, user?.salt ?? dummy);
        if (!timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex')) || !user) {
          throw invalid;
        }
        attempts.delete((req.socket.remoteAddress ?? '?') + ':' + username);
        json(res, 200, { user: summary(user) }, setSession(res, user.id));
        return true;
      }
      if (req.method === 'POST' && pathname === '/api/logout') {
        const token = cookie(req);
        if (token) {
          sessions.delete(secretHash(token));
        }
        json(
          res,
          200,
          { ok: true },
          { 'set-cookie': COOKIE + '=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' }
        );
        return true;
      }
      const db = await load(),
        user = current(req, db);
      if (await community.handle(req, res, pathname, user, db)) {
        return true;
      }
      if (await partyApi.handle(req, res, pathname, user, db)) {
        return true;
      }
      if (!user) {
        error(res, 401, 'Sign in required');
        return true;
      }
      if (req.method === 'GET' && pathname === '/api/session') {
        json(res, 200, { user: summary(user) });
        return true;
      }
      if (req.method === 'GET' && pathname === '/api/characters') {
        json(res, 200, { characters: chars(user) });
        return true;
      }
      if (req.method === 'POST' && pathname === '/api/characters') {
        const body = await fromBody(req),
          name = checkName(body.name);
        return await queue(async () => {
          const fresh = await load(),
            owner = fresh.users.find(u => u.id === user.id);
          if (owner.characters.length >= 128) {
            error(res, 400, 'Local character limit reached');
            return true;
          }
          const engine = new Engine(),
            id = randomUUID(),
            record = community.characterFromLibrary(fresh, owner, body, id, name) ??
              { id, name, revision: 1, ownerId: owner.id, game: engine.exportGame(), sheet: sheet(id) };
          owner.characters.push(record);
          await save(fresh);
          json(res, 201, { character: community.publicCharacter(record, 'owner') });
          return true;
        });
      }
      const characterId = route(pathname);
      if (characterId && req.method === 'GET') {
        const found = community.locateCharacter(db, characterId);
        const role = found && community.characterRole(user, found.owner, found.character);
        if (!role) {
          error(res, 404, 'Character not found');
          return true;
        }
        json(res, 200, {
          character: community.publicCharacter(found.character, role),
          owner: { id: found.owner.id, username: found.owner.username }
        });
        return true;
      }
      if (characterId && req.method === 'DELETE') {
        const body = await fromBody(req);
        if (!Number.isSafeInteger(body.revision) || body.confirm !== true) {
          throw Error('Deletion requires confirmation and current revision');
        }
        return await queue(async () => {
          const fresh = await load(),
            owner = fresh.users.find(u => u.id === user.id);
          const index = owner.characters.findIndex(c => c.id === characterId);
          if (index === -1) {
            error(res, 404, 'Character not found');
            return true;
          }
          if (owner.characters[index].revision !== body.revision) {
            error(res, 409, 'Character was changed; refresh before deleting');
            return true;
          }
          owner.characters.splice(index, 1);
          for (const party of fresh.parties ?? []) {
            if (party.characters.includes(characterId)) {
              party.characters = party.characters.filter(id => id !== characterId);
              party.revision++;
            }
          }
          await save(fresh);
          json(res, 200, { deleted: characterId });
          return true;
        });
      }
      if (characterId && req.method === 'PATCH') {
        const body = await fromBody(req);
        if (
          !Number.isSafeInteger(body.revision) ||
          !Array.isArray(body.mutations) ||
          body.mutations.length > 30
        ) {
          throw Error('Invalid revision or edits');
        }
        if (body.name !== undefined) {
          checkName(body.name);
        }
        return await queue(async () => {
          const fresh = await load(),
            found = community.locateCharacter(fresh, characterId);
          if (!found) {
            error(res, 404, 'Character not found');
            return true;
          }
          const {owner, character: original} = found;
          const role = community.characterRole(user, owner, original);
          if (!role) {
            error(res, 404, 'Character not found');
            return true;
          }
          if (role === 'look') {
            error(res, 403, 'Look permission cannot change a character');
            return true;
          }
          if (role !== 'owner' && (body.name !== undefined || body.containerConfig !== undefined)) {
            error(res, 403, 'Only the owner may rename or reconfigure the character');
            return true;
          }
          // Play means operate a character, not author its rules or sheet.
          // Validate the WHOLE batch before entering a transaction: a mixed
          // allowed/disallowed batch must never partially apply.
          const playableKinds=new Set(['property.value.set','player.element.drop']);
          if (role === 'play' && body.mutations.some(command=>
            !command || !playableKinds.has(command.kind))) {
            error(res,403,'Play permission allows value changes and configured inventory moves, not character or sheet design');
            return true;
          }
          if (original.revision !== body.revision) {
            error(res, 409, 'Character was changed; refresh and retry');
            return true;
          }
          const engine = Engine.fromGame(original.game),
            presentation = new Presentation(engine, original.sheet, { id: 'studio', tokens: {} });
          // Optional declarative admission rules are attached to the same authoritative
          // hierarchy. The runtime guards every Engine.move/add/remove before commit.
          const containerConfig =
            body.containerConfig === undefined
              ? original.containerConfig
              : body.containerConfig === null
                ? undefined
                : body.containerConfig;
          let containers;
          try {
            if (containerConfig) {
              containers = new ContainerRuntime(engine, containerConfig);
            }
            let applied = original;
            engine.transaction(() => {
              for (const command of body.mutations) {
                applyMutation(engine, presentation, command);
              }
              applied = community.applyAutomaticConditions(fresh, original, engine, presentation);
            });
            const next = {
              ...applied,
              revision: original.revision + 1,
              name: body.name === undefined ? original.name : checkName(body.name),
              game: engine.exportGame(),
              sheet: presentation.exportLayout()
            };
            if (containerConfig) {
              next.containerConfig = containerConfig;
            } else {
              delete next.containerConfig;
            }
            owner.characters.splice(
              owner.characters.findIndex(c => c.id === characterId),
              1,
              next
            );
            await save(fresh);
            json(res, 200, { character: community.publicCharacter(next, role) });
            return true;
          } finally {
            containers?.dispose();
            presentation.dispose();
          }
        });
      }
      error(res, 404, 'Endpoint not found');
      return true;
    } catch (e) {
      const msg = e === invalid ? 'Invalid email or password' : text(e.message);
      const status = e.httpStatus ?? (e === invalid ? 401 : 400);
      error(res, status, msg);
      return true;
    }
  }
  return { handle };
}
