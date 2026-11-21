/**
 * Cached formula completion catalog. Only character selection and structural
 * property edits read Engine property descriptors. Keystrokes search a sorted
 * string index with binary prefix lookup; they never traverse the Engine.
 *
 * A character's canonical IDs, display names and field names are kept apart
 * from cached calculation values (which deliberately do not belong here).
 */
const normalize = value => String(value ?? '').toLocaleLowerCase();
const identifier = /^[A-Za-z_][A-Za-z_0-9]*$/;
const reserved = new Set(['true', 'false', 'null']);
const formatName = name =>
  identifier.test(name) && !reserved.has(normalize(name))
    ? name
    : '`' + name.replaceAll('`', '') + '`';
function lowerBound(rows, prefix) {
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].key < prefix) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
export class FormulaSuggestionIndex {
  constructor() {
    this.properties = new Map();
    this.rows = [];
    this.nameCounts = new Map();
    this.idNames = new Set();
    this.characterId = null;
    this.generation = 0;
  }
  clear() {
    this.properties.clear();
    this.rows = [];
    this.nameCounts.clear();
    this.idNames.clear();
    this.characterId = null;
    this.generation++;
  }
  load(engine, characterId) {
    this.properties.clear();
    this.characterId = characterId;
    for (const id of engine.propertyIds()) {
      this.capture(engine, id);
    }
    this.reindex();
  }
  capture(engine, id) {
    if (!engine.hasProperty(id)) {
      this.properties.delete(id);
      return;
    }
    const property = engine.require(id);
    this.properties.set(id, {
      id,
      name: property.name ?? id,
      fields: Object.keys(property.fields)
    });
  }
  /** Refresh only affected properties after a validated structural edit. */
  update(engine, mutations) {
    const changed = new Set();
    for (const edit of mutations ?? []) {
      if (
        [
          'property.add',
          'property.remove',
          'property.rename',
          'property.field.add',
          'property.field.remove',
          'property.field.rename'
        ].includes(edit.kind)
      ) {
        changed.add(edit.kind === 'property.add' ? edit.property?.id : edit.id);
      }
    }
    if (!changed.size) {
      return false;
    }
    for (const id of changed) {
      if (id) {
        this.capture(engine, id);
      }
    }
    this.reindex();
    return true;
  }
  reindex() {
    const counts = new Map();
    for (const item of this.properties.values()) {
      const key = normalize(item.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    this.nameCounts = counts;
    this.idNames = new Set([...this.properties.keys()].map(normalize));
    const rows = [];
    for (const property of this.properties.values()) {
      const alias = formatName(property.name);
      const unique = this.safeAlias(property.id);
      for (const field of property.fields) {
        const suffix = field === 'value' ? '' : '.' + field;
        const stable = formatName(property.id) + (field === 'value' ? '' : '.' + field);
        const displayed = alias + suffix;
        const insert = unique ? displayed : stable;
        const entry = {
          path: insert,
          id: property.id,
          field,
          label: property.name + ' / ' + field
        };
        rows.push({ ...entry, key: normalize(displayed) });
        // ID-based references are always available, including duplicate names.
        if (normalize(displayed) !== normalize(stable)) {
          rows.push({ ...entry, path: stable, key: normalize(stable) });
        }
      }
    }
    rows.sort((a, b) =>
      a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : a.field < b.field
                ? -1
                : a.field > b.field
                  ? 1
                  : 0
    );
    this.rows = rows;
    this.generation++;
  }
  /** Return the readable alias only when it roundtrips to this exact stable ID. */
  safeAlias(id) {
    const property = this.properties.get(id);
    if (!property) {
      return false;
    }
    const name = normalize(property.name);
    return (
      !reserved.has(name) &&
      !property.name.includes('`') &&
      this.nameCounts.get(name) === 1 &&
      (!this.idNames.has(name) || normalize(id) === name)
    );
  }
  formatReference(id, field = 'value') {
    const property = this.properties.get(id);
    if (!property) {
      return formatName(id) + (field === 'value' ? '' : '.' + field);
    }
    const prefix = this.safeAlias(id) ? formatName(property.name) : formatName(id);
    return prefix + (field === 'value' ? '' : '.' + field);
  }
  /** O(log N + requested matches), no Engine reads and no rebuilding. */
  search(prefix, limit = 10) {
    const key = normalize(prefix).trim();
    if (!key) {
      return [];
    }
    const out = [],
      seen = new Set();
    // Use lexical code-point ordering both here and in the binary search.
    const rows = this.rows;
    let index = lowerBound(rows, key);
    while (index < rows.length && out.length < limit) {
      const item = rows[index++];
      if (!item.key.startsWith(key)) {
        break;
      }
      const identity = item.id + '\u0000' + item.field;
      if (seen.has(identity)) {
        continue;
      }
      seen.add(identity);
      out.push({ path: item.path, label: item.label, id: item.id, field: item.field });
    }
    return out;
  }
}
