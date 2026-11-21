/**
 * Pure Encounter action schema checks and snapshot fingerprints.
 *
 * Keeping rule validation separate from the mutable scheduler makes both
 * easier to understand and unit-test. This module does not schedule actions.
 */
import type { EncounterAction } from './encounter.js';
import type { Effect } from './types.js';
import { validateEffects, validateExpr } from './validate.js';

const name = (x: unknown, label: string): string => {
  if (typeof x !== 'string' || !x) {
    throw Error(`Invalid ${label}`);
  }
  return x;
};

// Compact non-cryptographic rule fingerprint: stored sessions refer to shared definitions.
export function ruleFingerprint(rule: EncounterAction): string {
  const s = JSON.stringify(rule);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    hash ^= BigInt(s.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `fnv64:${hash.toString(16).padStart(16, '0')}`;
}

export function assertAtomicEffects(effects: readonly Effect[]): void {
  for (const effect of effects) {
    if (['decision', 'submit', 'submitTargets', 'cancel'].includes(effect.kind)) {
      throw Error('Atomic action cannot contain scheduler control effect: ' + effect.kind);
    }
  }
}
export function validateAction(def: EncounterAction) {
  name(def?.id, 'action ID');
  if (!Array.isArray(def.targets) || !Array.isArray(def.stages)) {
    throw Error('Action needs target slots and stages');
  }
  if (!def.targets.length || def.targets.length > 32 || def.stages.length > 256) {
    throw Error('Invalid number of target slots or stages');
  }
  const slotIds = new Set<string>();
  for (const slot of def.targets) {
    name(slot?.id, 'target slot ID');
    if (slotIds.has(slot.id)) {
      throw Error(`Duplicate target slot: ${slot.id}`);
    }
    slotIds.add(slot.id);
    if (
      !Number.isSafeInteger(slot.min) ||
      !Number.isSafeInteger(slot.max) ||
      slot.min < 0 ||
      slot.max < slot.min ||
      slot.max > 10000
    ) {
      throw Error(`Invalid target count in slot ${slot.id}`);
    }
    if (slot.group !== undefined) {
      name(slot.group, 'character group');
    }
    if (slot.excludeSource !== undefined && typeof slot.excludeSource !== 'boolean') {
      throw Error('Invalid source exclusion');
    }
  }
  if (
    def.targetValidation !== undefined &&
    !['on-submit', 'per-step'].includes(def.targetValidation)
  ) {
    throw Error('Invalid target validation policy');
  }
  if (def.transaction !== undefined && !['sequential', 'atomic'].includes(def.transaction)) {
    throw Error('Invalid action transaction policy');
  }
  if (def.transaction === 'atomic') {
    for (const stage of def.stages) {
      assertAtomicEffects(stage.effects ?? []);
    }
  }
  if (def.allowSharedTargets !== undefined && typeof def.allowSharedTargets !== 'boolean') {
    throw Error('Invalid target sharing policy');
  }
  for (const stage of def.stages) {
    if (!slotIds.has(stage.slot)) {
      throw Error(`Unknown stage target slot ${stage.slot}`);
    }
    if (
      Boolean(stage.group) === Boolean(stage.property) &&
      (stage.group !== undefined || stage.property !== undefined)
    ) {
      throw Error('Stage needs at most one response group or property');
    }
    if (stage.group !== undefined) {
      name(stage.group, 'response group');
    }
    if (stage.property !== undefined) {
      name(stage.property, 'response property');
    }
    if (stage.targetKey !== undefined) {
      name(stage.targetKey, 'response target key');
    }
    validateEffects(stage.effects ?? []);
  }
  if (def.queueWhen !== undefined) {
    validateExpr(def.queueWhen);
  }
  if (def.payloadSchema) {
    for (const type of Object.values(def.payloadSchema)) {
      if (!['number', 'string', 'boolean', 'json'].includes(type)) {
        throw Error('Unknown payload schema type');
      }
    }
  }
}
