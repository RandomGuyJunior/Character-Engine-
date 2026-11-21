/**
 * Pure UI presentation utilities. Linked properties are display references,
 * not Engine dependency-graph nodes or calculated variables.
 *
 * Template syntax: {{propertyId.fieldId}}. The linked property's identity
 * is the authority for whether a field may be displayed.
 */
export const FEATURES = Object.freeze({
  text: {
    label: 'Text',
    help: 'A configurable text block. Write ordinary text and insert linked property values with {{property.field}}.'
  },
  bar: {
    label: 'Progress bar',
    help: 'Displays a visual ratio from two linked numeric fields, such as Health and Maximum Health.'
  },
  tooltip: {
    label: 'Tooltip',
    help: 'Shows supplementary information when the UI element is hovered or focused.'
  },
  expand: {
    label: 'Expandable information',
    help: 'Adds a click-to-expand section with extra details from linked properties.'
  },
  button: {
    label: 'Button',
    help: 'Adds an interactive button. It can run a configured character action, or expand the card.'
  }
});
const ident = v => typeof v === 'string' && v.length > 0 && v.length <= 256;
export function linkedProperties(spec) {
  const raw = spec?.props?.linkedProperties;
  if (!Array.isArray(raw)) {
    return [];
  }
  return [...new Set(raw.filter(ident))];
}
export function elementFeatures(spec) {
  const raw = spec?.props?.features;
  return Array.isArray(raw) ? [...new Set(raw.filter(x => Object.hasOwn(FEATURES, x)))] : [];
}
/** A character owns all property IDs; a display name is a friendly alias only
 * when it resolves to exactly one linked property, to avoid ambiguous reads.
 * Property's own primary value is internally the field "value".
 */
const nameKey = s =>
  String(s ?? '')
    .trim()
    .toLowerCase();
export function linkedVariableCatalog(engine, propertyIds) {
  const ids = [...new Set(propertyIds)].filter(id => engine.hasProperty(id));
  const counts = new Map();
  for (const id of ids) {
    const name = nameKey(engine.require(id).name);
    if (name) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const out = [];
  for (const id of ids) {
    const property = engine.require(id),
      name = String(property.name ?? '').trim();
    const alias = name && counts.get(nameKey(name)) === 1 ? name : null;
    for (const field of Object.keys(property.fields)) {
      const preferred = alias
        ? field === 'value'
          ? alias
          : alias + '.' + field
        : field === 'value'
          ? id
          : id + '.' + field;
      out.push({
        path: preferred,
        canonical: id + '.' + field,
        label: (name || id) + (field === 'value' ? '' : ' / ' + field),
        value: engine.read(id + '.' + field)
      });
    }
  }
  return out;
}
export function fieldSuggestions(engine, propertyIds) {
  return linkedVariableCatalog(engine, propertyIds);
}
export function resolveLinkedVariable(token, engine, propertyIds) {
  const input = String(token ?? '').trim(),
    ids = [...new Set(propertyIds)].filter(id => engine.hasProperty(id));
  const match = [];
  for (const id of ids) {
    const property = engine.require(id),
      name = String(property.name ?? '').trim();
    const candidates = [id, ...(name ? [name] : [])];
    for (const alias of candidates) {
      if (input.toLowerCase() === alias.toLowerCase() && Object.hasOwn(property.fields, 'value')) {
        match.push({ property: id, field: 'value' });
      }
      for (const field of Object.keys(property.fields)) {
        if (input.toLowerCase() === (alias + '.' + field).toLowerCase()) {
          match.push({ property: id, field });
        }
      }
    }
  }
  // Both ID and display name may point at the same canonical field.
  const unique = [...new Map(match.map(x => [x.property + '.' + x.field, x])).values()];
  return unique.length === 1 ? unique[0] : null;
}
export function interpolate(template, engine, propertyIds) {
  return String(template ?? '').replace(/\{\{([^{}]+)\}\}/g, (_, raw) => {
    const binding = resolveLinkedVariable(raw, engine, propertyIds);
    if (!binding) {
      return '—';
    }
    const value = engine.read(binding.property + '.' + binding.field);
    return value === null || value === undefined
      ? '—'
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value);
  });
}
export function valueForLinkedPath(path, engine, propertyIds) {
  if (!ident(path)) {
    return undefined;
  }
  const binding = resolveLinkedVariable(path, engine, propertyIds);
  return binding ? engine.read(binding.property + '.' + binding.field) : undefined;
}
export function addFeature(spec, feature) {
  if (!Object.hasOwn(FEATURES, feature)) {
    throw Error('Unsupported UI feature ' + feature);
  }
  const result = structuredClone(spec),
    props = result.props ?? {};
  const features = elementFeatures(result);
  if (!features.includes(feature)) {
    features.push(feature);
  }
  result.props = { ...props, features };
  return result;
}
export function removeFeature(spec, feature) {
  const result = structuredClone(spec),
    props = result.props ?? {};
  result.props = { ...props, features: elementFeatures(result).filter(x => x !== feature) };
  return result;
}
/** Display comparison is precise for structured JSON, but O(1) for scalars. */
export function sameDisplayValue(a, b) {
  if (Object.is(a, b)) {
    return true;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  if (Array.isArray(a)) {
    return a.length === b.length && a.every((v, i) => sameDisplayValue(v, b[i]));
  }
  const keys = Object.keys(a),
    otherKeys = Object.keys(b);
  return (
    keys.length === otherKeys.length &&
    keys.every(key => Object.hasOwn(b, key) && sameDisplayValue(a[key], b[key]))
  );
}
/** Return only actual value transitions, not recalculations or redundant writes. */
export function isChangedValue(change) {
  return change?.kind === 'value' && !sameDisplayValue(change.old, change.value);
}
