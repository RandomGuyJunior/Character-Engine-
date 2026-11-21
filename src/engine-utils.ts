/**
 * Reusable, side-effect-free Engine helpers.
 *
 * Keep path parsing, scalar checks and event trigger matching independent of
 * Engine mutation and scheduling. Their exact errors are externally observed.
 */
import { validateJson } from './validate.js';
import type { Expr, FieldSpec, Json, ChangeTrigger, Change } from './types.js';

export const path = (id: string, field: string) => `${id}.${field}`;
export const parts = (key: string): [string, string] => {
  const dot = key.lastIndexOf('.');
  if (dot < 1 || dot === key.length - 1) {
    throw Error(`Expected property.field: ${key}`);
  }
  return [key.slice(0, dot), key.slice(dot + 1)];
};
export const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export const number = (n: unknown): number => {
  if (!isNumber(n)) {
    throw Error(`Expected finite number; got ${String(n)}`);
  }
  return n;
};
export const text = (v: unknown): string => {
  if (typeof v !== 'string') {
    throw Error(`Expected string; got ${String(v)}`);
  }
  return v;
};
export const equal = (a: unknown, b: unknown) => Object.is(a, b); // JSON objects should be immutable between sets
export function expressionRefs(e: Expr, found: Set<string>, self?: string) {
  if ('ref' in e) {
    found.add(e.ref);
  } else if ('self' in e && self) {
    found.add(path(self, e.self));
  } else if ('op' in e) {
    for (const a of e.args) {
      expressionRefs(a, found, self);
    }
  }
}
export function checkType(field: FieldSpec, value: Json): void {
  if (field.type === 'json') {
    validateJson(value, 'Property field');
    return;
  }
  if (value === null) {
    return;
  }
  if (typeof value !== field.type || value instanceof Array) {
    throw Error(`Type mismatch: expected ${field.type}`);
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw Error('Non-finite numeric value');
  }
}
export function matches(trigger: ChangeTrigger, change: Change) {
  if (change.kind !== 'value' || trigger.path !== change.path) {
    return false;
  }
  const a = change.old,
    b = change.value,
    v = trigger.value;
  switch (trigger.test) {
    case 'changed':
      return !equal(a, b);
    case 'increased':
      return isNumber(a) && isNumber(b) && b > a;
    case 'decreased':
      return isNumber(a) && isNumber(b) && b < a;
    case 'becomes':
      return equal(b, v) && !equal(a, b);
    case 'appears':
      return a === undefined && b !== undefined;
    case 'disappears':
      return a !== undefined && b === undefined;
    case 'crossesAbove':
      return isNumber(v) && isNumber(a) && isNumber(b) && a <= v && b > v;
    case 'crossesBelow':
      return isNumber(v) && isNumber(a) && isNumber(b) && a >= v && b < v;
  }
}
