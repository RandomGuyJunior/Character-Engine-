/** Validate untrusted declarative rules ONCE when installed, not on every calculation. */
import type {
  Expr,
  Effect,
  FieldType,
  Json,
  Command,
  EventSpec,
  EventHandlerSpec,
  Selector
} from './types.js';

const arity: Readonly<Record<string, readonly [number, number]>> = {
  add: [0, Infinity],
  mul: [0, Infinity],
  min: [1, Infinity],
  max: [1, Infinity],
  and: [0, Infinity],
  or: [0, Infinity],
  concat: [0, Infinity],
  coalesce: [1, Infinity],
  sub: [2, 2],
  div: [2, 2],
  eq: [2, 2],
  ne: [2, 2],
  lt: [2, 2],
  lte: [2, 2],
  gt: [2, 2],
  gte: [2, 2],
  floor: [1, 1],
  ceil: [1, 1],
  abs: [1, 1],
  neg: [1, 1],
  not: [1, 1],
  if: [3, 3]
};
const has = (object: object, name: string) => Object.prototype.hasOwnProperty.call(object, name);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** Validate JSON inputs iteratively, so deeply nested input cannot recurse indefinitely. */
export function validateJson(
  value: unknown,
  label = 'JSON',
  maxNodes = 100000
): asserts value is Json {
  const seen = new Set<object>();
  const pending = [value];
  let nodes = 0;

  while (pending.length) {
    const item = pending.pop();
    if (++nodes > maxNodes) {
      throw Error(`${label} exceeds JSON size limit`);
    }

    if (item === null || typeof item === 'string' || typeof item === 'boolean') {
      continue;
    }
    if (typeof item === 'number' && Number.isFinite(item)) {
      continue;
    }
    if (!item || typeof item !== 'object') {
      throw Error(`${label} contains non-JSON data`);
    }
    if (seen.has(item)) {
      throw Error(`${label} has a cycle or repeated object reference`);
    }
    seen.add(item);

    if (Array.isArray(item)) {
      pending.push(...item);
      continue;
    }

    const prototype = Object.getPrototypeOf(item);
    if (prototype !== Object.prototype && prototype !== null) {
      throw Error(`${label} has an unsupported object prototype`);
    }

    for (const key of Object.keys(item)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw Error(`${label} has unsafe key`);
      }
      pending.push((item as Record<string, unknown>)[key]);
    }
  }
}

/** Reject unknown expression operators, malformed references, and deeply nested ASTs. */
export function validateExpr(value: unknown): asserts value is Expr {
  const stack: [unknown, number][] = [[value, 0]];
  let nodes = 0;

  while (stack.length) {
    const [node, depth] = stack.pop()!;
    if (++nodes > 4096 || depth > 128) {
      throw Error('Expression exceeds complexity limit');
    }
    if (!object(node)) {
      throw Error('Expression must be an object');
    }

    const kinds = [
      'const',
      'ref',
      'payload',
      'actor',
      'self',
      'source',
      'target',
      'selection',
      'op'
    ].filter(kind => has(node, kind));

    if (kinds.length !== 1) {
      throw Error('Expression needs exactly one expression kind');
    }

    switch (kinds[0]) {
      case 'const':
        validateJson(node.const, 'Expression constant');
        break;
      case 'selection': {
        const selection = node.selection;
        if (
          !object(selection) ||
          !nonempty(selection.slot) ||
          (selection.index !== undefined &&
            (!Number.isSafeInteger(selection.index) || (selection.index as number) < 0))
        ) {
          throw Error('Invalid selected target reference');
        }
        break;
      }
      case 'actor':
        if (node.actor !== 'source' && node.actor !== 'target') {
          throw Error('Invalid actor reference');
        }
        break;
      case 'ref':
      case 'payload':
      case 'self':
      case 'source':
      case 'target':
        if (!nonempty(node[kinds[0]])) {
          throw Error(`Invalid ${kinds[0]} reference`);
        }
        break;
      case 'op': {
        const bounds = arity[String(node.op)];
        if (!bounds) {
          throw Error(`Unknown expression operator: ${String(node.op)}`);
        }
        if (
          !Array.isArray(node.args) ||
          node.args.length < bounds[0] ||
          node.args.length > bounds[1]
        ) {
          throw Error(`Invalid arity for ${String(node.op)}`);
        }
        for (const argument of node.args) {
          stack.push([argument, depth + 1]);
        }
        break;
      }
    }
  }
}

export function validatePayload(
  payload: unknown,
  schema?: Record<string, FieldType>
): asserts payload is Record<string, Json> {
  if (!object(payload)) {
    throw Error('Operation payload must be an object');
  }
  validateJson(payload, 'Operation payload');
  if (!schema) {
    return;
  }
  for (const [field, type] of Object.entries(schema)) {
    if (!has(payload, field)) {
      throw Error(`Missing operation payload field: ${field}`);
    }
    const value = payload[field];
    if (type !== 'json' && value !== null && typeof value !== type) {
      throw Error(`Invalid payload type for ${field}: expected ${type}`);
    }
    if (!['number', 'string', 'boolean', 'json'].includes(type)) {
      throw Error(`Unknown payload type ${type}`);
    }
  }
}

export function validateEffects(effects: unknown, depth = 0): asserts effects is Effect[] {
  if (depth > 32 || !Array.isArray(effects) || effects.length > 4096) {
    throw Error('Invalid effect list');
  }
  for (const effect of effects) {
    if (!object(effect)) {
      throw Error('Effect must be an object');
    }
    switch (effect.kind) {
      case 'payloadSet':
        if (!nonempty(effect.key)) {
          throw Error('PayloadSet needs a key');
        }
        validateExpr(effect.value);
        break;
      case 'fieldSet':
      case 'fieldAdd':
        validateExpr(effect.path);
        validateExpr(effect.value);
        if (effect.actor !== undefined && effect.actor !== 'source' && effect.actor !== 'target') {
          throw Error('Invalid effect actor');
        }
        break;
      case 'activate':
        validateExpr(effect.property);
        if (
          typeof effect.active !== 'boolean' ||
          (effect.actor !== undefined && effect.actor !== 'source' && effect.actor !== 'target')
        ) {
          throw Error('Invalid activation effect');
        }
        break;
      case 'submit': {
        if (!nonempty(effect.definition)) {
          throw Error('Submission needs a definition');
        }
        validateExpr(effect.source);
        validateExpr(effect.target);
        validateExpr(effect.speed);
        if (!object(effect.payload)) {
          throw Error('Submission needs a payload');
        }
        for (const x of Object.values(effect.payload)) {
          validateExpr(x);
        }
        break;
      }
      case 'submitTargets': {
        if (!nonempty(effect.definition) || !object(effect.targets) || !object(effect.payload)) {
          throw Error('Invalid multi-target submission');
        }
        validateExpr(effect.source);
        validateExpr(effect.speed);
        for (const entries of Object.values(effect.targets)) {
          if (!Array.isArray(entries)) {
            throw Error('Submission targets must be arrays');
          }
          for (const value of entries) {
            validateExpr(value);
          }
        }
        for (const value of Object.values(effect.payload)) {
          validateExpr(value);
        }
        break;
      }
      case 'decision': {
        if (
          !nonempty(effect.prompt) ||
          !Array.isArray(effect.choices) ||
          !effect.choices.length ||
          !effect.choices.every(nonempty) ||
          new Set(effect.choices).size !== effect.choices.length
        ) {
          throw Error('Invalid decision choices');
        }
        if (!object(effect.onChoice)) {
          throw Error('Invalid decision effects');
        }
        for (const c of effect.choices) {
          if (!has(effect.onChoice, c)) {
            throw Error(`Missing decision branch: ${c}`);
          }
          validateEffects(effect.onChoice[c], depth + 1);
        }
        break;
      }
      case 'applyCondition': {
        if (!nonempty(effect.definition)) {
          throw Error('Condition effect needs a definition');
        }
        validateExpr(effect.id);
        if (effect.source !== undefined) {
          validateExpr(effect.source);
        }
        if (effect.actor !== undefined && effect.actor !== 'source' && effect.actor !== 'target') {
          throw Error('Invalid condition actor');
        }
        break;
      }
      case 'tickConditions': {
        validateExpr(effect.event);
        if (effect.actor !== undefined && effect.actor !== 'source' && effect.actor !== 'target') {
          throw Error('Invalid condition clock actor');
        }
        break;
      }
      case 'cancel':
        break;
      default:
        throw Error(`Unknown operation effect: ${String(effect.kind)}`);
    }
  }
}

/** One-time validation for event/command configuration. There is no validation
 * or cloning on every event firing, keeping dispatch hot paths minimal.
 */
export function validateSelector(selector: unknown): asserts selector is Selector {
  if (!object(selector) || !object(selector.where)) {
    throw Error('Invalid selector');
  }
  const fields = selector.fields;
  if (fields !== undefined && !object(fields)) {
    throw Error('Invalid selector fields');
  }
  if (selector.activeOnly !== undefined && typeof selector.activeOnly !== 'boolean') {
    throw Error('Invalid selector activeOnly policy');
  }
  for (const entries of [selector.where, ...(fields ? [fields] : [])]) {
    if (Object.keys(entries).length > 256) {
      throw Error('Selector exceeds field limit');
    }
    for (const [key, value] of Object.entries(entries)) {
      if (!nonempty(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw Error('Invalid selector field name');
      }
      if (
        value !== null &&
        typeof value !== 'string' &&
        typeof value !== 'boolean' &&
        !(typeof value === 'number' && Number.isFinite(value))
      ) {
        throw Error('Selector comparisons require scalar values');
      }
    }
  }
}
export function validateCommands(value: unknown): asserts value is Command[] {
  if (!Array.isArray(value) || value.length > 4096) {
    throw Error('Invalid event command list');
  }
  for (const command of value) {
    if (!object(command)) {
      throw Error('Event command must be an object');
    }
    switch (command.kind) {
      case 'set':
      case 'add':
        if (!nonempty(command.path)) {
          throw Error('Command needs a field path');
        }
        validateExpr(command.value);
        break;
      case 'activate':
        if (
          !nonempty(command.property) ||
          typeof command.active !== 'boolean' ||
          (command.reason !== undefined && !nonempty(command.reason))
        ) {
          throw Error('Invalid activation command');
        }
        break;
      case 'event':
        if (!nonempty(command.id)) {
          throw Error('Event command needs an ID');
        }
        break;
      case 'instantiate':
        if (
          !nonempty(command.definition) ||
          !nonempty(command.instance) ||
          (command.parent !== undefined && !nonempty(command.parent))
        ) {
          throw Error('Invalid instantiate command');
        }
        break;
      case 'operation': {
        const input = command.input;
        if (
          !object(input) ||
          !nonempty(input.definition) ||
          !nonempty(input.source) ||
          !nonempty(input.target) ||
          typeof input.speed !== 'number' ||
          !Number.isFinite(input.speed) ||
          (input.id !== undefined && !nonempty(input.id))
        ) {
          throw Error('Invalid operation command');
        }
        validatePayload(input.payload);
        break;
      }
      case 'selectSet':
      case 'selectAdd':
        validateSelector(command.selector);
        if (!nonempty(command.field)) {
          throw Error('Selection command needs a field name');
        }
        validateExpr(command.value);
        break;
      default:
        throw Error('Unknown event command: ' + String(command.kind));
    }
  }
}
const triggerTests = new Set([
  'changed',
  'increased',
  'decreased',
  'becomes',
  'appears',
  'disappears',
  'crossesAbove',
  'crossesBelow'
]);
function validateEventTrigger(input: unknown, manual: boolean): void {
  if (!object(input)) {
    throw Error('Invalid event trigger');
  }
  if (input.kind === 'manual' && manual) {
    return;
  }
  if (input.kind !== 'field' || !nonempty(input.path) || !triggerTests.has(String(input.test))) {
    throw Error('Invalid field event trigger');
  }
  if (input.value !== undefined) {
    validateJson(input.value, 'Event threshold');
  }
  if (
    ['becomes', 'crossesAbove', 'crossesBelow'].includes(String(input.test)) &&
    input.value === undefined
  ) {
    throw Error('Event threshold is required');
  }
}
export function validateEventSpec(spec: unknown): asserts spec is EventSpec {
  if (
    !object(spec) ||
    !nonempty(spec.id) ||
    !Array.isArray(spec.triggers) ||
    spec.triggers.length > 4096
  ) {
    throw Error('Invalid event specification');
  }
  for (const trigger of spec.triggers) {
    validateEventTrigger(trigger, true);
  }
  if (spec.actions !== undefined) {
    validateCommands(spec.actions);
  }
  const policy = spec.policy;
  if (policy !== undefined) {
    if (!object(policy)) {
      throw Error('Invalid event firing policy');
    }
    switch (policy.kind) {
      case 'every':
        break;
      case 'everyN':
        if (!Number.isSafeInteger(policy.n) || (policy.n as number) < 1) {
          throw Error('everyN must be a positive safe integer');
        }
        break;
      case 'magnitude':
        if (
          typeof policy.n !== 'number' ||
          !Number.isFinite(policy.n) ||
          policy.n <= 0 ||
          !nonempty(policy.path)
        ) {
          throw Error('Invalid event magnitude policy');
        }
        break;
      case 'rearm':
        validateEventTrigger(policy.rearm, false);
        break;
      default:
        throw Error('Unknown event firing policy');
    }
  }
}
export function validateEventHandlerSpec(spec: unknown): asserts spec is EventHandlerSpec {
  if (
    !object(spec) ||
    !nonempty(spec.id) ||
    !nonempty(spec.event) ||
    !nonempty(spec.owner) ||
    (spec.order !== undefined && (typeof spec.order !== 'number' || !Number.isFinite(spec.order)))
  ) {
    throw Error('Invalid event handler registration');
  }
  validateCommands(spec.actions);
}

/** Validate a deserialized snapshot BEFORE any application state is created or
 * changed. Unlike rule JSON, existing export methods may include undefined
 * optional fields, so only that value is tolerated in addition to JSON types.
 *
 * An iterative traversal prevents attacker-controlled nesting from exhausting
 * the JavaScript call stack. Snapshots are cold-path artifacts, not game ticks.
 */
export function validateSnapshotInput(
  value: unknown,
  label = 'Snapshot',
  maxNodes = 200000,
  maxDepth = 128
): void {
  const seen = new Set<object>(),
    stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const current = stack.pop()!;
    if (++nodes > maxNodes) {
      throw Error(label + ' exceeds node limit');
    }
    if (current.depth > maxDepth) {
      throw Error(label + ' exceeds nesting limit');
    }
    const item = current.value;
    if (item === undefined || item === null || typeof item === 'boolean') {
      continue;
    }
    if (typeof item === 'string') {
      if (item.length > 1_000_000) {
        throw Error(label + ' contains oversized string');
      }
      continue;
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) {
        throw Error(label + ' contains nonfinite number');
      }
      continue;
    }
    if (!item || typeof item !== 'object') {
      throw Error(label + ' contains unsupported data');
    }
    if (seen.has(item)) {
      throw Error(label + ' contains a cycle or repeated object');
    }
    seen.add(item);
    if (Array.isArray(item)) {
      if (item.length > maxNodes) {
        throw Error(label + ' contains oversized array');
      }
      for (let i = 0; i < item.length; i++) {
        stack.push({ value: item[i], depth: current.depth + 1 });
      }
      continue;
    }
    const proto = Object.getPrototypeOf(item);
    if (proto !== Object.prototype && proto !== null) {
      throw Error(label + ' contains unsupported prototype');
    }
    const keys = Object.keys(item);
    if (keys.length > maxNodes) {
      throw Error(label + ' contains oversized object');
    }
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw Error(label + ' contains unsafe object key');
      }
      if (key.length > 1000) {
        throw Error(label + ' contains oversized key');
      }
      stack.push({ value: (item as Record<string, unknown>)[key], depth: current.depth + 1 });
    }
  }
}
