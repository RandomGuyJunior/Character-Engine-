/** Encounter rounds and initiative slots, independent of action Speed scheduling.
 * Initiative determines turn opportunities. Encounter's Speed heap still
 * resolves actions, decisions and reactions within a turn.
 */
import { Engine } from './engine.js';
import { Encounter } from './encounter.js';
import { validateSnapshotInput } from './validate.js';
import type { PartySpec } from './parties.js';
export type InitiativeRule = {
  /** Use externally rolled values or a numeric field on each character. */
  source: { kind: 'provided' } | { kind: 'field'; path: string };
  order: 'highest' | 'lowest';
  /** Optional deterministic secondary ordering; Ajourney can use Deftness. */
  ties?: { path: string; order: 'highest' | 'lowest' }[];
  /** Condition clock event, once per completed round; defaults to 'round'. */
  roundEvent?: string;
};
export type InitiativeSlot = {
  id: string;
  order: number;
  score: number;
  owner: { kind: 'party' | 'character'; id: string };
  /** The character whose initial score produced the position; NOT its owner in party mode. */
  rolledBy: string;
  assigned?: string;
  completed: boolean;
};
export type RoundSnapshot = {
  version: 1;
  encounterId: string;
  round: number;
  cursor: number;
  initiative: InitiativeRule;
  partyMemberships: Record<string, string[]>;
  actors: string[];
  slots: InitiativeSlot[];
};
const nonempty = (value: string, what: string) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw Error('Invalid ' + what);
  }
};
const number = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw Error('Invalid ' + what);
  }
  return value;
};
const copy = <T>(v: T): T => structuredClone(v);
function validateRule(rule: InitiativeRule): void {
  if (
    !['highest', 'lowest'].includes(rule?.order) ||
    !['provided', 'field'].includes(rule?.source?.kind)
  ) {
    throw Error('Invalid initiative rule');
  }
  if (rule.source.kind === 'field') {
    nonempty(rule.source.path, 'initiative field path');
    if (!rule.source.path.includes('.')) {
      throw Error('Initiative field must be property.field');
    }
  }
  if (rule.roundEvent !== undefined) {
    nonempty(rule.roundEvent, 'round event');
  }
  if (!Array.isArray(rule.ties ?? []) || (rule.ties?.length ?? 0) > 16) {
    throw Error('Invalid initiative tie-breakers');
  }
  for (const tie of rule.ties ?? []) {
    nonempty(tie.path, 'initiative tiebreak field');
    if (!tie.path.includes('.') || !['highest', 'lowest'].includes(tie.order)) {
      throw Error('Invalid initiative tiebreaker');
    }
  }
}
export class EncounterRounds {
  private parties = new Map<string, PartySpec>();
  private ownerByActor = new Map<string, string>();
  private readonly standalone = new Set<string>();
  private slots: InitiativeSlot[] = [];
  private current = 0;
  private roundNumber = 0;
  private rule?: InitiativeRule;
  constructor(readonly encounter: Encounter) {}
  get round() {
    return this.roundNumber;
  }
  get started() {
    return this.roundNumber > 0;
  }
  partyIds() {
    return [...this.parties.keys()];
  }
  party(id: string): PartySpec | undefined {
    const party = this.parties.get(id);
    return party ? copy(party) : undefined;
  }
  /** Attach a party and all its characters; one Engine per character, not per view.
   * All inputs are checked before touching the Encounter; rollback on attachment failure.
   */
  attachParty(party: PartySpec, resolve: (id: string) => Engine): void {
    if (this.started) {
      throw Error('Cannot change participants during initiative');
    }
    nonempty(party?.id, 'party ID');
    if (this.parties.has(party.id)) {
      throw Error('Duplicate encounter party ' + party.id);
    }
    if (!['party', 'individual'].includes(party.initiative)) {
      throw Error('Invalid initiative ownership mode');
    }
    if (
      !Array.isArray(party.members) ||
      !party.members.length ||
      party.members.length > 512 ||
      new Set(party.members).size !== party.members.length
    ) {
      throw Error('Invalid party members');
    }
    const members = party.members.map(actor => {
      nonempty(actor, 'party member ID');
      if (this.ownerByActor.has(actor) || this.standalone.has(actor)) {
        throw Error('Actor already belongs to an encounter party: ' + actor);
      }
      const engine = resolve(actor);
      if (!(engine instanceof Engine)) {
        throw Error('Party actor has no Engine ' + actor);
      }
      if (this.encounter.hasCharacter(actor) && this.encounter.actor(actor) !== engine) {
        throw Error('Actor ID already attached with a different Engine');
      }
      return { actor, engine };
    });
    const groupId = 'party:' + party.id;
    if (this.encounter.members(groupId).length) {
      throw Error('Encounter party group already exists ' + groupId);
    }
    const added: string[] = [];
    try {
      for (const { actor, engine } of members) {
        if (!this.encounter.hasCharacter(actor)) {
          this.encounter.addCharacter(actor, engine);
          added.push(actor);
        }
      }
      for (const { actor } of members) {
        this.encounter.join(groupId, actor);
      }
    } catch (error) {
      for (const { actor } of members) {
        this.encounter.leave(groupId, actor);
      }
      for (const id of added.reverse()) {
        this.encounter.removeCharacter(id);
      }
      throw error;
    }
    this.parties.set(party.id, copy(party));
    for (const { actor } of members) {
      this.ownerByActor.set(actor, party.id);
    }
  }
  attachCharacter(id: string, engine: Engine): void {
    if (this.started) {
      throw Error('Cannot change participants during initiative');
    }
    nonempty(id, 'character ID');
    if (this.standalone.has(id) || this.ownerByActor.has(id)) {
      throw Error('Duplicate participant ' + id);
    }
    if (this.encounter.hasCharacter(id)) {
      if (this.encounter.actor(id) !== engine) {
        throw Error('Actor ID has a different Engine');
      }
    } else {
      this.encounter.addCharacter(id, engine);
    }
    this.standalone.add(id);
  }
  /** Build persistent initiative positions once. Each party-owned slot has an
   * underlying roll but its actor assignment is chosen again each round.
   */
  start(rule: InitiativeRule, providedScores?: Record<string, number>): InitiativeSlot[] {
    if (this.started) {
      throw Error('Encounter rounds already started');
    }
    validateRule(rule);
    const actors = [...this.ownerByActor.keys(), ...this.standalone];
    if (!actors.length) {
      throw Error('Encounter has no round participants');
    }
    const participants = actors.map((id, index) => {
      const engine = this.encounter.actor(id);
      const score = number(
        rule.source.kind === 'field' ? engine.read(rule.source.path) : providedScores?.[id],
        'initiative score for ' + id
      );
      const ties = (rule.ties ?? []).map(t =>
        number(engine.read(t.path), 'initiative tiebreak for ' + id)
      );
      return { id, index, score, ties };
    });
    participants.sort((a, b) => {
      const score = rule.order === 'highest' ? b.score - a.score : a.score - b.score;
      if (score) {
        return score;
      }
      for (let i = 0; i < (rule.ties?.length ?? 0); i++) {
        const delta =
          rule.ties![i].order === 'highest' ? b.ties[i] - a.ties[i] : a.ties[i] - b.ties[i];
        if (delta) {
          return delta;
        }
      }
      return a.index - b.index;
    });
    const slots = participants.map((p, i): InitiativeSlot => {
      const partyId = this.ownerByActor.get(p.id);
      const party = partyId ? this.parties.get(partyId)! : undefined;
      return {
        id: 'slot_' + (i + 1),
        order: i + 1,
        score: p.score,
        owner:
          party?.initiative === 'party'
            ? { kind: 'party', id: partyId! }
            : { kind: 'character', id: p.id },
        rolledBy: p.id,
        completed: false,
        assigned: party?.initiative === 'party' ? undefined : p.id
      };
    });
    this.rule = copy(rule);
    this.slots = slots;
    this.roundNumber = 1;
    this.current = 0;
    return this.turns();
  }
  turns(): InitiativeSlot[] {
    return this.slots.map(copy);
  }
  currentTurn(): InitiativeSlot | undefined {
    const slot = this.slots[this.current];
    return slot ? copy(slot) : undefined;
  }
  /** Choose an unspent party member for the current party-owned opportunity.
   * Assignment never changes initiative ordering or another party's membership.
   */
  assign(actor: string): InitiativeSlot {
    if (!this.started) {
      throw Error('Initiative has not started');
    }
    const slot = this.slots[this.current];
    if (!slot) {
      throw Error('All turns in this round are completed');
    }
    if (slot.completed) {
      throw Error('Turn has already been completed');
    }
    if (slot.owner.kind === 'character') {
      if (slot.assigned !== actor) {
        throw Error('Character owns this initiative slot');
      }
      return copy(slot);
    }
    const owner = this.ownerByActor.get(actor);
    if (owner !== slot.owner.id) {
      throw Error('Character is not in the slot-owning party');
    }
    if (this.slots.some((s, i) => i !== this.current && s.assigned === actor)) {
      throw Error('Character has already been assigned this round');
    }
    slot.assigned = actor;
    return copy(slot);
  }
  /** A completed action is not automatically a completed turn; the GM explicitly
   * closes the turn after all actions and reactions resolve.
   */
  completeTurn(): InitiativeSlot {
    if (!this.started) {
      throw Error('Initiative has not started');
    }
    const slot = this.slots[this.current];
    if (!slot) {
      throw Error('All turns in this round are completed');
    }
    if (!slot.assigned) {
      throw Error('Assign a character before completing the turn');
    }
    if (this.hasUnfinishedOperations()) {
      throw Error('Resolve pending Encounter operations before completing a turn');
    }
    slot.completed = true;
    this.current++;
    return copy(slot);
  }
  private hasUnfinishedOperations(): boolean {
    return this.encounter.hasUnfinishedOperations();
  }
  /** The single round boundary is the only default condition ticking point.
   * Coordinated transactions roll back all participant condition clocks on failure.
   */
  nextRound(): number {
    if (!this.started) {
      throw Error('Initiative has not started');
    }
    if (this.current !== this.slots.length) {
      throw Error('Finish all initiative turns first');
    }
    if (this.hasUnfinishedOperations()) {
      throw Error('Cannot advance with unfinished Encounter operations');
    }
    const event = this.rule?.roundEvent ?? 'round';
    const actors = new Set(this.slots.map(s => s.rolledBy));
    Engine.coordinate(
      [...actors].map(id => this.encounter.actor(id)),
      () => {
        for (const id of actors) {
          this.encounter.actor(id).advanceConditions(event);
        }
      }
    );
    for (const slot of this.slots) {
      slot.completed = false;
      if (slot.owner.kind === 'party') {
        slot.assigned = undefined;
      }
    }
    this.current = 0;
    this.roundNumber++;
    return this.roundNumber;
  }
  snapshot(): RoundSnapshot {
    if (!this.started || !this.rule) {
      throw Error('Initiative has not started');
    }
    return {
      version: 1,
      encounterId: this.encounter.id,
      round: this.roundNumber,
      cursor: this.current,
      initiative: copy(this.rule),
      partyMemberships: Object.fromEntries(
        [...this.parties].map(([id, p]) => [id, [...p.members]])
      ),
      actors: [...this.ownerByActor.keys(), ...this.standalone],
      slots: this.turns()
    };
  }
  /** Restore against the same attached roster and party definitions.
   * Validate first; keep saved role ownership immutable.
   */
  restore(snapshot: RoundSnapshot): void {
    if (this.started) {
      throw Error('Cannot restore over active rounds');
    }
    validateSnapshotInput(snapshot, 'Encounter rounds snapshot');
    if (
      !snapshot ||
      snapshot.version !== 1 ||
      snapshot.encounterId !== this.encounter.id ||
      !Number.isSafeInteger(snapshot.round) ||
      snapshot.round < 1 ||
      !Number.isSafeInteger(snapshot.cursor) ||
      snapshot.cursor < 0 ||
      !Array.isArray(snapshot.slots) ||
      snapshot.slots.length > 10000 ||
      snapshot.cursor > snapshot.slots.length
    ) {
      throw Error('Invalid round snapshot');
    }
    validateRule(snapshot.initiative);
    const expectedMembers = Object.fromEntries(
      [...this.parties].map(([id, p]) => [id, [...p.members]])
    );
    if (
      JSON.stringify(snapshot.partyMemberships) !== JSON.stringify(expectedMembers) ||
      JSON.stringify(snapshot.actors) !==
        JSON.stringify([...this.ownerByActor.keys(), ...this.standalone])
    ) {
      throw Error('Round snapshot participants differ');
    }
    const check = new Set<string>(),
      assigned = new Set<string>();
    if (snapshot.slots.length !== snapshot.actors.length) {
      throw Error('Round snapshot slot count changed');
    }
    for (let i = 0; i < snapshot.slots.length; i++) {
      const slot = snapshot.slots[i],
        partyId = this.ownerByActor.get(slot.rolledBy);
      const party = partyId ? this.parties.get(partyId) : undefined;
      const expectedOwner =
        party?.initiative === 'party'
          ? { kind: 'party', id: partyId! }
          : { kind: 'character', id: slot.rolledBy };
      if (
        slot.id !== 'slot_' + (i + 1) ||
        slot.order !== i + 1 ||
        !Number.isFinite(slot.score) ||
        check.has(slot.rolledBy) ||
        !snapshot.actors.includes(slot.rolledBy) ||
        JSON.stringify(slot.owner) !== JSON.stringify(expectedOwner) ||
        typeof slot.completed !== 'boolean' ||
        slot.completed !== i < snapshot.cursor
      ) {
        throw Error('Invalid round slot state');
      }
      check.add(slot.rolledBy);
      if (slot.owner.kind === 'character' && slot.assigned !== slot.rolledBy) {
        throw Error('Fixed character slot assignment changed');
      }
      if (slot.assigned) {
        if (assigned.has(slot.assigned)) {
          throw Error('Duplicate round assignment');
        }
        assigned.add(slot.assigned);
        if (slot.owner.kind === 'party' && this.ownerByActor.get(slot.assigned) !== slot.owner.id) {
          throw Error('Invalid party slot assignment');
        }
      }
      if (slot.completed && !slot.assigned) {
        throw Error('Completed slot has no actor');
      }
    }
    if (
      snapshot.cursor < snapshot.slots.length &&
      snapshot.slots.slice(snapshot.cursor + 1).some(s => s.owner.kind === 'party' && s.assigned)
    ) {
      throw Error('Future party slots cannot be pre-assigned');
    }
    this.rule = copy(snapshot.initiative);
    this.slots = copy(snapshot.slots);
    this.roundNumber = snapshot.round;
    this.current = snapshot.cursor;
  }
}
