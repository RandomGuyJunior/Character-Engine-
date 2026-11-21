/** Game-agnostic party memberships and GM-facing overview definitions.
 * A party is a grouping of stable character IDs, not another Engine or property graph.
 */
import type { Engine } from './engine.js';
import { validateSnapshotInput } from './validate.js';
export type PartyOverviewField = {
  id: string;
  label: string;
  path: string;
  /** Optional second field for a bar; absent means a textual scalar. */
  maximumPath?: string;
};
export type PartySpec = {
  id: string;
  name: string;
  /** Shared party-owned initiative slots or ordinary fixed-character turns. */
  initiative: 'party' | 'individual';
  members: string[];
  overview: PartyOverviewField[];
};
export type PartyMemberView = {
  id: string;
  values: Record<string, { value: unknown; maximum?: unknown }>;
};
const name = (value: string, what: string) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw Error('Invalid ' + what);
  }
};
const copy = <T>(value: T): T => structuredClone(value);
function validateOverview(fields: readonly PartyOverviewField[]): void {
  if (!Array.isArray(fields) || fields.length > 128) {
    throw Error('Invalid overview fields');
  }
  const ids = new Set<string>();
  for (const field of fields) {
    name(field?.id, 'overview field ID');
    name(field.label, 'overview label');
    if (['__proto__', 'prototype', 'constructor'].includes(field.id)) {
      throw Error('Unsafe overview field identifier');
    }
    name(field.path, 'overview property path');
    if (!field.path.includes('.')) {
      throw Error('Overview path requires property.field');
    }
    if (field.maximumPath !== undefined) {
      name(field.maximumPath, 'overview maximum path');
      if (!field.maximumPath.includes('.')) {
        throw Error('Overview maximum path requires property.field');
      }
    }
    if (ids.has(field.id)) {
      throw Error('Duplicate overview field ' + field.id);
    }
    ids.add(field.id);
  }
}
export class PartyRegistry {
  private readonly entries = new Map<string, PartySpec>();
  private readonly characterMemberships = new Map<string, Set<string>>();
  create(input: PartySpec): void {
    name(input?.id, 'party ID');
    name(input.name, 'party name');
    if (this.entries.has(input.id)) {
      throw Error('Duplicate party ' + input.id);
    }
    if (!['party', 'individual'].includes(input.initiative)) {
      throw Error('Invalid party initiative mode');
    }
    if (
      !Array.isArray(input.members) ||
      input.members.length > 512 ||
      new Set(input.members).size !== input.members.length
    ) {
      throw Error('Invalid or duplicate party members');
    }
    input.members.forEach(id => name(id, 'character ID'));
    validateOverview(input.overview);
    const stored = copy(input);
    this.entries.set(stored.id, stored);
    for (const id of stored.members) {
      this.index(id, stored.id, true);
    }
  }
  private index(actor: string, party: string, add: boolean): void {
    let set = this.characterMemberships.get(actor);
    if (!set && add) {
      this.characterMemberships.set(actor, (set = new Set()));
    }
    if (add) {
      set!.add(party);
    } else if (set) {
      set.delete(party);
      if (!set.size) {
        this.characterMemberships.delete(actor);
      }
    }
  }
  get(id: string): PartySpec | undefined {
    const party = this.entries.get(id);
    return party ? copy(party) : undefined;
  }
  require(id: string): PartySpec {
    const party = this.get(id);
    if (!party) {
      throw Error('Unknown party ' + id);
    }
    return party;
  }
  list(): PartySpec[] {
    return [...this.entries.values()].map(copy);
  }
  partiesFor(actor: string): string[] {
    return [...(this.characterMemberships.get(actor) ?? [])];
  }
  addMember(partyId: string, actor: string): void {
    name(actor, 'character ID');
    const party = this.entries.get(partyId);
    if (!party) {
      throw Error('Unknown party ' + partyId);
    }
    if (party.members.includes(actor)) {
      return;
    }
    if (party.members.length >= 512) {
      throw Error('Party member limit reached');
    }
    party.members.push(actor);
    this.index(actor, partyId, true);
  }
  removeMember(partyId: string, actor: string): void {
    const party = this.entries.get(partyId);
    if (!party) {
      throw Error('Unknown party ' + partyId);
    }
    const pos = party.members.indexOf(actor);
    if (pos < 0) {
      return;
    }
    party.members.splice(pos, 1);
    this.index(actor, partyId, false);
  }
  setOverview(partyId: string, fields: PartyOverviewField[]): void {
    validateOverview(fields);
    const party = this.entries.get(partyId);
    if (!party) {
      throw Error('Unknown party ' + partyId);
    }
    party.overview = copy(fields);
  }
  setInitiative(partyId: string, mode: 'party' | 'individual'): void {
    if (!['party', 'individual'].includes(mode)) {
      throw Error('Invalid party initiative mode');
    }
    const party = this.entries.get(partyId);
    if (!party) {
      throw Error('Unknown party ' + partyId);
    }
    party.initiative = mode;
  }
  rename(partyId: string, label: string): void {
    name(label, 'party name');
    const party = this.entries.get(partyId);
    if (!party) {
      throw Error('Unknown party ' + partyId);
    }
    party.name = label;
  }
  remove(partyId: string): void {
    const party = this.entries.get(partyId);
    if (!party) {
      return;
    }
    for (const id of party.members) {
      this.index(id, partyId, false);
    }
    this.entries.delete(partyId);
  }
  /** Reads are targeted to requested fields on the supplied character Engine.
   * A party never duplicates or recalculates a character's properties.
   */
  overview(partyId: string, resolve: (characterId: string) => Engine): PartyMemberView[] {
    const party = this.require(partyId);
    return party.members.map(id => {
      const engine = resolve(id),
        values: PartyMemberView['values'] = {};
      for (const field of party.overview) {
        values[field.id] = { value: engine.read(field.path) };
        if (field.maximumPath) {
          values[field.id].maximum = engine.read(field.maximumPath);
        }
      }
      return { id, values };
    });
  }
  export(): { version: 1; parties: PartySpec[] } {
    return { version: 1, parties: this.list() };
  }
  static restore(snapshot: { version: 1; parties: PartySpec[] }): PartyRegistry {
    validateSnapshotInput(snapshot, 'Party snapshot');
    if (
      !snapshot ||
      snapshot.version !== 1 ||
      !Array.isArray(snapshot.parties) ||
      snapshot.parties.length > 10000
    ) {
      throw Error('Invalid party snapshot');
    }
    const registry = new PartyRegistry();
    for (const party of snapshot.parties) {
      registry.create(party);
    }
    return registry;
  }
}
