/** Optional generic hierarchy aggregates and declarative admission constraints.
 * Uses Engine's existing parent/children links; never creates a competing inventory tree.
 * For game policy, 'container' means a node with one or more registered constraints.
 */
import { validateExpr } from './validate.js';
import type { Engine, HierarchyChange } from './engine.js';
import type { Change, Expr, Json, PropertySpec } from './types.js';

export type HierarchyAggregate = {
  id: string;
  /** Name of a numeric field on each property; missing fields contribute zero. */
  sourceField: string;
  /** Whether every node includes its descendants by default, or a per-node boolean field. */
  includeChildren?: boolean | { field: string; default?: boolean };
};
export type ContainerConstraint = {
  id: string;
  container: string;
  phase: 'insert' | 'remove' | 'state';
  /** Evaluated against prospective totals. Must evaluate to exactly true. */
  allowWhen: Expr;
  message?: string;
};
export type ContainerConfiguration = {
  version: 1;
  aggregates: HierarchyAggregate[];
  constraints: ContainerConstraint[];
};
export type ContainerDecision = {
  accepted: boolean;
  violations: ReadonlyArray<{
    constraint: string;
    container: string;
    phase: string;
    message: string;
  }>;
};
type Totals = Map<string, number>;
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const key = (id: string) => typeof id === 'string' && id.length > 0 && id.length <= 256;
const fieldValue = (spec: PropertySpec, field: string): unknown => spec.fields[field]?.value;

/** Stable O(1) cached aggregate reads and O(depth * aggregate-count) common moves.
 * Rare adds/removals and compound transactions rebuild from authoritative hierarchy.
 */
export class ContainerRuntime {
  private readonly aggregateDefs = new Map<string, HierarchyAggregate>();
  private readonly constraints = new Map<string, ContainerConstraint>();
  private readonly rulesByContainer = new Map<string, ContainerConstraint[]>();
  private readonly totals = new Map<string, Totals>();
  private readonly owned = new Map<string, Totals>();
  private readonly stopGuard: () => void;
  private readonly stopChanges: () => void;
  private lastRevision: number;
  private disposed = false;
  constructor(
    readonly engine: Engine,
    config: ContainerConfiguration
  ) {
    if (
      !config ||
      config.version !== 1 ||
      !Array.isArray(config.aggregates) ||
      !Array.isArray(config.constraints)
    ) {
      throw Error('Invalid container configuration');
    }
    if (config.aggregates.length > 1000 || config.constraints.length > 10000) {
      throw Error('Container configuration too large');
    }
    for (const def of config.aggregates) {
      if (!key(def.id) || !key(def.sourceField) || this.aggregateDefs.has(def.id)) {
        throw Error('Invalid aggregate definition ' + def.id);
      }
      if (
        typeof def.includeChildren === 'object' &&
        (!key(def.includeChildren.field) ||
          (def.includeChildren.default !== undefined &&
            typeof def.includeChildren.default !== 'boolean'))
      ) {
        throw Error('Invalid include-children field');
      }
      if (
        def.includeChildren !== undefined &&
        typeof def.includeChildren !== 'boolean' &&
        (typeof def.includeChildren !== 'object' || def.includeChildren === null)
      ) {
        throw Error('Invalid include-children policy');
      }
      this.aggregateDefs.set(def.id, structuredClone(def));
    }
    for (const rule of config.constraints) {
      if (
        !key(rule.id) ||
        !key(rule.container) ||
        this.constraints.has(rule.id) ||
        !['insert', 'remove', 'state'].includes(rule.phase)
      ) {
        throw Error('Invalid container constraint ' + rule.id);
      }
      engine.require(rule.container);
      validateExpr(rule.allowWhen);
      const copy = structuredClone(rule);
      this.constraints.set(rule.id, copy);
      const rules = this.rulesByContainer.get(copy.container) ?? [];
      rules.push(copy);
      this.rulesByContainer.set(copy.container, rules);
    }
    this.rebuild();
    this.stopGuard = engine.registerHierarchyGuard(change => {
      if (this.disposed) {
        throw Error('ContainerRuntime disposed');
      }
      const decision = this.checkChange(change);
      if (!decision.accepted) {
        const first = decision.violations[0];
        throw Error(
          'Container rejected ' + change.id + ': ' + first.constraint + ': ' + first.message
        );
      }
    });
    this.stopChanges = engine.subscribeChanges(changes => this.onChanges(changes));
    this.lastRevision = engine.revision;
  }
  private assertLive() {
    if (this.disposed) {
      throw Error('ContainerRuntime disposed');
    }
  }
  private include(id: string, def: HierarchyAggregate, proposed?: PropertySpec): boolean {
    const option = def.includeChildren;
    if (typeof option === 'boolean') {
      return option;
    }
    if (!option) {
      return true;
    }
    const field = proposed
      ? proposed.fields[option.field]
      : this.engine.fieldSpec(id, option.field);
    if (!field) {
      return option.default ?? true;
    }
    const result = field.formula ? this.engine.read(id + '.' + option.field) : field.value;
    if (result === null || result === undefined) {
      return option.default ?? true;
    }
    if (typeof result !== 'boolean') {
      throw Error('Include-children field must be boolean: ' + id + '.' + option.field);
    }
    return result;
  }
  private ownValue(id: string, def: HierarchyAggregate, proposed?: PropertySpec): number {
    const field = proposed
      ? proposed.fields[def.sourceField]
      : this.engine.fieldSpec(id, def.sourceField);
    if (!field) {
      return 0;
    }
    let value: unknown;
    if (field.formula) {
      if (proposed) {
        throw Error(
          'Cannot admit new calculated aggregate source; add at root and move after calculation'
        );
      }
      value = this.engine.read(id + '.' + def.sourceField);
    } else {
      value = field.value;
    }
    if (value === null || value === undefined) {
      return 0;
    }
    if (!finite(value)) {
      throw Error('Invalid numeric aggregate ' + id + '.' + def.sourceField);
    }
    return value;
  }
  /** Rebuild from one authoritative hierarchy. Used on initialization and rare compound changes. */
  rebuild(): void {
    this.assertLive();
    const order: string[] = [];
    for (const root of this.engine.rootPropertyIds()) {
      const stack = [root];
      while (stack.length) {
        const id = stack.pop()!;
        order.push(id);
        for (const child of this.engine.childrenOf(id)) {
          stack.push(child);
        }
      }
    }
    if (order.length !== this.engine.propertyCount) {
      throw Error('Invalid property hierarchy for aggregates');
    }
    this.owned.clear();
    this.totals.clear();
    for (let i = order.length - 1; i >= 0; i--) {
      const id = order[i],
        children = this.engine.childrenOf(id),
        own = new Map<string, number>(),
        total = new Map<string, number>();
      for (const def of this.aggregateDefs.values()) {
        const ownValue = this.ownValue(id, def);
        let value = ownValue;
        if (this.include(id, def)) {
          for (const child of children) {
            value += this.totals.get(child)?.get(def.id) ?? 0;
          }
        }
        if (!finite(value)) {
          throw Error('Aggregate overflow at ' + id + '.' + def.id);
        }
        own.set(def.id, ownValue);
        total.set(def.id, value);
      }
      this.owned.set(id, own);
      this.totals.set(id, total);
    }
    this.lastRevision = this.engine.revision;
  }
  private sync(): void {
    if (this.lastRevision !== this.engine.revision) {
      this.rebuild();
    }
  }
  total(id: string, aggregate: string): number {
    this.assertLive();
    this.sync();
    this.engine.parentOf(id);
    if (!this.aggregateDefs.has(aggregate)) {
      throw Error('Unknown aggregate ' + aggregate);
    }
    return this.totals.get(id)?.get(aggregate) ?? 0;
  }
  private contributionDelta(id: string, metric: string, delta: number): void {
    let current: string | undefined = id;
    while (current) {
      const cache = this.totals.get(current);
      if (!cache) {
        throw Error('Missing container aggregate cache ' + current);
      }
      const def = this.aggregateDefs.get(metric)!;
      if (!this.include(current, def)) {
        break;
      }
      const next = (cache.get(metric) ?? 0) + delta;
      if (!finite(next)) {
        throw Error('Aggregate overflow ' + current + '.' + metric);
      }
      cache.set(metric, next);
      current = this.engine.parentOf(current);
    }
  }
  private applySingleMove(id: string, oldParent?: string, newParent?: string) {
    const data = this.totals.get(id);
    if (!data) {
      this.rebuild();
      return;
    }
    for (const [metric, value] of data) {
      if (oldParent) {
        this.contributionDelta(oldParent, metric, -value);
      }
      if (newParent) {
        this.contributionDelta(newParent, metric, value);
      }
    }
  }
  /** Changes are published only after the Engine has committed. */
  private onChanges(changes: readonly Change[]): void {
    if (this.disposed) {
      return;
    }
    const structural = changes.filter(x => x.kind === 'structure' || x.kind === 'parent');
    const other = changes.filter(x => x.kind === 'value' || x.kind === 'activation');
    // Compound transactions and add/delete may change several relationships at once.
    if (
      structural.length > 1 ||
      structural.some(x => x.kind === 'structure') ||
      (structural.length && other.length)
    ) {
      this.rebuild();
      return;
    }
    if (structural.length === 1) {
      const change = structural[0];
      if (!change.property) {
        this.rebuild();
        return;
      }
      this.applySingleMove(
        change.property,
        typeof change.old === 'string' ? change.old : undefined,
        typeof change.value === 'string' ? change.value : undefined
      );
    }
    const dirty = new Set<string>();
    for (const change of other) {
      if (change.property) {
        for (const def of this.aggregateDefs.values()) {
          const include = def.includeChildren;
          if (
            change.kind === 'activation' ||
            change.field === def.sourceField ||
            (typeof include === 'object' && change.field === include.field)
          ) {
            dirty.add(change.property);
            break;
          }
        }
      }
    }
    if (dirty.size) {
      // Recompute child-first so a parent's cached total sees updated descendant totals.
      const depths = new Map<string, number>();
      const depth = (id: string) => {
        let n = 0;
        for (let p = this.engine.parentOf(id); p; p = this.engine.parentOf(p)) {
          n++;
        }
        return n;
      };
      for (const id of dirty) {
        depths.set(id, depth(id));
      }
      for (const id of [...dirty].sort((a, b) => depths.get(b)! - depths.get(a)!)) {
        const parent = this.engine.parentOf(id),
          children = this.engine.childrenOf(id),
          cache = this.totals.get(id),
          own = this.owned.get(id);
        if (!cache || !own) {
          this.rebuild();
          return;
        }
        for (const def of this.aggregateDefs.values()) {
          const ownValue = this.ownValue(id, def);
          let next = ownValue;
          if (this.include(id, def)) {
            for (const child of children) {
              next += this.totals.get(child)?.get(def.id) ?? 0;
            }
          }
          if (!finite(next)) {
            throw Error('Aggregate overflow ' + id + '.' + def.id);
          }
          const delta = next - (cache.get(def.id) ?? 0);
          own.set(def.id, ownValue);
          if (delta) {
            cache.set(def.id, next);
            if (parent) {
              this.contributionDelta(parent, def.id, delta);
            }
          }
        }
      }
    }
    this.lastRevision = this.engine.revision;
  }
  private deltaPath(
    start: string | undefined,
    values: Totals,
    sign: 1 | -1,
    deltas: Map<string, Totals>
  ) {
    for (const def of this.aggregateDefs.values()) {
      let current = start;
      const contribution = sign * (values.get(def.id) ?? 0);
      if (!contribution) {
        continue;
      }
      while (current) {
        if (!this.include(current, def)) {
          break;
        }
        let row = deltas.get(current);
        if (!row) {
          deltas.set(current, (row = new Map()));
        }
        row.set(def.id, (row.get(def.id) ?? 0) + contribution);
        current = this.engine.parentOf(current);
      }
    }
  }
  private proposedOwn(spec: PropertySpec): Totals {
    const row = new Map<string, number>();
    for (const def of this.aggregateDefs.values()) {
      row.set(def.id, this.ownValue(spec.id, def, spec));
    }
    return row;
  }
  private checkChange(change: HierarchyChange): ContainerDecision {
    this.sync();
    if (change.kind === 'remove' && this.rulesByContainer.has(change.id)) {
      return {
        accepted: false,
        violations: [
          {
            constraint: 'policy_owned_container',
            container: change.id,
            phase: 'remove',
            message: 'Remove or detach its policy before deleting the container'
          }
        ]
      };
    }
    const violations: ContainerDecision['violations'][number][] = [];
    const existing = change.kind !== 'add';
    const oldParent = existing ? change.oldParent : undefined;
    const newParent = change.kind === 'remove' ? undefined : change.newParent;
    // Uncontained new properties have no admission boundary to check.
    if (change.kind === 'add' && !newParent) {
      return { accepted: true, violations: [] };
    }
    // Do not prohibit unrelated calculated fields when no affected container
    // actually has an insertion/state admission rule.
    if (change.kind === 'add' && newParent) {
      let controlled = false;
      for (
        let cursor: string | undefined = newParent;
        cursor;
        cursor = this.engine.parentOf(cursor)
      ) {
        if (
          (this.rulesByContainer.get(cursor) ?? []).some(
            rule => rule.phase === 'state' || (cursor === newParent && rule.phase === 'insert')
          )
        ) {
          controlled = true;
          break;
        }
      }
      if (!controlled) {
        return { accepted: true, violations: [] };
      }
    }
    const incoming = existing ? this.totals.get(change.id)! : this.proposedOwn(change.property);
    const deltas = new Map<string, Totals>();
    if (oldParent) {
      this.deltaPath(oldParent, incoming, -1, deltas);
    }
    if (newParent) {
      this.deltaPath(newParent, incoming, 1, deltas);
    }
    const affected = new Set<string>([
      ...deltas.keys(),
      ...(oldParent ? [oldParent] : []),
      ...(newParent ? [newParent] : [])
    ]);
    const changedOwn = change.kind === 'add' ? change.property : undefined;
    for (const container of affected) {
      for (const rule of this.rulesByContainer.get(container) ?? []) {
        if (rule.phase === 'insert' && container !== newParent) {
          continue;
        }
        if (rule.phase === 'remove' && container !== oldParent) {
          continue;
        }
        if (
          rule.phase === 'state' &&
          (!deltas.has(container) ||
            ![...deltas.get(container)!.values()].some(value => value !== 0))
        ) {
          continue;
        }
        const result = this.evaluate(rule, change.id, container, deltas, changedOwn);
        if (result !== true) {
          violations.push({
            constraint: rule.id,
            container,
            phase: rule.phase,
            message: rule.message ?? 'Admission condition was not satisfied'
          });
        }
      }
    }
    return { accepted: violations.length === 0, violations };
  }
  private evaluate(
    rule: ContainerConstraint,
    item: string,
    container: string,
    deltas: Map<string, Totals>,
    newProperty?: PropertySpec
  ): Json | undefined {
    const ref = (value: string): Json | undefined => {
      const dot = value.indexOf('.');
      if (dot < 1) {
        return this.engine.read(value);
      }
      const prefix = value.slice(0, dot),
        field = value.slice(dot + 1);
      if (prefix === 'proposed' || prefix === 'current') {
        if (!this.aggregateDefs.has(field)) {
          throw Error('Unknown aggregate in constraint ' + field);
        }
        const current = this.totals.get(container)?.get(field) ?? 0;
        return prefix === 'current' ? current : current + (deltas.get(container)?.get(field) ?? 0);
      }
      if (prefix === 'incoming') {
        if (!this.aggregateDefs.has(field)) {
          throw Error('Unknown aggregate ' + field);
        }
        return newProperty
          ? (this.proposedOwn(newProperty).get(field) ?? 0)
          : (this.totals.get(item)?.get(field) ?? 0);
      }
      if (prefix === 'container') {
        return field === 'id' ? container : this.engine.read(container + '.' + field);
      }
      if (prefix === 'item') {
        if (field === 'id') {
          return item;
        }
        if (field.startsWith('metadata.')) {
          const key = field.slice('metadata.'.length);
          return newProperty ? newProperty.metadata?.[key] : this.engine.metadataValue(item, key);
        }
        return newProperty
          ? (fieldValue(newProperty, field) as Json | undefined)
          : this.engine.read(item + '.' + field);
      }
      return this.engine.read(value);
    };
    return this.engine.eval(rule.allowWhen, { resolve: (_kind, value) => ref(value) });
  }
  /** Preview admission without changing authoritative hierarchy or aggregate state. */
  canMove(id: string, newParent?: string): ContainerDecision {
    this.assertLive();
    const oldParent = this.engine.parentOf(id);
    if (newParent) {
      this.engine.require(newParent);
      for (
        let cursor: string | undefined = newParent;
        cursor;
        cursor = this.engine.parentOf(cursor)
      ) {
        if (cursor === id) {
          return {
            accepted: false,
            violations: [
              {
                constraint: 'hierarchy_cycle',
                container: newParent,
                phase: 'insert',
                message: 'Parent cycle'
              }
            ]
          };
        }
      }
    }
    if (oldParent === newParent) {
      return { accepted: true, violations: [] };
    }
    return this.checkChange({ kind: 'move', id, oldParent, newParent });
  }
  /** Uses the regular Engine transaction and its installed admission guards. */
  move(id: string, parent?: string): void {
    this.assertLive();
    this.engine.move(id, parent);
  }
  canRemove(id: string): ContainerDecision {
    this.assertLive();
    const oldParent = this.engine.parentOf(id);
    if (this.engine.childrenOf(id).length) {
      return {
        accepted: false,
        violations: [
          {
            constraint: 'nonempty_container',
            container: id,
            phase: 'remove',
            message: 'Remove children first or remove the whole subtree'
          }
        ]
      };
    }
    return this.checkChange({ kind: 'remove', id, oldParent });
  }
  /** Report broken state constraints separately from admission failures.
   * Changing an existing item's weight never ejects or silently deletes it.
   */
  violations(container: string): ContainerDecision['violations'] {
    this.assertLive();
    this.sync();
    this.engine.parentOf(container);
    const result: ContainerDecision['violations'][number][] = [];
    for (const rule of this.rulesByContainer.get(container) ?? []) {
      if (rule.phase !== 'state') {
        continue;
      }
      if (this.evaluate(rule, '', container, new Map()) !== true) {
        result.push({
          constraint: rule.id,
          container,
          phase: 'state',
          message: rule.message ?? 'State constraint violated'
        });
      }
    }
    return result;
  }
  exportConfiguration(): ContainerConfiguration {
    return {
      version: 1,
      aggregates: [...this.aggregateDefs.values()].map(x => structuredClone(x)),
      constraints: [...this.constraints.values()].map(x => structuredClone(x))
    };
  }
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopGuard();
    this.stopChanges();
    this.totals.clear();
    this.owned.clear();
  }
}
