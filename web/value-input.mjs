/**
 * Authoring choices for Engine field values.
 *
 * List and dictionary are human-friendly shapes of the Engine's JSON type,
 * not additional runtime types; saved data and formulas remain compatible.
 */
import { parseAuthoredValue } from './formula-language.mjs';

export const PROPERTY_VALUE_TYPES = Object.freeze({
  number: 'Number — a finite numeric value, such as 12.',
  string: 'Text — words or other string content.',
  boolean: 'True / false — a logical state or toggle.',
  json: 'Structured JSON — any JSON-compatible value.',
  list: 'List — an ordered JSON array, such as ["Sword", "Shield"].',
  dictionary: 'Dictionary — named entries, such as {"strength": 12}.'
});

export function nativeValueType(type) {
  if (!Object.hasOwn(PROPERTY_VALUE_TYPES, type)) {
    throw Error('Unsupported property value type: ' + type);
  }
  return type === 'list' || type === 'dictionary' ? 'json' : type;
}

export function defaultPropertyValue(type) {
  switch (type) {
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'list':
      return [];
    case 'json':
    case 'dictionary':
      return {};
    case 'string':
      return '';
    default:
      throw Error('Unsupported property value type: ' + type);
  }
}

export function authoredFieldConfig(input, selectedType, engine, { optional = false } = {}) {
  const type = nativeValueType(selectedType);
  const value = String(input ?? '');
  if (!value.trim()) {
    return optional ? { type } : { type, value: defaultPropertyValue(selectedType) };
  }
  const parsed = parseAuthoredValue(value, type, engine);
  if (parsed.kind === 'formula') {
    return { type, formula: parsed.formula };
  }
  if (selectedType === 'list' && !Array.isArray(parsed.value)) {
    throw Error('A list must be a JSON array, such as ["one", "two"]');
  }
  if (
    selectedType === 'dictionary' &&
    (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value))
  ) {
    throw Error('A dictionary must be a JSON object, such as {"name": "value"}');
  }
  return { type, value: parsed.value };
}
