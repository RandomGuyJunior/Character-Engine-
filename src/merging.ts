/** Incremental source-preserving binary stacking for properties and conditions. */
export type MergeGroupDefinition = {
  id: string;
  output: string;
  strategy: 'binary';
  maxPotency?: number;
};
export type MergeContribution = {
  id: string;
  source: string;
  group: string;
  potency: number;
  active: boolean;
};
import type { Expr, Effect, Modifier } from './types.js';
/** Optional temporary registrations; owners are existing character properties.
 * No synthetic property is allocated for a condition instance. */
export type ConditionEffect =
  | {
      kind: 'modifier';
      owner?: string;
      target: string;
      mode: Modifier['mode'];
      amount: Expr;
      order?: number;
    }
  | { kind: 'suppress'; property: string }
  | {
      kind: 'handler';
      owner?: string;
      target: string;
      group: string;
      order: number;
      when?: Expr;
      effects: Effect[];
    };
export type ConditionReapplication = 'reject' | 'refresh' | 'extend' | 'replace';
export type ConditionDefinition = {
  id: string;
  contributions: readonly { group: string; potency: number }[];
  effects?: readonly ConditionEffect[];
  duration?: { event: string; ticks: number };
  /** Same instance ID, same definition: reject by default; apply a new instance ID to stack independently. */
  reapply?: ConditionReapplication;
};
export type ConditionInstance = {
  id: string;
  definition: string;
  source: string;
  remaining?: number;
  active: boolean;
};
export type MergeSnapshot = {
  version: 1;
  groups: MergeGroupDefinition[];
  contributions: MergeContribution[];
  definitions: ConditionDefinition[];
  conditions: ConditionInstance[];
};
type Aggregate = {
  definition: MergeGroupDefinition;
  total: number | bigint;
  effective: number;
  members: Set<string>;
};
function positive(n: number, label: string) {
  if (!Number.isSafeInteger(n) || n < 1) {
    throw Error(label + ' must be a positive safe integer');
  }
  return n;
}
function named(s: string, label: string) {
  if (typeof s !== 'string' || !s) {
    throw Error(label + ' must be nonempty');
  }
  return s;
}
function weight(p: number): number | bigint {
  positive(p, 'Potency');
  return p <= 52 ? 2 ** (p - 1) : 1n << BigInt(p - 1);
}
function sum(a: number | bigint, b: number | bigint, sign: 1 | -1): number | bigint {
  if (typeof a === 'number' && typeof b === 'number' && Number.isSafeInteger(a + sign * b)) {
    return a + sign * b;
  }
  return BigInt(a) + BigInt(b) * BigInt(sign);
}
function rank(n: number | bigint) {
  if (n === 0 || n === 0n) {
    return 0;
  }
  if (typeof n === 'bigint') {
    return n.toString(2).length;
  }
  let p = Math.floor(Math.log2(n)) + 1;
  if (2 ** (p - 1) > n) {
    p--;
  }
  return p;
}
/** Runtime indexes are separate from character Property objects. */
export class MergeRuntime {
  private readonly groups = new Map<string, Aggregate>();
  private readonly contributions = new Map<string, MergeContribution>();
  private readonly bySource = new Map<string, Set<string>>();
  private readonly definitions = new Map<string, ConditionDefinition>();
  private readonly conditions = new Map<string, ConditionInstance>();
  private readonly expiry = new Map<string, Set<string>>();
  constructor(
    private readonly publish: (group: MergeGroupDefinition, value: number) => void,
    private readonly journal: (undo: () => void) => void = () => {}
  ) {}
  registerGroup(input: MergeGroupDefinition): void {
    named(input.id, 'Merge group');
    named(input.output, 'Output field');
    if (input.strategy !== 'binary') {
      throw Error('Unsupported merge strategy');
    }
    if (input.maxPotency !== undefined) {
      positive(input.maxPotency, 'Maximum Potency');
    }
    if (this.groups.has(input.id)) {
      throw Error('Duplicate merge group ' + input.id);
    }
    const definition = { ...input };
    this.groups.set(input.id, { definition, total: 0, effective: 0, members: new Set() });
    this.journal(() => this.groups.delete(input.id));
  }
  value(id: string): number {
    const g = this.groups.get(id);
    if (!g) {
      throw Error('Unknown merge group ' + id);
    }
    return g.effective;
  }
  count(id: string): number {
    const g = this.groups.get(id);
    if (!g) {
      throw Error('Unknown merge group ' + id);
    }
    return g.members.size;
  }
  private change(g: Aggregate, amount: number | bigint, sign: 1 | -1) {
    const before = g.total,
      prior = g.effective;
    const next = sum(before, amount, sign);
    if (typeof next === 'bigint' ? next < 0n : next < 0) {
      throw Error('Contribution underflow');
    }
    g.total = next;
    g.effective = Math.min(rank(next), g.definition.maxPotency ?? Infinity);
    try {
      if (prior !== g.effective) {
        this.publish(g.definition, g.effective);
      }
    } catch (e) {
      g.total = before;
      g.effective = prior;
      throw e;
    }
  }
  private put(c: MergeContribution) {
    const g = this.groups.get(c.group);
    if (!g) {
      throw Error('Unknown merge group ' + c.group);
    }
    if (c.active) {
      this.change(g, weight(c.potency), 1);
    }
    this.contributions.set(c.id, c);
    g.members.add(c.id);
    let ids = this.bySource.get(c.source);
    if (!ids) {
      this.bySource.set(c.source, (ids = new Set()));
    }
    ids.add(c.id);
  }
  add(input: Omit<MergeContribution, 'active'> & { active?: boolean }): void {
    named(input.id, 'Contribution');
    named(input.source, 'Contribution source');
    if (this.contributions.has(input.id)) {
      throw Error('Duplicate contribution ' + input.id);
    }
    const c: MergeContribution = { ...input, active: input.active ?? true };
    weight(c.potency);
    this.put(c);
    this.journal(() => this.erase(c.id));
  }
  private erase(id: string) {
    const c = this.contributions.get(id);
    if (!c) {
      return;
    }
    const g = this.groups.get(c.group)!;
    if (c.active) {
      this.change(g, weight(c.potency), -1);
    }
    this.contributions.delete(id);
    g.members.delete(id);
    const ids = this.bySource.get(c.source);
    ids?.delete(id);
    if (!ids?.size) {
      this.bySource.delete(c.source);
    }
  }
  remove(id: string) {
    const c = this.contributions.get(id);
    if (!c) {
      return;
    }
    this.erase(id);
    this.journal(() => this.put(c));
  }
  removeSource(source: string) {
    for (const id of [...(this.bySource.get(source) ?? [])]) {
      this.remove(id);
    }
  }
  setSourceActive(source: string, active: boolean) {
    for (const id of [...(this.bySource.get(source) ?? [])]) {
      const c = this.contributions.get(id)!;
      if (c.active === active) {
        continue;
      }
      const g = this.groups.get(c.group)!;
      this.change(g, weight(c.potency), active ? 1 : -1);
      const old = c.active;
      c.active = active;
      this.journal(() => {
        this.change(g, weight(c.potency), old ? 1 : -1);
        c.active = old;
      });
    }
  }
  registerCondition(input: ConditionDefinition) {
    named(input.id, 'Condition definition');
    if (this.definitions.has(input.id)) {
      throw Error('Duplicate condition ' + input.id);
    }
    if (!Array.isArray(input.contributions)) {
      throw Error('Condition contributions must be an array');
    }
    for (const c of input.contributions) {
      if (!this.groups.has(c.group)) {
        throw Error('Unknown merge group ' + c.group);
      }
      weight(c.potency);
    }
    if (input.duration) {
      named(input.duration.event, 'Expiration event');
      positive(input.duration.ticks, 'Duration');
    }
    const policy = input.reapply ?? 'reject';
    if (!['reject', 'refresh', 'extend', 'replace'].includes(policy)) {
      throw Error('Unsupported condition reapplication policy');
    }
    if ((policy === 'refresh' || policy === 'extend') && !input.duration) {
      throw Error('Timed condition reapplication requires a duration');
    }
    const copy = structuredClone(input);
    this.definitions.set(copy.id, copy);
    this.journal(() => this.definitions.delete(copy.id));
  }
  applyCondition(input: {
    id: string;
    definition: string;
    source: string;
    remaining?: number;
  }): ConditionInstance {
    named(input.id, 'Condition instance');
    named(input.source, 'Condition source');
    if (this.conditions.has(input.id)) {
      throw Error('Duplicate condition instance ' + input.id);
    }
    const def = this.definitions.get(input.definition);
    if (!def) {
      throw Error('Unknown condition definition ' + input.definition);
    }
    if (input.remaining !== undefined && !def.duration) {
      throw Error('Remaining duration requires a timed condition');
    }
    const remaining = input.remaining ?? def.duration?.ticks;
    if (remaining !== undefined) {
      positive(remaining, 'Remaining duration');
    }
    const c: ConditionInstance = {
      id: input.id,
      definition: def.id,
      source: input.source,
      remaining,
      active: true
    };
    this.conditions.set(c.id, c);
    this.journal(() => this.conditions.delete(c.id));
    if (def.duration) {
      let ids = this.expiry.get(def.duration.event);
      if (!ids) {
        this.expiry.set(def.duration.event, (ids = new Set()));
      }
      ids.add(c.id);
      this.journal(() => this.expiry.get(def.duration!.event)?.delete(c.id));
    }
    def.contributions.forEach((entry, i) =>
      this.add({
        id: 'condition:' + c.id + ':' + i,
        source: 'condition:' + c.id,
        group: entry.group,
        potency: entry.potency
      })
    );
    return { ...c };
  }
  /** Reschedule an existing instance without unregistering any effects or source contributions.
   * Journal changes so a failed Engine transaction restores the old lifetime exactly.
   */
  renewCondition(
    input: { id: string; definition: string; source: string; remaining?: number },
    policy: 'refresh' | 'extend'
  ): ConditionInstance {
    const c = this.conditions.get(input.id);
    if (!c) {
      throw Error('Unknown condition instance ' + input.id);
    }
    if (c.definition !== input.definition) {
      throw Error('Cannot reapply a different condition definition to ' + c.id);
    }
    if (c.source !== input.source) {
      throw Error('Reapplication source mismatch for ' + c.id);
    }
    const def = this.definitions.get(c.definition)!;
    if (!def.duration) {
      throw Error('Reapplication requires a timed condition');
    }
    const amount = input.remaining ?? def.duration.ticks;
    positive(amount, 'Reapplication duration');
    if (c.remaining === undefined) {
      throw Error('Condition duration missing for ' + c.id);
    }
    const next = policy === 'refresh' ? amount : c.remaining + amount;
    positive(next, 'Resulting duration');
    if (next === c.remaining) {
      return { ...c };
    }
    const previous = c.remaining;
    this.journal(() => {
      c.remaining = previous;
    });
    c.remaining = next;
    return { ...c };
  }
  removeCondition(id: string) {
    const c = this.conditions.get(id);
    if (!c) {
      return;
    }
    const def = this.definitions.get(c.definition)!;
    this.removeSource('condition:' + id);
    if (def.duration) {
      this.expiry.get(def.duration.event)?.delete(id);
      this.journal(() => this.expiry.get(def.duration!.event)?.add(id));
    }
    this.conditions.delete(id);
    this.journal(() => this.conditions.set(id, c));
  }
  setConditionActive(id: string, active: boolean) {
    const c = this.conditions.get(id);
    if (!c) {
      throw Error('Unknown condition ' + id);
    }
    if (c.active === active) {
      return;
    }
    const previous = c.active;
    this.setSourceActive('condition:' + id, active);
    c.active = active;
    this.journal(() => {
      c.active = previous;
    });
  }
  /** Only visit conditions indexed under this clock/event. */
  tick(event: string, onExpire?: (id: string) => void): string[] {
    const expired: string[] = [];
    for (const id of [...(this.expiry.get(event) ?? [])]) {
      const c = this.conditions.get(id);
      if (!c || c.remaining === undefined) {
        continue;
      }
      const previous = c.remaining;
      this.journal(() => {
        c.remaining = previous;
      });
      c.remaining--;
      if (c.remaining === 0) {
        onExpire?.(id);
        expired.push(id);
        this.removeCondition(id);
      }
    }
    return expired;
  }
  /** Read a hot-path immutable policy without cloning the entire effect definition. */
  reapplicationPolicy(id: string): ConditionReapplication {
    const d = this.definitions.get(id);
    if (!d) {
      throw Error('Unknown condition definition ' + id);
    }
    return d.reapply ?? 'reject';
  }
  definition(id: string): ConditionDefinition | undefined {
    const d = this.definitions.get(id);
    return d ? structuredClone(d) : undefined;
  }
  getCondition(id: string): ConditionInstance | undefined {
    const c = this.conditions.get(id);
    return c ? { ...c } : undefined;
  }
  getContribution(id: string): MergeContribution | undefined {
    const c = this.contributions.get(id);
    return c ? { ...c } : undefined;
  }
  snapshot(): MergeSnapshot {
    return {
      version: 1,
      groups: [...this.groups.values()].map(g => ({ ...g.definition })),
      contributions: [...this.contributions.values()].map(c => ({ ...c })),
      definitions: [...this.definitions.values()].map(d => structuredClone(d)),
      conditions: [...this.conditions.values()].map(c => ({ ...c }))
    };
  }
  restore(snapshot: MergeSnapshot) {
    if (
      snapshot.version !== 1 ||
      this.groups.size ||
      this.contributions.size ||
      this.conditions.size
    ) {
      throw Error('Restore needs an empty merge runtime and supported snapshot');
    }
    for (const g of snapshot.groups) {
      this.registerGroup(g);
    }
    for (const d of snapshot.definitions) {
      this.registerCondition(d);
    }
    for (const c of snapshot.contributions) {
      this.add(c);
    }
    for (const c of snapshot.conditions) {
      if (!this.definitions.has(c.definition)) {
        throw Error('Unknown condition ' + c.definition);
      }
      this.conditions.set(c.id, { ...c });
      const def = this.definitions.get(c.definition)!;
      if (def.duration) {
        let ids = this.expiry.get(def.duration.event);
        if (!ids) {
          this.expiry.set(def.duration.event, (ids = new Set()));
        }
        ids.add(c.id);
      }
    }
  }
}
