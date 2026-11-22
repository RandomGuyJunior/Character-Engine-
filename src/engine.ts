import {
  validateExpr,
  validateEffects,
  validatePayload,
  validateEventSpec,
  validateEventHandlerSpec,
  validateSnapshotInput
} from './validate.js';
import { BinaryHeap } from './heap.js';
import {
  path,
  parts,
  isNumber,
  number,
  text,
  equal,
  expressionRefs,
  checkType,
  matches
} from './engine-utils.js';
import { Library, normalizeLibraryTags } from './library.js';
import { MergeRuntime } from './merging.js';
import type {
  MergeGroupDefinition,
  MergeContribution,
  ConditionDefinition,
  ConditionInstance
} from './merging.js';
export * from './merging.js';
import type {
  Scalar,
  Json,
  Expr,
  FieldSpec,
  PropertySpec,
  Property,
  Selector,
  Modifier,
  Change,
  Diagnostic,
  ChangeTrigger,
  EventSpec,
  EventHandlerSpec,
  Command,
  Operation,
  OperationInput,
  OperationDefinition,
  HandlerSpec,
  HandlerRuntime,
  Effect,
  ChoiceSpec
} from './types.js';
export * from './types.js';
export { validateExpr, validateEffects, validatePayload } from './validate.js';

/** A stable, JSON-serializable queue ordering. Missing payload fields are always lowest priority. */
export type QueueOrderRule = {
  key: 'speed' | 'sequence' | 'payload';
  field?: string;
  direction: 'asc' | 'desc';
};
export type EngineOptions = {
  maxEventFirings?: number;
  maxLog?: number;
  retainCompletedOperations?: boolean;
  queueOrder?: readonly QueueOrderRule[];
};
export type RunResult = {
  status: 'idle' | 'setup' | 'waiting' | 'limit' | 'error';
  operation?: Operation;
  steps: number;
  error?: string;
};
/** Optional synchronous preflight for a hierarchy change, called before membership mutates.
 * Constraints throw to reject; successful changes remain transactional.
 */
export type HierarchyChange =
  | { kind: 'add'; id: string; newParent?: string; property: PropertySpec }
  | { kind: 'move'; id: string; oldParent?: string; newParent?: string }
  | { kind: 'remove'; id: string; oldParent?: string };
/** Session state is saved separately from character properties and from UI layouts. */
export type SessionSnapshot = {
  version: 1;
  opSequence: number;
  queueOrder: QueueOrderRule[];
  eventCounters: Record<string, { count: number; total: number; armed: boolean }>;
  operations: Array<Omit<Operation, 'plan'> & { plan?: string[] }>;
};

/** Framework-agnostic calculation, command, event and operation kernel. */
export class Engine {
  readonly library = new Library();
  private readonly mergeOutputs = new Set<string>();
  private mergeWrite = false;
  readonly merging = new MergeRuntime(
    (group, value) => {
      const previous = this.mergeWrite;
      this.mergeWrite = true;
      try {
        this.set(group.output, value, 'merge:' + group.id);
      } finally {
        this.mergeWrite = previous;
      }
    },
    undo => this.recordUndo(undo)
  );
  readonly #propertiesStore = new Map<string, Property>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get properties(): Map<string, Property> {
    return structuredClone(this.#propertiesStore);
  }
  private readonly hierarchyGuards = new Set<(change: HierarchyChange) => void>();
  /** Install a scoped hierarchy admission policy; unregister it when its owner is disposed.
   * This guards ordinary Engine.add/Engine.move callers, not direct Map mutations.
   */
  registerHierarchyGuard(guard: (change: HierarchyChange) => void): () => void {
    this.hierarchyGuards.add(guard);
    return () => this.hierarchyGuards.delete(guard);
  }
  readonly #indexesStore = new Map<string, Map<Scalar, Set<string>>>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get indexes(): Map<string, Map<Scalar, Set<string>>> {
    return structuredClone(this.#indexesStore);
  }
  // Subvalues are indexed lazily by field name, including calculated fields.
  readonly #fieldIndexesStore = new Map<string, Map<Scalar, Set<string>>>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get fieldIndexes(): Map<string, Map<Scalar, Set<string>>> {
    return structuredClone(this.#fieldIndexesStore);
  }
  private indexedFieldNames = new Set<string>();
  private fieldIndexValues = new Map<string, Scalar>();
  // Each indexed field has its own dirty bucket: querying `equipped` never scans
  // pending updates to `health`, `duration`, or other unrelated fields.
  private dirtyFieldIndexes = new Map<string, Set<string>>();
  private markFieldIndexDirty(key: string): void {
    const field = parts(key)[1];
    if (!this.indexedFieldNames.has(field)) {
      return;
    }
    let dirty = this.dirtyFieldIndexes.get(field);
    if (!dirty) {
      this.dirtyFieldIndexes.set(field, (dirty = new Set()));
    }
    dirty.add(key);
  }
  private selectorsByField = new Map<string, Set<string>>();
  // Red/green: only a change in the effective value bumps a field generation.
  private fieldGeneration = new Map<string, number>();
  private calculatedGeneration = new Map<string, number>();
  private forcedDirty = new Set<string>();
  private generation = 0;
  readonly #diagnosticStore: Diagnostic[] = [];
  readonly #logStore: string[] = [];
  get diagnostics(): Diagnostic[] {
    return structuredClone(this.#diagnosticStore);
  }
  get log(): string[] {
    return [...this.#logStore];
  }
  readonly #modifiersStore = new Map<string, Modifier>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get modifiers(): Map<string, Modifier> {
    return structuredClone(this.#modifiersStore);
  }
  readonly #eventsStore = new Map<string, EventSpec>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get events(): Map<string, EventSpec> {
    return structuredClone(this.#eventsStore);
  }
  readonly #eventHandlersStore = new Map<string, EventHandlerSpec>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get eventHandlers(): Map<string, EventHandlerSpec> {
    return structuredClone(this.#eventHandlersStore);
  }
  readonly #handlersStore = new Map<string, HandlerRuntime>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get handlers(): Map<string, HandlerRuntime> {
    return structuredClone(this.#handlersStore);
  }
  readonly #operationsStore = new Map<string, Operation>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get operations(): Map<string, Operation> {
    return structuredClone(this.#operationsStore);
  }
  readonly #definitionsStore = new Map<string, OperationDefinition>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get definitions(): Map<string, OperationDefinition> {
    return structuredClone(this.#definitionsStore);
  }
  readonly #choicesStore = new Map<string, ChoiceSpec>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get choices(): Map<string, ChoiceSpec> {
    return structuredClone(this.#choicesStore);
  }
  // Indexed character-side operation registration. The operation itself holds NO handler list.
  readonly #groupsStore = new Map<string, Map<string, readonly string[]>>();
  /** Detached inspection snapshot; write through Engine mutation methods. */
  get groups(): Map<string, Map<string, readonly string[]>> {
    return structuredClone(this.#groupsStore);
  }
  private directHandlers = new Map<string, Map<string, readonly string[]>>();
  private ownerHandlers = new Map<string, Set<string>>();
  private handlerSequence = 0;
  // Computational graph (target -> deps, referenced -> dependents).
  private forward = new Map<string, Set<string>>();
  private reverse = new Map<string, Set<string>>();
  private modifierTargets = new Map<string, Set<string>>();
  private selectorMembership = new Map<string, Set<string>>();
  private selectorsByMetadata = new Map<string, Set<string>>();
  private selectorsBySource = new Map<string, Set<string>>();
  private modifiersByTarget = new Map<string, Set<string>>();
  private subscribedFields = new Map<string, Set<string>>();
  private eventBindings = new Map<string, Set<string>>();
  private handlersByEvent = new Map<string, readonly string[]>();
  private eventCounters = new Map<string, { count: number; total: number; armed: boolean }>();
  private eventRecursion = 0;
  private readonly subscribers = new Set<(changes: readonly Change[]) => void>();
  private pendingOld = new Map<string, Json | undefined>();
  private pendingSource = new Map<string, string | undefined>();
  private pendingStructural: Change[] = [];
  private transactionDepth = 0;
  private undoLog: Array<() => void> = [];
  private rollingBack = false;
  private committing = false;
  private evaluating = new Set<string>();
  private badFields = new Set<string>();
  private version = 0;
  private opSequence = 0;
  private readonly ready: BinaryHeap<Operation>;
  private readonly queueOrder: readonly QueueOrderRule[];
  private setupCount = 0;
  private running = false;
  /** An attached Encounter owns scheduling. Character events submit commands through this bridge. */
  private encounterOperationDispatcher?: (input: OperationInput) => () => void;
  attachOperationQueue(dispatch: (input: OperationInput) => () => void): () => void {
    if (this.encounterOperationDispatcher) {
      throw Error('Character already attached to an operation queue');
    }
    if (this.#operationsStore.size || this.ready.size || this.setupCount || this.running) {
      throw Error('Cannot attach character with local unfinished operations');
    }
    this.encounterOperationDispatcher = dispatch;
    return () => {
      if (this.encounterOperationDispatcher !== dispatch) {
        throw Error('Operation queue binding changed');
      }
      this.encounterOperationDispatcher = undefined;
    };
  }
  private readonly options: Required<
    Pick<EngineOptions, 'maxEventFirings' | 'maxLog' | 'retainCompletedOperations'>
  >;
  constructor(options: EngineOptions = {}) {
    this.options = {
      maxEventFirings: options.maxEventFirings ?? 2000,
      maxLog: options.maxLog ?? 1000,
      retainCompletedOperations: options.retainCompletedOperations ?? false
    };
    this.queueOrder = options.queueOrder ?? [
      { key: 'speed', direction: 'desc' },
      { key: 'sequence', direction: 'asc' }
    ];
    if (!this.queueOrder.length) {
      throw Error('Queue needs at least one ordering rule');
    }
    for (const rule of this.queueOrder) {
      if (rule.key === 'payload' && !rule.field) {
        throw Error('Payload ordering requires a field');
      }
    }
    this.ready = new BinaryHeap((a, b) => this.above(a, b));
  }
  private above(a: Operation, b: Operation): boolean {
    for (const rule of this.queueOrder) {
      const x =
        rule.key === 'speed'
          ? a.speed
          : rule.key === 'sequence'
            ? a.sequence
            : a.payload[rule.field!];
      const y =
        rule.key === 'speed'
          ? b.speed
          : rule.key === 'sequence'
            ? b.sequence
            : b.payload[rule.field!];
      if (Object.is(x, y)) {
        continue;
      }
      if (x === undefined || x === null) {
        return false;
      }
      if (y === undefined || y === null) {
        return true;
      }
      const sign =
        typeof x === 'number' && typeof y === 'number'
          ? x < y
            ? -1
            : 1
          : String(x) < String(y)
            ? -1
            : 1;
      return rule.direction === 'desc' ? sign > 0 : sign < 0;
    }
    return a.sequence < b.sequence;
  }
  // -- Public revisions, transactional saves and observable changes --
  get revision() {
    return this.version;
  }
  get pendingOperations() {
    return this.#operationsStore.size;
  }
  private trace(message: string) {
    if (this.options.maxLog <= 0) {
      return;
    }
    this.#logStore.push(message);
    if (this.#logStore.length > this.options.maxLog) {
      this.#logStore.splice(0, this.#logStore.length - this.options.maxLog);
    }
  }
  subscribeChanges(fn: (changes: readonly Change[]) => void) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }
  /** Transactions are savepoints. Value mutations roll back on exceptions, including failing operation effects.
   * Structural registration changes are validated separately; see ROADMAP for remaining atomicity work. */
  transaction<T>(fn: () => T): T {
    const outer = this.transactionDepth === 0,
      start = this.undoLog.length;
    // A savepoint includes its public revision. Undo callbacks may advance it.
    const oldVersion = this.version;
    const oldPending = new Map(this.pendingOld),
      oldSources = new Map(this.pendingSource);
    const oldStructural = this.pendingStructural.length;
    this.transactionDepth++;
    try {
      const result = fn();
      if (outer && !this.committing) {
        this.commit();
      }
      return result;
    } catch (error) {
      this.rollingBack = true;
      try {
        while (this.undoLog.length > start) {
          this.undoLog.pop()!();
        }
      } finally {
        this.rollingBack = false;
      }
      this.version = oldVersion;
      this.pendingOld = oldPending;
      this.pendingSource = oldSources;
      this.pendingStructural.length = oldStructural;
      throw error;
    } finally {
      this.transactionDepth--;
      if (outer) {
        this.undoLog.length = 0;
      }
    }
  }
  /** Coordinates a single logical action across independent character Engines.
   * Event propagation must succeed on every participant before any observers are notified.
   * All participating engines must be idle outside a transaction. */
  static coordinate<T>(participants: readonly Engine[], action: () => T): T {
    const engines = [...new Set(participants)];
    for (const engine of engines) {
      if (engine.transactionDepth || engine.committing || engine.running) {
        throw Error('Cannot coordinate a busy character Engine');
      }
    }
    const checkpoints = engines.map(engine => ({
      engine,
      start: engine.undoLog.length,
      pending: new Map(engine.pendingOld),
      sources: new Map(engine.pendingSource),
      structural: [...engine.pendingStructural],
      version: engine.version
    }));
    for (const engine of engines) {
      engine.transactionDepth++;
    }
    try {
      const result = action();
      const notifications = engines.map(engine => engine.commit(false));
      for (const engine of engines) {
        engine.transactionDepth--;
        engine.undoLog.length = 0;
      }
      engines.forEach((engine, i) => engine.publishNotifications(notifications[i]));
      return result;
    } catch (error) {
      for (const checkpoint of checkpoints.slice().reverse()) {
        const engine = checkpoint.engine;
        engine.rollingBack = true;
        try {
          while (engine.undoLog.length > checkpoint.start) {
            engine.undoLog.pop()!();
          }
        } finally {
          engine.rollingBack = false;
        }
        engine.pendingOld = checkpoint.pending;
        engine.pendingSource = checkpoint.sources;
        engine.pendingStructural = checkpoint.structural;
        engine.version = checkpoint.version;
        engine.transactionDepth--;
        engine.undoLog.length = checkpoint.start;
      }
      throw error;
    }
  }
  private recordUndo(undo: () => void) {
    if (this.transactionDepth > 0 && !this.rollingBack) {
      this.undoLog.push(undo);
    }
  }
  private structural(change: Change) {
    this.pendingStructural.push(change);
    this.version++;
    if (!this.transactionDepth && !this.committing) {
      this.commit();
    }
  }
  private invalidate(start: string, source?: string) {
    const seen = new Set<string>(),
      todo = [start];
    this.forcedDirty.add(start);
    while (todo.length) {
      const current = todo.pop()!;
      if (seen.has(current)) {
        continue;
      }
      seen.add(current);
      const [id, field] = parts(current),
        p = this.#propertiesStore.get(id);
      if (p && field in p.fields) {
        if (!this.pendingOld.has(current) && p.last.has(field) && !p.dirty.has(field)) {
          this.pendingOld.set(current, this.badFields.has(current) ? undefined : p.last.get(field));
        }
        p.dirty.add(field);
        this.markFieldIndexDirty(current);
        if (source && !this.pendingSource.has(current)) {
          this.pendingSource.set(current, source);
        }
      }
      for (const dependent of this.reverse.get(current) ?? []) {
        todo.push(dependent);
      }
    }
  }
  private commit(publish = true): Change[][] {
    if (this.committing) {
      return [];
    }
    this.committing = true;
    let rounds = 0;
    const notifications: Change[][] = [];
    try {
      while (this.pendingOld.size || this.pendingStructural.length) {
        if (++rounds > this.options.maxEventFirings) {
          throw Error('Change/event propagation limit reached');
        }
        const previous = [...this.pendingOld];
        this.pendingOld.clear();
        const changes = this.pendingStructural.splice(0);
        const sources = this.pendingSource;
        this.pendingSource = new Map();
        for (const [key, old] of previous) {
          const value = this.#readInternal(key);
          if (!equal(old, value)) {
            const [id, field] = parts(key);
            changes.push({
              kind: 'value',
              path: key,
              property: id,
              field,
              old,
              value,
              source: sources.get(key)
            });
          }
        }
        if (!changes.length) {
          continue;
        }
        notifications.push(changes);
        for (const change of changes) {
          if (change.kind === 'value') {
            if (change.property && change.field && this.selectorsByField.has(change.field)) {
              this.refreshSelectorsFor(change.property, undefined, change.field);
            }
            for (const eventId of this.eventBindings.get(change.path) ?? []) {
              this.processEvent(eventId, change);
            }
          }
        }
      }
    } finally {
      this.committing = false;
    }
    if (publish) {
      this.publishNotifications(notifications);
    }
    return notifications;
  }
  private publishNotifications(notifications: readonly (readonly Change[])[]) {
    if (!this.subscribers.size) {
      return;
    }
    const listeners = [...this.subscribers];
    for (const changes of notifications) {
      for (const fn of listeners) {
        // Listener data must not alias cached JSON, nor another listener's notification.
        try {
          fn(structuredClone(changes));
        } catch (error) {
          this.#diagnosticStore.push({ code: 'subscriber_error', message: String(error) });
        }
      }
    }
  }
  /** Merge outputs are normal stored number fields, initialized to zero. */
  // -- Merge groups and lightweight conditions --
  registerMergeGroup(def: MergeGroupDefinition): void {
    this.transaction(() => {
      const [id, field] = parts(def.output),
        p = this.#mutableProperty(id),
        f = p.fields[field];
      if (!f || f.type !== 'number' || f.formula) {
        throw Error('Merge output must be a stored number field: ' + def.output);
      }
      if (this.#readInternal(def.output) !== 0) {
        throw Error('New merge output must start at zero');
      }
      this.merging.registerGroup(def);
      this.mergeOutputs.add(def.output);
      this.recordUndo(() => this.mergeOutputs.delete(def.output));
    });
  }
  addMergeContribution(input: Omit<MergeContribution, 'active'> & { active?: boolean }): void {
    this.transaction(() => {
      this.#mutableProperty(input.source);
      this.merging.add({ ...input, active: input.active ?? this.active(input.source) });
    });
  }
  removeMergeContribution(id: string): void {
    this.transaction(() => this.merging.remove(id));
  }
  private conditionReason(id: string) {
    return 'condition:' + id;
  }
  private conditionSource(id: string) {
    return '@condition-source:' + id;
  }
  private isRuntimeSource(id: string) {
    return (
      id.startsWith('@condition-source:') &&
      !!this.merging.getCondition(id.slice('@condition-source:'.length))
    );
  }
  private requireSource(id: string) {
    if (!this.isRuntimeSource(id)) {
      this.#mutableProperty(id);
    }
  }
  private conditionEffectId(id: string, i: number, kind: string) {
    return '@condition:' + id + ':' + kind + ':' + i;
  }
  private validateConditionEffects(def: ConditionDefinition) {
    for (const effect of def.effects ?? []) {
      switch (effect.kind) {
        case 'modifier': {
          if (effect.owner) {
            this.#mutableProperty(effect.owner);
          }
          const [id, field] = parts(effect.target);
          if (!this.#mutableProperty(id).fields[field]) {
            throw Error('Missing modifier target ' + effect.target);
          }
          if (!['add', 'replace', 'min', 'max'].includes(effect.mode)) {
            throw Error('Invalid condition modifier mode');
          }
          validateExpr(effect.amount);
          break;
        }
        case 'suppress':
          this.#mutableProperty(effect.property);
          break;
        case 'handler':
          if (effect.owner) {
            this.#mutableProperty(effect.owner);
          }
          if (!effect.target || !effect.group || !Number.isFinite(effect.order)) {
            throw Error('Invalid condition handler');
          }
          if (effect.when) {
            validateExpr(effect.when);
          }
          validateEffects(effect.effects);
          break;
        default:
          throw Error('Unknown temporary condition effect');
      }
    }
  }
  private installConditionEffects(id: string, definition: string) {
    const def = this.merging.definition(definition);
    if (!def) {
      throw Error('Unknown condition definition ' + definition);
    }
    this.validateConditionEffects(def);
    for (let i = 0; i < (def.effects?.length ?? 0); i++) {
      const effect = def.effects![i];
      switch (effect.kind) {
        case 'modifier':
          this.addModifier({
            id: this.conditionEffectId(id, i, 'modifier'),
            source: effect.owner ?? this.conditionSource(id),
            target: effect.target,
            mode: effect.mode,
            amount: effect.amount,
            order: effect.order
          });
          break;
        case 'suppress':
          this.activate(effect.property, false, this.conditionReason(id));
          break;
        case 'handler':
          this.registerHandler({
            id: this.conditionEffectId(id, i, 'handler'),
            owner: effect.owner ?? this.conditionSource(id),
            target: effect.target,
            group: effect.group,
            order: effect.order,
            when: effect.when,
            effects: effect.effects
          });
          break;
      }
    }
  }
  private uninstallConditionEffects(id: string, definition: string) {
    const def = this.merging.definition(definition);
    if (!def) {
      return;
    }
    for (let i = (def.effects?.length ?? 0) - 1; i >= 0; i--) {
      const effect = def.effects![i];
      switch (effect.kind) {
        case 'modifier':
          this.removeModifier(this.conditionEffectId(id, i, 'modifier'));
          break;
        case 'suppress':
          this.activate(effect.property, true, this.conditionReason(id));
          break;
        case 'handler':
          this.unregisterHandler(this.conditionEffectId(id, i, 'handler'));
          break;
      }
    }
  }
  registerCondition(def: ConditionDefinition): void {
    this.transaction(() => {
      this.validateConditionEffects(def);
      this.merging.registerCondition(def);
    });
  }
  /** Reapplying the same condition instance follows its definition's policy.
   * Renewal never duplicates contributions or temporary effect registrations.
   * Replacement uninstalls/reinstalls within one rollback-capable transaction.
   */
  applyCondition(input: {
    id: string;
    definition: string;
    source: string;
    remaining?: number;
  }): ConditionInstance {
    return this.transaction(() => {
      const previous = this.merging.getCondition(input.id);
      if (previous) {
        if (previous.definition !== input.definition) {
          throw Error('Cannot reapply a different condition definition to ' + input.id);
        }
        const policy = this.merging.reapplicationPolicy(input.definition);
        if (policy === 'reject') {
          throw Error('Duplicate condition instance ' + input.id);
        }
        if (policy === 'refresh' || policy === 'extend') {
          return this.merging.renewCondition(input, policy);
        }
        if (policy !== 'replace') {
          throw Error('Unsupported condition reapplication policy');
        }
        this.removeCondition(input.id);
      }
      const c = this.merging.applyCondition(input);
      this.installConditionEffects(c.id, c.definition);
      return c;
    });
  }
  removeCondition(id: string): void {
    this.transaction(() => {
      const c = this.merging.getCondition(id);
      if (!c) {
        return;
      }
      if (c.active) {
        this.uninstallConditionEffects(id, c.definition);
      }
      this.merging.removeCondition(id);
    });
  }
  setConditionActive(id: string, active: boolean): void {
    this.transaction(() => {
      const c = this.merging.getCondition(id);
      if (!c) {
        throw Error('Unknown condition ' + id);
      }
      if (c.active === active) {
        return;
      }
      if (!active) {
        this.uninstallConditionEffects(id, c.definition);
      }
      this.merging.setConditionActive(id, active);
      if (active) {
        this.installConditionEffects(id, c.definition);
      }
    });
  }
  advanceConditions(event: string): string[] {
    return this.transaction(() =>
      this.merging.tick(event, id => {
        const c = this.merging.getCondition(id);
        if (c?.active) {
          this.uninstallConditionEffects(id, c.definition);
        }
      })
    );
  }
  /** Internal mutable lookup for formula, hierarchy, and modifier paths. */
  // -- Property inspection and incremental expression evaluation --
  #mutableProperty(id: string): Property {
    const p = this.#propertiesStore.get(id);
    if (!p) {
      throw Error(`Missing property ${id}`);
    }
    return p;
  }
  /** External inspection is isolated from authoritative character state. */
  require(id: string): Property {
    return structuredClone(this.#mutableProperty(id));
  }
  get propertyCount(): number {
    return this.#propertiesStore.size;
  }
  /** Safe scalar/indexed views. None expose mutable runtime records. */
  hasProperty(id: string): boolean {
    return this.#propertiesStore.has(id);
  }
  propertyIds(): string[] {
    return [...this.#propertiesStore.keys()];
  }
  rootPropertyIds(): string[] {
    const ids: string[] = [];
    for (const p of this.#propertiesStore.values()) {
      if (!p.parent) {
        ids.push(p.id);
      }
    }
    return ids;
  }
  parentOf(id: string): string | undefined {
    return this.#mutableProperty(id).parent;
  }
  childrenOf(id: string): string[] {
    return [...this.#mutableProperty(id).children];
  }
  fieldSpec(id: string, field: string): FieldSpec | undefined {
    const spec = this.#mutableProperty(id).fields[field];
    return spec ? structuredClone(spec) : undefined;
  }
  metadataValue(id: string, key: string): Scalar | undefined {
    return this.#mutableProperty(id).metadata?.[key];
  }
  /** Targeted inspection is O(1) lookup plus only the requested record's clone. */
  getPropertyName(id: string): string | undefined {
    return this.#propertiesStore.get(id)?.name;
  }
  getHandler(id: string): HandlerRuntime | undefined {
    const value = this.#handlersStore.get(id);
    return value ? structuredClone(value) : undefined;
  }
  active(id: string) {
    if (id.startsWith('@condition-source:')) {
      return this.merging.getCondition(id.slice('@condition-source:'.length))?.active ?? false;
    }
    const p = this.#propertiesStore.get(id);
    return !!p && p.enabled && p.suppressions.size === 0;
  }
  inspect(key: string) {
    const [id, field] = parts(key),
      p = this.#propertiesStore.get(id);
    if (!p) {
      return { exists: false, active: false, value: undefined, reasons: ['missing'] };
    }
    return {
      exists: field in p.fields,
      active: this.active(id),
      value: p.last.get(field) ?? p.fields[field]?.value,
      reasons: [...p.suppressions]
    };
  }
  /** Inactive/missing fields are absent from EFFECTIVE computations; inspect retains the snapshot. */
  /** External reads never return a live mutable JSON object from the cache. */
  read(key: string): Json | undefined {
    const value = this.#readInternal(key);
    return value !== null && typeof value === 'object' ? structuredClone(value) : value;
  }
  #readInternal(key: string): Json | undefined {
    const [id, field] = parts(key),
      p = this.#propertiesStore.get(id);
    if (!p || !this.active(id) || !p.fields[field]) {
      return undefined;
    }
    if (!p.dirty.has(field)) {
      return this.badFields.has(key) ? undefined : p.last.get(field);
    }
    return this.calculateIterative(key);
  }
  /** Explicit DFS frames avoid JavaScript call-stack overflow on deep calculated chains. */
  private calculateIterative(start: string): Json | undefined {
    type Frame = { key: string; expanded: boolean };
    const frames: Frame[] = [{ key: start, expanded: false }];
    const processing = new Set<string>();
    while (frames.length) {
      const frame = frames[frames.length - 1],
        key = frame.key,
        [id, field] = parts(key),
        p = this.#propertiesStore.get(id);
      if (!p || !this.active(id) || !p.fields[field] || !p.dirty.has(field)) {
        frames.pop();
        continue;
      }
      if (!frame.expanded) {
        if (processing.has(key)) {
          this.#diagnosticStore.push({
            code: 'cycle_runtime',
            path: key,
            message: `Runtime cycle at ${key}`
          });
          this.badFields.add(key);
          p.dirty.delete(field);
          frames.pop();
          continue;
        }
        frame.expanded = true;
        processing.add(key);
        for (const dep of this.forward.get(key) ?? []) {
          const [depId, depField] = parts(dep),
            other = this.#propertiesStore.get(depId);
          if (
            other &&
            this.active(depId) &&
            other.dirty.has(depField) &&
            other.fields[depField] &&
            !processing.has(dep)
          ) {
            frames.push({ key: dep, expanded: false });
          }
        }
        continue;
      }
      processing.delete(key);
      frames.pop();
      // If every dependency retained its previous effective value, reuse the cached result.
      const previously = this.calculatedGeneration.get(key);
      const dependenciesChanged =
        previously === undefined ||
        [...(this.forward.get(key) ?? [])].some(
          dep => (this.fieldGeneration.get(dep) ?? 0) > previously
        );
      if (!this.forcedDirty.has(key) && !dependenciesChanged && p.last.has(field)) {
        p.dirty.delete(field);
      } else {
        this.computeNode(key, p, field);
      }
    }
    const [id, field] = parts(start),
      p = this.#propertiesStore.get(id);
    return p && !this.badFields.has(start) ? p.last.get(field) : undefined;
  }
  private cached(key: string): Json | undefined {
    const [id, field] = parts(key),
      p = this.#propertiesStore.get(id);
    return p && this.active(id) && !this.badFields.has(key) ? p.last.get(field) : undefined;
  }
  private computeNode(key: string, p: Property, field: string) {
    const wasBad = this.badFields.has(key),
      hadValue = p.last.has(field),
      previous = p.last.get(field);
    try {
      const spec = p.fields[field];
      let value: Json | undefined = spec.formula
        ? this.#evalInternal(spec.formula, { self: p.id }, true)
        : (spec.value ?? null);
      if (value === undefined) {
        throw Error(`Dependency missing in ${key}`);
      }
      const mids = this.modifiersByTarget.get(key);
      if (mids) {
        for (const id of mids) {
          const modifier = this.#modifiersStore.get(id);
          if (!modifier || !this.active(modifier.source)) {
            continue;
          }
          const amt = this.#evalInternal(modifier.amount, { self: modifier.source }, true);
          if (amt === undefined) {
            throw Error(`Modifier operand missing: ${id}`);
          }
          switch (modifier.mode) {
            case 'add':
              value = number(value) + number(amt);
              break;
            case 'min':
              value = Math.min(number(value), number(amt));
              break;
            case 'max':
              value = Math.max(number(value), number(amt));
              break;
            case 'replace':
              value = amt;
              break;
          }
        }
      }
      checkType(spec, value);
      p.last.set(field, value);
      p.dirty.delete(field);
      this.badFields.delete(key);
      if (wasBad || !hadValue || !equal(previous, value)) {
        this.fieldGeneration.set(key, ++this.generation);
      }
      this.calculatedGeneration.set(key, this.generation);
      this.markFieldIndexDirty(key);
    } catch (error) {
      p.dirty.delete(field);
      this.badFields.add(key);
      if (!wasBad) {
        this.fieldGeneration.set(key, ++this.generation);
      }
      this.calculatedGeneration.set(key, this.generation);
      this.#diagnosticStore.push({
        code: 'calculation_error',
        property: p.id,
        path: key,
        message: String(error)
      });
    } finally {
      this.forcedDirty.delete(key);
    }
  }
  /** Evaluation is externally safe without cloning intermediate operands. */
  eval(
    expr: Expr,
    ctx?: {
      op?: Operation;
      self?: string;
      resolve?: (kind: 'ref' | 'self' | 'source' | 'target', field: string) => Json | undefined;
    },
    cachedOnly = false
  ): Json | undefined {
    const result = this.#evalInternal(expr, ctx, cachedOnly);
    return result !== null && typeof result === 'object' ? structuredClone(result) : result;
  }
  #evalInternal(
    expr: Expr,
    ctx?: {
      op?: Operation;
      self?: string;
      resolve?: (kind: 'ref' | 'self' | 'source' | 'target', field: string) => Json | undefined;
    },
    cachedOnly = false
  ): Json | undefined {
    if ('const' in expr) {
      return expr.const;
    }
    if ('ref' in expr) {
      return ctx?.resolve
        ? ctx.resolve('ref', expr.ref)
        : cachedOnly
          ? this.cached(expr.ref)
          : this.#readInternal(expr.ref);
    }
    if ('payload' in expr) {
      return ctx?.op?.payload[expr.payload];
    }
    if ('actor' in expr) {
      return ctx?.op?.[expr.actor];
    }
    if ('selection' in expr) {
      return ctx?.op?.targets?.[expr.selection.slot]?.[expr.selection.index ?? 0];
    }
    if ('self' in expr) {
      return ctx?.resolve
        ? ctx.resolve('self', expr.self)
        : ctx?.self
          ? cachedOnly
            ? this.cached(path(ctx.self, expr.self))
            : this.#readInternal(path(ctx.self, expr.self))
          : undefined;
    }
    if ('source' in expr) {
      return ctx?.resolve
        ? ctx.resolve('source', expr.source)
        : ctx?.op
          ? cachedOnly
            ? this.cached(path(ctx.op.source, expr.source))
            : this.#readInternal(path(ctx.op.source, expr.source))
          : undefined;
    }
    if ('target' in expr) {
      return ctx?.resolve
        ? ctx.resolve('target', expr.target)
        : ctx?.op
          ? cachedOnly
            ? this.cached(path(ctx.op.target, expr.target))
            : this.#readInternal(path(ctx.op.target, expr.target))
          : undefined;
    }
    const op = expr.op,
      args = expr.args;
    // Short circuit avoids evaluating invalid/unneeded branches.
    if (op === 'if') {
      return this.#evalInternal(args[0], ctx, cachedOnly)
        ? this.#evalInternal(args[1], ctx, cachedOnly)
        : this.#evalInternal(args[2], ctx, cachedOnly);
    }
    if (op === 'coalesce') {
      for (const arg of args) {
        const result = this.#evalInternal(arg, ctx, cachedOnly);
        if (result !== null && result !== undefined) {
          return result;
        }
      }
      return null;
    }
    if (op === 'and') {
      for (const arg of args) {
        if (!this.#evalInternal(arg, ctx, cachedOnly)) {
          return false;
        }
      }
      return true;
    }
    if (op === 'or') {
      for (const arg of args) {
        if (this.#evalInternal(arg, ctx, cachedOnly)) {
          return true;
        }
      }
      return false;
    }
    // Hot path: evaluate operands directly without allocating an args.map array.
    const v = (i: number) => this.#evalInternal(args[i], ctx, cachedOnly);
    switch (op) {
      case 'add': {
        let result = 0;
        for (const arg of args) {
          result += number(this.#evalInternal(arg, ctx, cachedOnly));
        }
        return result;
      }
      case 'mul': {
        let result = 1;
        for (const arg of args) {
          result *= number(this.#evalInternal(arg, ctx, cachedOnly));
        }
        return result;
      }
      case 'sub':
        return number(v(0)) - number(v(1));
      case 'div': {
        const numerator = number(v(0)),
          denominator = number(v(1));
        if (denominator === 0) {
          throw Error('Divide by zero');
        }
        return numerator / denominator;
      }
      case 'floor':
        return Math.floor(number(v(0)));
      case 'ceil':
        return Math.ceil(number(v(0)));
      case 'abs':
        return Math.abs(number(v(0)));
      case 'neg':
        return -number(v(0));
      case 'min': {
        let result = Infinity;
        for (const arg of args) {
          result = Math.min(result, number(this.#evalInternal(arg, ctx, cachedOnly)));
        }
        return result;
      }
      case 'max': {
        let result = -Infinity;
        for (const arg of args) {
          result = Math.max(result, number(this.#evalInternal(arg, ctx, cachedOnly)));
        }
        return result;
      }
      case 'eq':
        return equal(v(0), v(1));
      case 'ne':
        return !equal(v(0), v(1));
      case 'lt':
        return number(v(0)) < number(v(1));
      case 'lte':
        return number(v(0)) <= number(v(1));
      case 'gt':
        return number(v(0)) > number(v(1));
      case 'gte':
        return number(v(0)) >= number(v(1));
      case 'not':
        return !v(0);
      case 'concat': {
        let result = '';
        for (const arg of args) {
          result += String(this.#evalInternal(arg, ctx, cachedOnly) ?? '');
        }
        return result;
      }
      default:
        throw Error(`Unknown expression operator: ${String(op)}`);
    }
  }
  // -- Stored fields and dependency graph maintenance --
  set(key: string, value: Json, source?: string): void {
    if (!this.transactionDepth && !this.committing) {
      return this.transaction(() => this.set(key, value, source));
    }
    if (this.mergeOutputs.has(key) && !this.mergeWrite) {
      throw Error('Merge output is registry-managed: ' + key);
    }
    const [id, field] = parts(key),
      p = this.#mutableProperty(id),
      spec = p.fields[field];
    if (!spec) {
      throw Error(`Missing field ${key}`);
    }
    if (spec.formula) {
      throw Error(`Calculated field cannot be directly set: ${key}`);
    }
    checkType(spec, value);
    this.#readInternal(key);
    if (equal(spec.value, value)) {
      return;
    }
    const previous = structuredClone(spec.value),
      revision = this.version;
    this.recordUndo(() => {
      spec.value = previous;
      this.version = revision;
      this.invalidate(key);
      this.refreshSelectorsFor(id, undefined, field);
    });
    this.invalidate(key, source);
    spec.value = structuredClone(value);
    this.version++;
    // Refresh any live selector based on this subvalue, not just metadata.
    this.refreshSelectorsFor(id, undefined, field);
  }
  addField(id: string, field: string, config: FieldSpec): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.addField(id, field, config));
      return;
    }
    const p = this.#mutableProperty(id),
      key = path(id, field);
    if (p.fields[field]) {
      throw Error(`Duplicate field ${key}`);
    }
    if (config.formula) {
      validateExpr(config.formula);
    } else if (config.value !== undefined) {
      checkType(config, config.value);
    }
    this.recordUndo(() => {
      if (p.fields[field]) {
        this.removeField(id, field);
      }
    });
    p.fields[field] = structuredClone(config);
    p.dirty.add(field);
    if (this.eventBindings.has(key)) {
      this.pendingOld.set(key, undefined);
    }
    this.rebind(key);
    this.refreshSelectorsFor(id);
    if (this.reverse.get(key)?.size) {
      this.reconsiderCycles(id);
    }
    this.structural({
      kind: 'structure',
      path: `@field:${key}`,
      property: id,
      field,
      value: 'added'
    });
  }
  removeField(id: string, field: string): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.removeField(id, field));
      return;
    }
    const p = this.#mutableProperty(id),
      key = path(id, field);
    if (this.mergeOutputs.has(key)) {
      throw Error('Cannot remove merge output: ' + key);
    }
    if (!p.fields[field]) {
      throw Error(`Missing field ${key}`);
    }
    if (this.eventBindings.has(key)) {
      this.pendingOld.set(key, this.#readInternal(key));
    }
    const original = structuredClone(p.fields[field]);
    this.recordUndo(() => {
      if (!p.fields[field]) {
        this.addField(id, field, original);
      }
    });
    delete p.fields[field];
    this.markFieldIndexDirty(key);
    p.dirty.delete(field);
    p.last.delete(field);
    this.badFields.delete(key);
    this.rebind(key);
    this.refreshSelectorsFor(id);
    this.reconsiderCycles();
    this.structural({
      kind: 'structure',
      path: `@field:${key}`,
      property: id,
      field,
      value: 'removed'
    });
  }
  rename(id: string, name: string) {
    const p = this.#mutableProperty(id);
    if (p.name === name) {
      return;
    }
    const old = p.name ?? null;
    this.recordUndo(() => {
      p.name = old === null ? undefined : String(old);
    });
    p.name = name;
    this.structural({ kind: 'name', path: `@name:${id}`, property: id, old, value: name });
  }
  setFormula(key: string, formula?: Expr): void {
    if (this.mergeOutputs.has(key)) {
      throw Error('Cannot set formula on merge output: ' + key);
    }
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.setFormula(key, formula));
      return;
    }
    const [id, field] = parts(key),
      p = this.#mutableProperty(id),
      spec = p.fields[field];
    if (!spec) {
      throw Error(`Missing field ${key}`);
    }
    if (formula) {
      validateExpr(formula);
    }
    const previous = spec.formula ? structuredClone(spec.formula) : undefined,
      revision = this.version;
    this.recordUndo(() => {
      spec.formula = previous;
      this.rebind(key);
      this.reconsiderCycles();
      this.version = revision;
    });
    this.#readInternal(key);
    this.invalidate(key);
    spec.formula = formula ? structuredClone(formula) : undefined;
    this.rebind(key);
    this.reconsiderCycles(id);
    this.version++;
  }
  /** Graph maintenance happens on STRUCTURAL changes, never on ordinary field-value changes. */
  private rebind(key: string) {
    const old = this.forward.get(key) ?? new Set<string>();
    const refs = new Set<string>();
    const [id, field] = parts(key),
      p = this.#propertiesStore.get(id);
    if (p?.fields[field]?.formula) {
      expressionRefs(p.fields[field].formula!, refs, id);
    }
    for (const mid of this.modifiersByTarget.get(key) ?? []) {
      const m = this.#modifiersStore.get(mid);
      if (m) {
        expressionRefs(m.amount, refs, m.source);
      }
    }
    for (const ref of old) {
      if (!refs.has(ref)) {
        const rev = this.reverse.get(ref);
        rev?.delete(key);
        if (rev?.size === 0) {
          this.reverse.delete(ref);
        }
      }
    }
    for (const ref of refs) {
      if (!old.has(ref)) {
        let rev = this.reverse.get(ref);
        if (!rev) {
          this.reverse.set(ref, (rev = new Set()));
        }
        rev.add(key);
      }
    }
    if (refs.size) {
      this.forward.set(key, refs);
    } else {
      this.forward.delete(key);
    }
    this.invalidate(key);
  }
  private effectiveRefs(key: string): string[] {
    const refs = new Set<string>(),
      [id, field] = parts(key),
      p = this.#propertiesStore.get(id);
    if (p?.fields[field]?.formula) {
      expressionRefs(p.fields[field].formula!, refs, id);
    }
    for (const mid of this.modifiersByTarget.get(key) ?? []) {
      const modifier = this.#modifiersStore.get(mid);
      if (modifier && this.active(modifier.source)) {
        expressionRefs(modifier.amount, refs, modifier.source);
      }
    }
    return [...refs];
  }
  /** Nonrecursive cycle check, with inactive modifier sources excluded. */
  private findActiveCycle(): string[] | undefined {
    type Frame = { key: string; deps: string[]; cursor: number };
    const visited = new Set<string>();
    for (const start of this.forward.keys()) {
      const [owner] = parts(start);
      if (visited.has(start) || !this.active(owner)) {
        continue;
      }
      const stack: Frame[] = [];
      const positions = new Map<string, number>();
      const push = (key: string) => {
        positions.set(key, stack.length);
        stack.push({ key, deps: this.effectiveRefs(key), cursor: 0 });
      };
      push(start);
      while (stack.length) {
        const frame = stack[stack.length - 1];
        if (frame.cursor >= frame.deps.length) {
          visited.add(frame.key);
          positions.delete(frame.key);
          stack.pop();
          continue;
        }
        const dep = frame.deps[frame.cursor++],
          [id] = parts(dep);
        if (!this.active(id)) {
          continue;
        }
        if (positions.has(dep)) {
          return [...stack.slice(positions.get(dep)!).map(f => f.key), dep];
        }
        if (!visited.has(dep)) {
          push(dep);
        }
      }
    }
    return undefined;
  }
  private reconsiderCycles(culprit?: string) {
    const previouslySuppressed = new Set<string>();
    for (const p of this.#propertiesStore.values()) {
      if (p.suppressions.has('dependency_cycle')) {
        previouslySuppressed.add(p.id);
        p.suppressions.delete('dependency_cycle');
      }
    }
    let attempts = 0;
    while (attempts++ <= this.#propertiesStore.size) {
      const cycle = this.findActiveCycle();
      if (!cycle) {
        break;
      }
      const owners = new Set(cycle.map(key => parts(key)[0]));
      const fromModifier =
        culprit &&
        cycle.some(node =>
          [...(this.modifiersByTarget.get(node) ?? [])].some(
            mid => this.#modifiersStore.get(mid)?.source === culprit
          )
        );
      const victim =
        culprit && (owners.has(culprit) || fromModifier)
          ? culprit
          : [...previouslySuppressed].find(
              id =>
                owners.has(id) ||
                cycle.some(node =>
                  [...(this.modifiersByTarget.get(node) ?? [])].some(
                    mid => this.#modifiersStore.get(mid)?.source === id
                  )
                )
            );
      if (!victim) {
        this.#diagnosticStore.push({
          code: 'ambiguous_cycle',
          message: `Cannot attribute dependency cycle: ${cycle.join(' -> ')}`
        });
        throw Error(`Ambiguous dependency cycle: ${cycle.join(' -> ')}`);
      }
      if (this.isRuntimeSource(victim)) {
        throw Error('Condition-owned modifier introduced dependency cycle');
      }
      this.#mutableProperty(victim).suppressions.add('dependency_cycle');
      this.#diagnosticStore.push({
        code: 'dependency_cycle',
        property: victim,
        message: `Suppressed ${victim}: ${cycle.join(' -> ')}`
      });
    }
    for (const id of previouslySuppressed) {
      const p = this.#mutableProperty(id);
      if (p.suppressions.has('dependency_cycle')) {
        continue;
      }
      for (const field of Object.keys(p.fields)) {
        this.invalidate(path(id, field));
      }
      this.structural({
        kind: 'activation',
        path: `@active:${id}`,
        property: id,
        old: false,
        value: this.active(id)
      });
    }
    if (
      culprit &&
      !previouslySuppressed.has(culprit) &&
      this.#propertiesStore.get(culprit)?.suppressions.has('dependency_cycle')
    ) {
      const p = this.#mutableProperty(culprit);
      for (const field of Object.keys(p.fields)) {
        this.invalidate(path(culprit, field));
      }
      this.structural({
        kind: 'activation',
        path: `@active:${culprit}`,
        property: culprit,
        old: true,
        value: false
      });
    }
  }
  // Properties, hierarchy and indexed metadata
  // -- Property hierarchy, lifecycle and indexed selectors --
  add(spec: PropertySpec): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.add(spec));
      return;
    }
    if (this.#propertiesStore.has(spec.id)) {
      throw Error(`Duplicate property ${spec.id}`);
    }
    if (spec.parent && !this.#propertiesStore.has(spec.parent)) {
      throw Error(`Unknown parent ${spec.parent}`);
    }
    for (const field of Object.values(spec.fields)) {
      if (field.formula) {
        validateExpr(field.formula);
      } else if (field.value !== undefined) {
        checkType(field, field.value);
      }
    }
    if (!this.rollingBack) {
      for (const guard of this.hierarchyGuards) {
        guard({ kind: 'add', id: spec.id, newParent: spec.parent, property: spec });
      }
    }
    const p: Property = {
      ...spec,
      fields: structuredClone(spec.fields),
      metadata: { ...spec.metadata },
      enabled: spec.enabled ?? true,
      suppressions: new Set(),
      last: new Map(),
      dirty: new Set(Object.keys(spec.fields)),
      children: new Set()
    };
    this.#propertiesStore.set(p.id, p);
    if (p.parent) {
      this.#propertiesStore.get(p.parent)!.children.add(p.id);
    }
    this.indexProperty(p);
    this.recordUndo(() => {
      if (this.#propertiesStore.has(p.id)) {
        this.remove(p.id);
      }
    });
    for (const field of Object.keys(p.fields)) {
      const key = path(p.id, field);
      if (this.eventBindings.has(key)) {
        this.pendingOld.set(key, undefined);
      }
    }
    for (const field of Object.keys(p.fields)) {
      this.rebind(path(p.id, field));
    }
    this.refreshSelectorsFor(p.id);
    if (Object.keys(p.fields).some(f => (this.reverse.get(path(p.id, f))?.size ?? 0) > 0)) {
      this.reconsiderCycles(p.id);
    }
    this.structural({
      kind: 'structure',
      path: `@property:${p.id}`,
      property: p.id,
      value: 'added'
    });
  }
  addMany(specs: PropertySpec[]) {
    const ids = new Set<string>();
    for (const spec of specs) {
      if (this.#propertiesStore.has(spec.id) || ids.has(spec.id)) {
        throw Error(`Duplicate property ${spec.id}`);
      }
      ids.add(spec.id);
    }
    // One topological sort of hierarchy edges, O(properties + parent links),
    // rather than repeatedly rescanning everything for newly available parents.
    // Computational dependencies are separate and may have another ordering.
    const children = new Map<string, PropertySpec[]>(),
      ready: PropertySpec[] = [];
    for (const spec of specs) {
      if (!spec.parent || this.#propertiesStore.has(spec.parent)) {
        ready.push(spec);
      } else {
        if (!ids.has(spec.parent)) {
          throw Error(`Unknown parent ${spec.parent}`);
        }
        let list = children.get(spec.parent);
        if (!list) {
          children.set(spec.parent, (list = []));
        }
        list.push(spec);
      }
    }
    const ordered: PropertySpec[] = [];
    for (let index = 0; index < ready.length; index++) {
      const spec = ready[index];
      ordered.push(spec);
      for (const child of children.get(spec.id) ?? []) {
        ready.push(child);
      }
    }
    if (ordered.length !== specs.length) {
      throw Error('Cycle in property parent hierarchy');
    }
    this.transaction(() => {
      for (const spec of ordered) {
        this.add(spec);
      }
    });
  }
  move(id: string, parent?: string) {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.move(id, parent));
      return;
    }
    const p = this.#mutableProperty(id);
    if (parent) {
      this.#mutableProperty(parent);
    }
    if (id === parent) {
      throw Error('Cannot parent property to itself');
    }
    for (let cursor = parent; cursor; cursor = this.#mutableProperty(cursor).parent) {
      if (cursor === id) {
        throw Error('Parent cycle');
      }
    }
    if (p.parent === parent) {
      return;
    }
    const previous = p.parent;
    if (!this.rollingBack) {
      for (const guard of this.hierarchyGuards) {
        guard({ kind: 'move', id, oldParent: previous, newParent: parent });
      }
    }
    this.recordUndo(() => {
      if (p.parent) {
        this.#propertiesStore.get(p.parent)?.children.delete(id);
      }
      p.parent = previous;
      if (previous) {
        this.#propertiesStore.get(previous)?.children.add(id);
      }
    });
    if (p.parent) {
      this.#mutableProperty(p.parent).children.delete(id);
    }
    p.parent = parent;
    if (parent) {
      this.#mutableProperty(parent).children.add(id);
    }
    this.structural({
      kind: 'parent',
      path: `@parent:${id}`,
      property: id,
      old: previous ?? null,
      value: parent ?? null
    });
  }
  remove(id: string) {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.remove(id));
      return;
    }
    const p = this.#mutableProperty(id);
    if (p.children.size) {
      throw Error('Remove children first or call removeSubtree');
    }
    if (!this.rollingBack) {
      for (const guard of this.hierarchyGuards) {
        guard({ kind: 'remove', id, oldParent: p.parent });
      }
    }
    for (const field of Object.keys(p.fields)) {
      if (this.mergeOutputs.has(path(id, field))) {
        throw Error('Cannot remove merge output');
      }
    }
    // An active condition cannot retain a modifier/handler/suppression pointing at a removed property.
    // Deleting properties is structural/rare, so inspect only active condition instances here.
    for (const condition of this.merging.snapshot().conditions) {
      const def = this.merging.definition(condition.definition);
      if (
        (def?.effects ?? []).some(effect =>
          effect.kind === 'suppress'
            ? effect.property === id
            : effect.kind === 'modifier'
              ? effect.owner === id || effect.target.startsWith(id + '.')
              : effect.owner === id || effect.target === id
        )
      ) {
        this.removeCondition(condition.id);
      }
    }
    for (const field of Object.keys(p.fields)) {
      const key = path(id, field);
      if (this.eventBindings.has(key)) {
        this.pendingOld.set(key, this.#readInternal(key));
      }
    }
    this.transaction(() => {
      for (const hid of [...(this.ownerHandlers.get(id) ?? [])]) {
        this.unregisterHandler(hid);
      }
      for (const h of [...this.#eventHandlersStore.values()]) {
        if (h.owner === id) {
          this.unregisterEventHandler(h.id);
        }
      }
      for (const [mid, m] of [...this.#modifiersStore]) {
        if (m.source === id) {
          this.removeModifier(mid);
        }
      }
      // Journal the removed node *after* unregistering its handlers/modifiers.
      // On rollback it is restored first, so the earlier undo steps can safely
      // re-register rules owned by this property.
      this.recordUndo(() => {
        this.#propertiesStore.set(id, p);
        if (p.parent) {
          this.#propertiesStore.get(p.parent)?.children.add(id);
        }
        this.indexProperty(p);
        for (const field of Object.keys(p.fields)) {
          this.rebind(path(id, field));
        }
        this.refreshSelectorsFor(id);
        this.reconsiderCycles();
      });
      if (p.parent) {
        this.#mutableProperty(p.parent).children.delete(id);
      }
      this.unindexProperty(p);
      this.#propertiesStore.delete(id);
      for (const field of Object.keys(p.fields)) {
        const key = path(id, field),
          refs = this.forward.get(key);
        if (refs) {
          for (const ref of refs) {
            this.reverse.get(ref)?.delete(key);
          }
        }
        this.forward.delete(key);
        this.invalidate(key);
      }
      this.merging.removeSource(id);
      this.refreshSelectorsFor(id);
      this.reconsiderCycles();
      this.structural({
        kind: 'structure',
        path: `@property:${id}`,
        property: id,
        value: 'removed'
      });
    });
  }
  removeSubtree(id: string) {
    const visit = (p: string) => {
      for (const child of [...this.#mutableProperty(p).children]) {
        visit(child);
      }
      this.remove(p);
    };
    this.transaction(() => visit(id));
  }
  private indexProperty(p: Property) {
    for (const field of Object.keys(p.fields)) {
      if (this.indexedFieldNames.has(field)) {
        this.markFieldIndexDirty(path(p.id, field));
      }
    }
    for (const [field, value] of Object.entries(p.metadata ?? {})) {
      let map = this.#indexesStore.get(field);
      if (!map) {
        this.#indexesStore.set(field, (map = new Map()));
      }
      let set = map.get(value);
      if (!set) {
        map.set(value, (set = new Set()));
      }
      set.add(p.id);
    }
  }
  private unindexProperty(p: Property) {
    for (const field of Object.keys(p.fields)) {
      const key = path(p.id, field);
      this.markFieldIndexDirty(key);
    }
    for (const [field, value] of Object.entries(p.metadata ?? {})) {
      const set = this.#indexesStore.get(field)?.get(value);
      set?.delete(p.id);
    }
  }
  // First use of a field selector indexes existing properties once.
  // Subsequent reads refresh only entries dirtied by supported Engine mutations.
  private ensureFieldIndex(field: string): void {
    if (this.indexedFieldNames.has(field)) {
      return;
    }

    this.indexedFieldNames.add(field);
    this.#fieldIndexesStore.set(field, new Map());

    for (const property of this.#propertiesStore.values()) {
      if (property.fields[field]) {
        this.markFieldIndexDirty(path(property.id, field));
      }
    }
  }

  /** Replace one field's membership in its scalar-value index. */
  private updateFieldIndex(key: string): void {
    const [id, field] = parts(key);
    if (!this.indexedFieldNames.has(field)) {
      return;
    }

    const property = this.#propertiesStore.get(id);
    const indexedValue = this.fieldIndexValues.get(key);

    if (indexedValue !== undefined) {
      const byValue = this.#fieldIndexesStore.get(field)!;
      const oldMembers = byValue.get(indexedValue);
      oldMembers?.delete(id);
      if (oldMembers?.size === 0) {
        byValue.delete(indexedValue);
      }
      this.fieldIndexValues.delete(key);
    }

    if (!property?.fields[field]) {
      return;
    }

    // Inactive properties still expose their last value to includeInactive
    // selectors; they remain filtered from active-only results below.
    const value = this.active(id)
      ? this.#readInternal(key)
      : (property.last.get(field) ?? property.fields[field].value);

    // JSON objects are not scalar-index keys.
    if (value === undefined || (value !== null && typeof value === 'object')) {
      return;
    }

    const scalar = value as Scalar;
    const byValue = this.#fieldIndexesStore.get(field)!;
    let members = byValue.get(scalar);
    if (!members) {
      members = new Set();
      byValue.set(scalar, members);
    }
    members.add(id);
    this.fieldIndexValues.set(key, scalar);
  }

  private flushFieldIndex(field: string): void {
    const dirty = this.dirtyFieldIndexes.get(field);
    if (!dirty?.size) {
      return;
    }

    this.dirtyFieldIndexes.delete(field);
    for (const key of dirty) {
      this.updateFieldIndex(key);
    }
  }

  /** Intersect the smallest available index first, then apply activation. */
  select(selector: Selector): string[] {
    const candidateSets: Set<string>[] = [];

    for (const [field, value] of Object.entries(selector.where)) {
      candidateSets.push(this.#indexesStore.get(field)?.get(value) ?? new Set());
    }

    for (const [field, value] of Object.entries(selector.fields ?? {})) {
      this.ensureFieldIndex(field);
      this.flushFieldIndex(field);
      candidateSets.push(this.#fieldIndexesStore.get(field)?.get(value) ?? new Set());
    }

    const include = (id: string) => selector.activeOnly === false || this.active(id);

    if (!candidateSets.length) {
      return [...this.#propertiesStore.keys()].filter(include);
    }

    candidateSets.sort((left, right) => left.size - right.size);
    return [...candidateSets[0]].filter(
      id => include(id) && candidateSets.every(set => set.has(id))
    );
  }
  setMetadata(id: string, field: string, value: Scalar): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.setMetadata(id, field, value));
      return;
    }
    const p = this.#mutableProperty(id),
      old = p.metadata?.[field];
    if (equal(old, value)) {
      return;
    }
    const previous = { ...p.metadata };
    this.recordUndo(() => {
      this.unindexProperty(p);
      p.metadata = previous;
      this.indexProperty(p);
      this.refreshSelectorsFor(id, field);
    });
    this.unindexProperty(p);
    p.metadata = { ...p.metadata, [field]: value };
    this.indexProperty(p);
    const changedSources = this.refreshSelectorsFor(id, field);
    if (changedSources.length) {
      this.reconsiderCycles(changedSources.length === 1 ? changedSources[0] : undefined);
    }
    this.structural({
      kind: 'metadata',
      path: `@metadata:${id}.${field}`,
      property: id,
      field,
      old,
      value
    });
  }
  activate(id: string, enabled: boolean, reason = 'manual'): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.activate(id, enabled, reason));
      return;
    }
    const p = this.#mutableProperty(id),
      was = this.active(id);
    const priorEnabled = p.enabled,
      priorSuppressions = new Set(p.suppressions);
    this.recordUndo(() => {
      p.enabled = priorEnabled;
      p.suppressions = priorSuppressions;
      for (const field of Object.keys(p.fields)) {
        const key = path(id, field);
        this.invalidate(key);
        this.fieldGeneration.set(key, ++this.generation);
      }
      this.refreshSelectorsFor(id);
    });
    if (reason === 'manual') {
      p.enabled = enabled;
    } else if (enabled) {
      p.suppressions.delete(reason);
    } else {
      p.suppressions.add(reason);
    }
    if (was === this.active(id)) {
      return;
    }
    this.merging.setSourceActive(id, this.active(id));
    for (const field of Object.keys(p.fields)) {
      const key = path(id, field);
      this.invalidate(key);
      this.fieldGeneration.set(key, ++this.generation);
    }
    for (const mid of this.selectorsBySource.get(id) ?? []) {
      for (const target of this.modifierTargets.get(mid) ?? []) {
        this.invalidate(target);
      }
    }
    this.refreshSelectorsFor(id);
    this.reconsiderCycles();
    this.structural({
      kind: 'activation',
      path: `@active:${id}`,
      property: id,
      old: was,
      value: this.active(id)
    });
  }
  private refreshSelectorsFor(
    id: string,
    metadataField?: string,
    subvalueField?: string
  ): string[] {
    const changedSources: string[] = [];
    const candidates = metadataField
      ? this.selectorsByMetadata.get(metadataField)
      : subvalueField
        ? this.selectorsByField.get(subvalueField)
        : undefined;
    const ids = candidates
      ? [...candidates]
      : !metadataField && !subvalueField
        ? [...this.selectorMembership.keys()]
        : [];
    for (const mid of ids) {
      const m = this.#modifiersStore.get(mid);
      if (!m || !('selector' in m) || !m.selector) {
        continue;
      }
      const p = this.#propertiesStore.get(id),
        matches =
          !!p &&
          Boolean(p.fields[m.field]) &&
          (m.selector.activeOnly === false || this.active(id)) &&
          Object.entries(m.selector.where).every(([k, v]) => p.metadata?.[k] === v) &&
          Object.entries(m.selector.fields ?? {}).every(([k, v]) => {
            const spec = p.fields[k];
            if (!spec) {
              return false;
            }
            const got = this.active(id)
              ? this.#readInternal(path(id, k))
              : (p.last.get(k) ?? spec.value);
            return Object.is(got, v);
          });
      let members = this.selectorMembership.get(mid);
      if (!members) {
        this.selectorMembership.set(mid, (members = new Set()));
      }
      const before = members.has(id);
      if (before === matches) {
        continue;
      }
      if (matches) {
        members.add(id);
      } else {
        members.delete(id);
      }
      changedSources.push(m.source);
      this.setTargetMembership(mid, path(id, m.field), matches);
    }
    return changedSources;
  }
  private setTargetMembership(mid: string, target: string, add: boolean) {
    if (add && this.mergeOutputs.has(target)) {
      throw Error('Cannot modify merge output through a modifier: ' + target);
    }
    let targets = this.modifierTargets.get(mid);
    if (!targets) {
      this.modifierTargets.set(mid, (targets = new Set()));
    }
    const has = targets.has(target);
    if (has === add) {
      return;
    }
    if (add) {
      targets.add(target);
    } else {
      targets.delete(target);
    }
    let list = this.modifiersByTarget.get(target);
    if (!list) {
      this.modifiersByTarget.set(target, (list = new Set()));
    }
    if (add) {
      list.add(mid);
    } else {
      list.delete(mid);
    }
    // Explicit deterministic precedence across contribution types.
    const ordered = [...list].sort(
      (a, b) =>
        (this.#modifiersStore.get(a)?.order ?? 0) - (this.#modifiersStore.get(b)?.order ?? 0) ||
        a.localeCompare(b)
    );
    this.modifiersByTarget.set(target, new Set(ordered));
    this.rebind(target);
  }
  // -- Source-owned modifiers and dynamic selector membership --
  addModifier(input: Modifier): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.addModifier(input));
      return;
    }
    if (this.#modifiersStore.has(input.id)) {
      throw Error(`Duplicate modifier ${input.id}`);
    }
    validateExpr(input.amount);
    this.requireSource(input.source);
    if ('target' in input && input.target) {
      const [pid, field] = parts(input.target);
      if (!this.#mutableProperty(pid).fields[field]) {
        throw Error(`Unknown modifier field ${input.target}`);
      }
    }
    this.recordUndo(() => this.removeModifier(input.id));
    const m = structuredClone(input);
    this.#modifiersStore.set(m.id, m);
    let owners = this.selectorsBySource.get(m.source);
    if (!owners) {
      this.selectorsBySource.set(m.source, (owners = new Set()));
    }
    owners.add(m.id);
    if ('target' in m && m.target) {
      const [id, field] = parts(m.target);
      if (!this.#mutableProperty(id).fields[field]) {
        throw Error(`Unknown modifier field ${m.target}`);
      }
      this.setTargetMembership(m.id, m.target, true);
    } else if ('selector' in m && m.selector) {
      for (const field of Object.keys(m.selector.where)) {
        let ids = this.selectorsByMetadata.get(field);
        if (!ids) {
          this.selectorsByMetadata.set(field, (ids = new Set()));
        }
        ids.add(m.id);
      }
      for (const field of Object.keys(m.selector.fields ?? {})) {
        let ids = this.selectorsByField.get(field);
        if (!ids) {
          this.selectorsByField.set(field, (ids = new Set()));
        }
        ids.add(m.id);
        this.ensureFieldIndex(field);
      }
      this.selectorMembership.set(m.id, new Set());
      for (const id of this.select(m.selector)) {
        if (!this.#mutableProperty(id).fields[m.field]) {
          continue;
        }
        this.selectorMembership.get(m.id)!.add(id);
        this.setTargetMembership(m.id, path(id, m.field), true);
      }
    }
    this.reconsiderCycles(m.source);
    this.version++;
    if (!this.transactionDepth && !this.committing) {
      this.commit();
    }
  }
  removeModifier(id: string): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.removeModifier(id));
      return;
    }
    const m = this.#modifiersStore.get(id);
    if (!m) {
      return;
    }
    const previous = structuredClone(m);
    this.recordUndo(() => this.addModifier(previous));
    for (const target of [...(this.modifierTargets.get(id) ?? [])]) {
      this.setTargetMembership(id, target, false);
    }
    this.modifierTargets.delete(id);
    this.selectorMembership.delete(id);
    this.selectorsBySource.get(m.source)?.delete(id);
    if ('selector' in m && m.selector) {
      for (const field of Object.keys(m.selector.where)) {
        this.selectorsByMetadata.get(field)?.delete(id);
      }
      for (const field of Object.keys(m.selector.fields ?? {})) {
        this.selectorsByField.get(field)?.delete(id);
      }
    }
    this.#modifiersStore.delete(id);
    this.reconsiderCycles();
    this.version++;
    if (!this.transactionDepth && !this.committing) {
      this.commit();
    }
  }
  // Definition library and choices are character-independent until instantiated.
  instantiate(definition: string, instance: string, parent?: string) {
    const specs = this.library.prepare(definition, instance, parent);
    for (const spec of specs) {
      if (this.#propertiesStore.has(spec.id)) {
        throw Error(`Duplicate instance ${spec.id}`);
      }
    }
    this.addMany(specs);
    return specs.map(s => s.id);
  }
  registerChoice(choice: ChoiceSpec) {
    if (this.#choicesStore.has(choice.id)) {
      throw Error(`Duplicate choice ${choice.id}`);
    }
    if (choice.tags !== undefined) {
      normalizeLibraryTags(choice.tags);
    }
    if (
      choice.offerCount !== undefined &&
      (!Number.isSafeInteger(choice.offerCount) ||
        choice.offerCount < 1 ||
        choice.offerCount > 10000 ||
        choice.offerCount < (choice.count ?? 1))
    ) {
      throw Error(
        'Choice offer count must be a positive integer at least as large as the selection count'
      );
    }
    this.#choicesStore.set(choice.id, structuredClone(choice));
    this.recordUndo(() => this.#choicesStore.delete(choice.id));
  }
  optionsForChoice(id: string): string[] {
    const choice = this.#choicesStore.get(id);
    if (!choice) {
      throw Error(`Unknown choice ${id}`);
    }
    // Tag-only choices begin with an indexed candidate set rather than
    // scanning and cloning every stored definition or its property subtree.
    const taggedIds = choice.tags?.length ? this.library.idsByTags(choice.tags) : undefined;
    const pool = choice.options ?? taggedIds ?? this.library.ids();
    // Explicit option order is an authoring contract; preserve it when
    // combining a whitelist with tag and metadata restrictions.
    const tagged = choice.options && taggedIds ? new Set(taggedIds) : undefined;
    const eligible = choice.eligibility
      ? new Set(this.library.select(choice.eligibility))
      : undefined;
    return pool
      .filter(id => (!tagged || tagged.has(id)) && (!eligible || eligible.has(id)))
      .slice(0, choice.offerCount ?? Infinity);
  }
  choose(
    choiceId: string,
    definitions: string[],
    instanceIds: string[],
    sourceParent?: string,
    chosenParent?: string
  ): string[] {
    const choice = this.#choicesStore.get(choiceId);
    if (!choice) {
      throw Error(`Unknown choice ${choiceId}`);
    }
    if (definitions.length !== instanceIds.length || definitions.length !== (choice.count ?? 1)) {
      throw Error('Choice count mismatch');
    }
    const eligible = new Set(this.optionsForChoice(choiceId));
    const parent =
      choice.placement === 'root'
        ? undefined
        : choice.placement === 'fixedParent'
          ? choice.parent
          : choice.placement === 'sourceParent'
            ? sourceParent
            : chosenParent;
    if (parent) {
      this.#mutableProperty(parent);
    }
    if (choice.choiceProperty) {
      this.#mutableProperty(choice.choiceProperty);
      if (!this.active(choice.choiceProperty)) {
        throw Error('Choice already consumed');
      }
    }
    const specs: PropertySpec[] = [];
    for (let i = 0; i < definitions.length; i++) {
      if (!eligible.has(definitions[i])) {
        throw Error(`Ineligible choice ${definitions[i]}`);
      }
      specs.push(
        ...this.library
          .prepare(definitions[i], instanceIds[i], parent)
          .map(p => ({ ...p, owner: choice.choiceProperty ?? sourceParent }))
      );
    }
    const distinct = new Set(specs.map(x => x.id));
    if (distinct.size !== specs.length || specs.some(x => this.#propertiesStore.has(x.id))) {
      throw Error('Duplicate instance ID');
    }
    this.transaction(() => {
      this.addMany(specs);
      if (choice.choiceProperty) {
        this.activate(choice.choiceProperty, false, 'choice_consumed');
      }
    });
    return specs.map(x => x.id);
  }
  // Events own their triggers; assigned properties supply optional ordered handlers.
  // -- Declarative events, policies and character-side event handlers --
  registerEvent(event: EventSpec) {
    validateEventSpec(event);
    if (this.#eventsStore.has(event.id)) {
      throw Error(`Duplicate event ${event.id}`);
    }
    this.#eventsStore.set(event.id, structuredClone(event));
    this.eventCounters.set(event.id, { count: 0, total: 0, armed: true });
    this.recordUndo(() => {
      this.#eventsStore.delete(event.id);
      this.eventCounters.delete(event.id);
      for (const values of this.eventBindings.values()) {
        values.delete(event.id);
      }
    });
    for (const t of [
      ...event.triggers,
      ...(event.policy?.kind === 'rearm' ? [event.policy.rearm] : [])
    ]) {
      if (t.kind === 'field') {
        let s = this.eventBindings.get(t.path);
        if (!s) {
          this.eventBindings.set(t.path, (s = new Set()));
        }
        s.add(event.id);
      }
    }
  }
  registerEventHandler(h: EventHandlerSpec) {
    validateEventHandlerSpec(h);
    if (this.#eventHandlersStore.has(h.id)) {
      throw Error(`Duplicate event handler ${h.id}`);
    }
    this.#mutableProperty(h.owner);
    if (!this.#eventsStore.has(h.event)) {
      throw Error(`Unknown event ${h.event}`);
    }
    this.#eventHandlersStore.set(h.id, structuredClone(h));
    const before = this.handlersByEvent.get(h.event) ?? [];
    this.handlersByEvent.set(
      h.event,
      Object.freeze(
        [...before, h.id].sort(
          (a, b) =>
            (this.#eventHandlersStore.get(a)?.order ?? 0) -
              (this.#eventHandlersStore.get(b)?.order ?? 0) || a.localeCompare(b)
        )
      )
    );
    this.recordUndo(() => this.unregisterEventHandler(h.id));
  }
  unregisterEventHandler(id: string) {
    const h = this.#eventHandlersStore.get(id);
    if (!h) {
      return;
    }
    this.recordUndo(() => this.registerEventHandler(h));
    this.#eventHandlersStore.delete(id);
    this.handlersByEvent.set(
      h.event,
      Object.freeze((this.handlersByEvent.get(h.event) ?? []).filter(x => x !== id))
    );
  }
  private processEvent(id: string, change: Change) {
    const event = this.#eventsStore.get(id)!;
    const state = this.eventCounters.get(id)!;
    const policy = event.policy ?? { kind: 'every' };
    const before = { ...state };
    this.recordUndo(() => {
      Object.assign(state, before);
    });
    if (policy.kind === 'rearm' && !state.armed) {
      if (matches(policy.rearm, change)) {
        state.armed = true;
      }
      return;
    }
    if (!event.triggers.some(t => t.kind === 'field' && matches(t, change))) {
      return;
    }
    if (policy.kind === 'everyN') {
      state.count++;
      if (state.count % policy.n !== 0) {
        return;
      }
    }
    if (policy.kind === 'magnitude') {
      if (change.path !== policy.path || !isNumber(change.old) || !isNumber(change.value)) {
        return;
      }
      state.total += Math.abs(change.value - change.old);
      const repeats = Math.floor(state.total / policy.n);
      state.total %= policy.n;
      if (repeats > this.options.maxEventFirings) {
        throw Error('Event magnitude firing limit exceeded');
      }
      for (let i = 0; i < repeats; i++) {
        this.fireEvent(id, change);
      }
      return;
    }
    if (policy.kind === 'rearm') {
      state.armed = false;
    }
    this.fireEvent(id, change);
  }
  fireEvent(id: string, change?: Change) {
    const event = this.#eventsStore.get(id);
    if (!event) {
      throw Error(`Unknown event ${id}`);
    }
    if (++this.eventRecursion > this.options.maxEventFirings) {
      this.eventRecursion--;
      throw Error('Event recursion limit exceeded');
    }
    try {
      this.transaction(() => {
        for (const a of event.actions ?? []) {
          this.command(a);
        }
        for (const hid of this.handlersByEvent.get(id) ?? []) {
          const h = this.#eventHandlersStore.get(hid);
          if (h && this.active(h.owner)) {
            for (const a of h.actions) {
              this.command(a);
            }
          }
        }
      });
      this.trace(`Event ${id}${change ? ` from ${change.path}` : ''}`);
    } finally {
      this.eventRecursion--;
    }
  }
  command(action: Command): void {
    switch (action.kind) {
      case 'set': {
        const value = this.#evalInternal(action.value);
        if (value === undefined) {
          throw Error('Command value missing');
        }
        this.set(action.path, value);
        break;
      }
      case 'add': {
        this.set(
          action.path,
          number(this.#readInternal(action.path)) + number(this.#evalInternal(action.value))
        );
        break;
      }
      case 'activate':
        this.activate(action.property, action.active, action.reason);
        break;
      case 'event':
        this.fireEvent(action.id);
        break;
      case 'instantiate':
        this.instantiate(action.definition, action.instance, action.parent);
        break;
      case 'operation': {
        if (this.encounterOperationDispatcher) {
          const cancel = this.encounterOperationDispatcher(action.input);
          this.recordUndo(cancel);
        } else {
          this.submit(action.input);
        }
        break;
      }
      case 'selectSet':
      case 'selectAdd':
        this.transaction(() => {
          const operand = this.#evalInternal(action.value);
          if (operand === undefined) {
            throw Error('Selector operation missing value');
          }
          for (const id of this.select(action.selector)) {
            const p = this.#mutableProperty(id),
              field = p.fields[action.field];
            if (!field || field.formula) {
              continue;
            }
            const dest = path(id, action.field);
            const v =
              action.kind === 'selectAdd'
                ? number(this.#readInternal(dest)) + number(operand)
                : operand;
            this.set(dest, v);
          }
        });
        break;
    }
  }
  // Each operation is action-specific. Handler registrations live in TARGET-side indexes only.
  // -- Local operations and handler-driven scheduling --
  registerOperationDefinition(def: OperationDefinition) {
    if (this.#definitionsStore.has(def.id)) {
      throw Error(`Duplicate operation definition ${def.id}`);
    }
    if (!def.triggers.every(t => Boolean(t.group) !== Boolean(t.property))) {
      throw Error('Each trigger needs exactly one of group/property');
    }
    validateEffects(def.apply);
    if (def.payloadSchema) {
      for (const type of Object.values(def.payloadSchema)) {
        if (!['number', 'string', 'boolean', 'json'].includes(type)) {
          throw Error(`Unknown payload type: ${type}`);
        }
      }
    }
    this.#definitionsStore.set(def.id, structuredClone(def));
    this.recordUndo(() => this.#definitionsStore.delete(def.id));
  }
  registerHandler(spec: HandlerSpec) {
    if (this.#handlersStore.has(spec.id)) {
      throw Error(`Duplicate operation handler ${spec.id}`);
    }
    this.requireSource(spec.owner);
    if (spec.when) {
      validateExpr(spec.when);
    }
    validateEffects(spec.effects);
    const handler: HandlerRuntime = {
      ...structuredClone(spec),
      registration: ++this.handlerSequence
    };
    this.#handlersStore.set(handler.id, handler);
    this.recordUndo(() => this.unregisterHandler(handler.id));
    let ids = this.ownerHandlers.get(handler.owner);
    if (!ids) {
      this.ownerHandlers.set(handler.owner, (ids = new Set()));
    }
    ids.add(handler.id);
    this.updateRegistration(handler.target, handler.group, handler.id, true);
    let direct = this.directHandlers.get(handler.target);
    if (!direct) {
      this.directHandlers.set(handler.target, (direct = new Map()));
    }
    const prior = direct.get(handler.owner) ?? [];
    direct.set(
      handler.owner,
      Object.freeze([...prior, handler.id].sort((a, b) => this.handlerCompare(a, b)))
    );
  }
  /** Immutable target-owned response plan; used by the legacy scheduler and Encounter. */
  handlerPlan(
    target: string,
    trigger: { group: string; property?: never } | { property: string; group?: never }
  ): readonly string[] {
    return 'group' in trigger && trigger.group !== undefined
      ? (this.#groupsStore.get(target)?.get(trigger.group) ?? [])
      : (this.directHandlers.get(target)?.get((trigger as { property: string }).property) ?? []);
  }
  private handlerCompare(a: string, b: string) {
    const x = this.#handlersStore.get(a)!,
      y = this.#handlersStore.get(b)!;
    return x.order - y.order || x.registration - y.registration;
  }
  private updateRegistration(target: string, group: string, id: string, add: boolean) {
    let map = this.#groupsStore.get(target);
    if (!map) {
      this.#groupsStore.set(target, (map = new Map()));
    }
    const previous = map.get(group) ?? [];
    const next = add ? [...previous, id] : previous.filter(x => x !== id);
    next.sort((a, b) => this.handlerCompare(a, b));
    map.set(group, Object.freeze(next));
  }
  unregisterHandler(id: string) {
    const h = this.#handlersStore.get(id);
    if (!h) {
      return;
    }
    // Restore the exact registration sequence rather than assigning a new one;
    // equal-priority handlers must keep deterministic order after rollback.
    this.recordUndo(() => {
      this.#handlersStore.set(h.id, h);
      let owners = this.ownerHandlers.get(h.owner);
      if (!owners) {
        this.ownerHandlers.set(h.owner, (owners = new Set()));
      }
      owners.add(h.id);
      this.updateRegistration(h.target, h.group, h.id, true);
      let direct = this.directHandlers.get(h.target);
      if (!direct) {
        this.directHandlers.set(h.target, (direct = new Map()));
      }
      const previous = direct.get(h.owner) ?? [];
      direct.set(
        h.owner,
        Object.freeze([...previous, h.id].sort((a, b) => this.handlerCompare(a, b)))
      );
    });
    this.updateRegistration(h.target, h.group, id, false);
    const direct = this.directHandlers.get(h.target);
    const before = direct?.get(h.owner) ?? [];
    direct?.set(h.owner, Object.freeze(before.filter(x => x !== id)));
    this.ownerHandlers.get(h.owner)?.delete(id);
    this.#handlersStore.delete(id);
  }
  beginOperation(input: OperationInput): Operation {
    if (this.encounterOperationDispatcher) {
      throw Error('Attached character must submit operations through Encounter');
    }
    const definition = this.#definitionsStore.get(input.definition);
    if (!definition) {
      throw Error(`Unknown operation definition ${input.definition}`);
    }
    validatePayload(input.payload);
    if (!isNumber(input.speed)) {
      throw Error('Operation Speed must be a finite number');
    }
    const sequence = this.opSequence + 1,
      id = input.id ?? `op_${sequence}`;
    if (this.#operationsStore.has(id)) {
      throw Error(`Duplicate operation ${id}`);
    }
    this.opSequence = sequence;
    const op: Operation = {
      id,
      sequence,
      definition: input.definition,
      source: input.source,
      target: input.target,
      speed: input.speed,
      payload: structuredClone(input.payload),
      state: 'setup',
      triggerIndex: 0,
      handlerIndex: 0
    };
    this.#operationsStore.set(id, op);
    this.setupCount++;
    this.recordUndo(() => {
      if (op.state === 'setup') {
        this.setupCount--;
      }
      this.#operationsStore.delete(id);
      op.state = 'cancelled';
    });
    return op;
  }
  /** Setup barrier: no operation runs until EVERY outstanding setup operation has been sealed. */
  sealOperation(id: string) {
    const op = this.#operationsStore.get(id);
    if (!op || op.state !== 'setup') {
      throw Error(`Operation not in setup: ${id}`);
    }
    validatePayload(op.payload, this.#definitionsStore.get(op.definition)?.payloadSchema);
    this.recordUndo(() => {
      this.ready.remove(op);
      op.state = 'setup';
      this.setupCount++;
    });
    op.state = 'ready';
    this.setupCount--;
    this.ready.push(op);
    this.trace(`Queued ${op.definition} ${op.id} speed ${op.speed}`);
    return op;
  }
  submit(input: OperationInput) {
    const op = this.beginOperation(input);
    try {
      return this.sealOperation(op.id);
    } catch (error) {
      this.cancelOperation(op.id);
      throw error;
    }
  }
  cancelOperation(id: string) {
    const op = this.#operationsStore.get(id);
    if (!op) {
      return;
    }
    if (op.state === 'completed' || op.state === 'cancelled') {
      return;
    }
    const prior = op.state,
      queued = prior === 'ready' || prior === 'suspended';
    this.recordUndo(() => {
      this.#operationsStore.set(op.id, op);
      op.state = prior;
      if (prior === 'setup') {
        this.setupCount++;
      } else if (queued) {
        this.ready.push(op);
      }
    });
    if (op.state === 'setup') {
      this.setupCount--;
    } else {
      this.ready.remove(op);
    }
    op.state = 'cancelled';
    this.trace(`Cancelled ${op.id}`);
    if (!this.options.retainCompletedOperations) {
      this.#operationsStore.delete(op.id);
    }
  }
  /** Change queued Speed/payload with heap repair. Use this instead of directly mutating queued priority fields. */
  reviseOperation(id: string, patch: { speed?: number; payload?: Record<string, Json> }): void {
    if (!this.transactionDepth && !this.committing) {
      this.transaction(() => this.reviseOperation(id, patch));
      return;
    }
    const op = this.#operationsStore.get(id);
    if (!op || !['setup', 'ready', 'suspended', 'waiting', 'failed'].includes(op.state)) {
      throw Error(`Operation cannot be revised: ${id}`);
    }
    if (this.running) {
      throw Error('Cannot revise a queued operation during scheduler execution');
    }
    const speed = patch.speed ?? op.speed;
    if (!isNumber(speed)) {
      throw Error('Revised Speed must be finite');
    }
    const payload = { ...op.payload, ...structuredClone(patch.payload ?? {}) };
    validatePayload(
      payload,
      op.state === 'setup' ? undefined : this.#definitionsStore.get(op.definition)?.payloadSchema
    );
    const priorSpeed = op.speed,
      priorPayload = op.payload;
    const queued = op.state === 'ready' || op.state === 'suspended';
    // Payload edits do not disturb the queue unless a configured ordering
    // field changes. Default Speed/sequence ordering only repairs on Speed.
    const priorityChanged = this.queueOrder.some(rule =>
      rule.key === 'speed'
        ? !Object.is(priorSpeed, speed)
        : rule.key === 'payload'
          ? !Object.is(priorPayload[rule.field!], payload[rule.field!])
          : false
    );
    this.recordUndo(() => {
      if (queued && priorityChanged) {
        this.ready.remove(op);
      }
      op.speed = priorSpeed;
      op.payload = priorPayload;
      if (queued && priorityChanged) {
        this.ready.push(op);
      }
    });
    if (queued && priorityChanged) {
      this.ready.remove(op);
    }
    op.speed = speed;
    op.payload = payload;
    if (queued && priorityChanged) {
      this.ready.push(op);
    }
  }
  /** Evaluate one data-defined effect (no user code execution or eval). */
  private effects(op: Operation, owner: string, effects: readonly Effect[]): void {
    const ctx = { op, self: owner };
    for (let i = 0; i < effects.length; i++) {
      const step = effects[i];
      switch (step.kind) {
        case 'payloadSet': {
          const value = this.#evalInternal(step.value, ctx);
          if (value === undefined) {
            throw Error(`Missing operation payload value: ${step.key}`);
          }
          const had = Object.hasOwn(op.payload, step.key),
            previous = had ? structuredClone(op.payload[step.key]) : undefined;
          this.recordUndo(() => {
            if (had) {
              op.payload[step.key] = previous!;
            } else {
              delete op.payload[step.key];
            }
          });
          op.payload[step.key] = structuredClone(value);
          break;
        }
        case 'fieldSet': {
          const key = text(this.#evalInternal(step.path, ctx)),
            value = this.#evalInternal(step.value, ctx);
          if (value === undefined) {
            throw Error('FieldSet produced undefined');
          }
          this.set(key, value, op.id);
          break;
        }
        case 'fieldAdd': {
          const key = text(this.#evalInternal(step.path, ctx)),
            v = number(this.#evalInternal(step.value, ctx));
          this.set(key, number(this.#readInternal(key)) + v, op.id);
          break;
        }
        case 'activate':
          this.activate(text(this.#evalInternal(step.property, ctx)), step.active, step.reason);
          break;
        case 'submit': {
          const payload: Record<string, Json> = {};
          for (const [key, value] of Object.entries(step.payload)) {
            const result = this.#evalInternal(value, ctx);
            if (result === undefined) {
              throw Error(`Missing child payload: ${key}`);
            }
            payload[key] = result;
          }
          this.submit({
            definition: step.definition,
            source: text(this.#evalInternal(step.source, ctx)),
            target: text(this.#evalInternal(step.target, ctx)),
            speed: number(this.#evalInternal(step.speed, ctx)),
            payload
          });
          break;
        }
        case 'decision': {
          if (!step.choices.length) {
            throw Error('Decision has no choices');
          }
          op.waiting = {
            prompt: step.prompt,
            choices: Object.freeze([...step.choices]),
            effects: step.onChoice,
            handlerOwner: owner,
            remaining: effects.slice(i + 1)
          };
          op.state = 'waiting';
          this.trace(`${op.id} waiting: ${step.prompt}`);
          return;
        }
        case 'submitTargets':
          throw Error('Multi-target submissions require the Encounter scheduler');
        case 'applyCondition': {
          const id = text(this.#evalInternal(step.id, ctx)),
            source = step.source ? text(this.#evalInternal(step.source, ctx)) : op.id;
          this.applyCondition({ id, source, definition: step.definition });
          break;
        }
        case 'tickConditions': {
          this.advanceConditions(text(this.#evalInternal(step.event, ctx)));
          break;
        }
        case 'cancel':
          op.state = 'cancelled';
          return;
      }
    }
  }
  /** Returns the next runnable operation, without scanning or sorting the operation history. */
  private nextReady() {
    while (this.ready.size) {
      const op = this.ready.pop()!;
      if (op.state === 'ready' || op.state === 'suspended') {
        return op;
      }
    }
    return undefined;
  }
  /** Continue an operation through consecutive handlers without needless heap churn.
   * Reconsider priorities immediately when a handler submits a new operation. */
  run(maxSteps = 10000): RunResult {
    if (this.encounterOperationDispatcher) {
      throw Error('Attached character uses Encounter.run(), not Engine.run()');
    }
    if (this.running) {
      throw Error('Scheduler reentry');
    }
    if (this.setupCount) {
      return { status: 'setup', steps: 0 };
    }
    this.running = true;
    let steps = 0;
    try {
      while (steps < maxSteps) {
        if (this.setupCount) {
          return { status: 'setup', steps };
        }
        const op = this.nextReady();
        if (!op) {
          const waiting = [...this.#operationsStore.values()].find(o => o.state === 'waiting');
          return { status: waiting ? 'waiting' : 'idle', operation: waiting, steps };
        }
        op.state = 'executing';
        const def = this.#definitionsStore.get(op.definition);
        if (!def) {
          op.state = 'failed';
          return {
            status: 'error',
            operation: op,
            steps,
            error: `Definition unavailable: ${op.definition}`
          };
        }
        let preempt = false;
        while (steps < maxSteps && op.state === 'executing' && !preempt) {
          if (this.setupCount) {
            op.state = 'suspended';
            this.ready.push(op);
            return { status: 'setup', steps };
          }
          const checkpoint = {
            triggerIndex: op.triggerIndex,
            handlerIndex: op.handlerIndex,
            plan: op.plan,
            applied: op.applied,
            waiting: op.waiting,
            sequence: this.opSequence
          };
          try {
            if (op.triggerIndex < def.triggers.length) {
              const trigger = def.triggers[op.triggerIndex];
              if (!op.plan) {
                const targetId =
                  trigger.on === 'target'
                    ? op.target
                    : trigger.on === 'source'
                      ? op.source
                      : trigger.on;
                // The target owns this immutable group list; the operation keeps only a cursor/reference.
                op.plan = trigger.group
                  ? (this.#groupsStore.get(targetId)?.get(trigger.group) ?? [])
                  : (this.directHandlers.get(targetId)?.get(trigger.property!) ?? []);
                op.handlerIndex = 0;
              }
              if (op.handlerIndex < op.plan.length) {
                const id = op.plan[op.handlerIndex++],
                  h = this.#handlersStore.get(id);
                if (
                  h &&
                  this.active(h.owner) &&
                  (!h.when || Boolean(this.#evalInternal(h.when, { op, self: h.owner })))
                ) {
                  this.transaction(() => this.effects(op, h.owner, h.effects));
                }
              } else {
                op.triggerIndex++;
                op.handlerIndex = 0;
                op.plan = undefined;
              }
            } else if (!op.applied) {
              this.transaction(() => this.effects(op, op.source, def.apply));
              op.applied = true;
            } else {
              op.state = 'completed';
              this.trace(`Completed ${op.definition} ${op.id}`);
              if (!this.options.retainCompletedOperations) {
                this.#operationsStore.delete(op.id);
              }
            }
            steps++;
          } catch (error) {
            op.triggerIndex = checkpoint.triggerIndex;
            op.handlerIndex = checkpoint.handlerIndex;
            op.plan = checkpoint.plan;
            op.applied = checkpoint.applied;
            op.waiting = checkpoint.waiting;
            op.state = 'failed';
            const message = String(error);
            this.#diagnosticStore.push({ code: 'operation_failed', message, property: op.id });
            this.trace(`Failed ${op.definition} ${op.id}: ${message}`);
            return { status: 'error', operation: op, steps, error: message };
          }
          if ((op.state as string) === 'waiting') {
            return { status: 'waiting', operation: op, steps };
          }
          if ((op.state as string) === 'cancelled') {
            this.trace(`Cancelled ${op.id}`);
            if (!this.options.retainCompletedOperations) {
              this.#operationsStore.delete(op.id);
            }
            break;
          }
          // The heap is already priority-ordered when a child is queued. Only
          // interrupt if a new operation actually outranks this one. A slower
          // reaction waits; an equal-Speed child loses the creation-order tie.
          // Do not pop/reinsert the active operation just to check priority.
          if (this.opSequence !== checkpoint.sequence) {
            const next = this.ready.peek();
            if (next && this.above(next, op)) {
              preempt = true;
            }
          }
        }
        if ((op.state as string) === 'executing') {
          op.state = 'suspended';
          this.ready.push(op);
        }
      }
      return { status: 'limit', steps };
    } finally {
      this.running = false;
    }
  }
  /** Keep a failed operation inspectable, and allow retry after correcting its inputs. */
  retryOperation(id: string) {
    const op = this.#operationsStore.get(id);
    if (!op || op.state !== 'failed') {
      throw Error(`Not a failed operation: ${id}`);
    }
    op.state = 'suspended';
    this.ready.push(op);
  }
  /** A choice does not give the child automatic priority. It re-enters the same Speed queue. */
  decide(operationId: string, choice: string) {
    const op = this.#operationsStore.get(operationId);
    if (!op || op.state !== 'waiting' || !op.waiting) {
      throw Error(`Operation ${operationId} is not awaiting input`);
    }
    const waiting = op.waiting;
    if (!waiting.choices.includes(choice)) {
      throw Error(`Invalid choice ${choice}`);
    }

    try {
      this.transaction(() => {
        op.waiting = undefined;
        op.state = 'executing';
        this.effects(op, waiting.handlerOwner, waiting.effects[choice] ?? []);
        if ((op.state as string) === 'waiting') {
          op.waiting!.remaining.push(...waiting.remaining);
          return;
        }
        if ((op.state as string) !== 'cancelled') {
          this.effects(op, waiting.handlerOwner, waiting.remaining);
        }
      });
    } catch (error) {
      op.waiting = waiting;
      op.state = 'waiting';
      throw error;
    }
    if ((op.state as string) === 'executing') {
      op.state = 'suspended';
      this.ready.push(op);
    }
    if ((op.state as string) === 'cancelled' && !this.options.retainCompletedOperations) {
      this.#operationsStore.delete(op.id);
    }
  }
  /** Character data and character-side runtime rules, but no layout or ephemeral operations. */
  // -- Persistence and compatible snapshot restoration --
  exportCharacter() {
    return {
      version: 1,
      properties: [...this.#propertiesStore.values()].map(p => ({
        id: p.id,
        name: p.name,
        parent: p.parent,
        owner: p.owner,
        definitionId: p.definitionId,
        enabled: p.enabled,
        fields: structuredClone(p.fields),
        metadata: { ...p.metadata },
        suppressions: [...p.suppressions].filter(
          r => r !== 'dependency_cycle' && !r.startsWith('condition:')
        )
      })),
      modifiers: [...this.#modifiersStore.values()]
        .filter(m => !m.id.startsWith('@condition:'))
        .map(m => structuredClone(m)),
      events: [...this.#eventsStore.values()].map(e => structuredClone(e)),
      eventHandlers: [...this.#eventHandlersStore.values()].map(h => structuredClone(h)),
      handlers: [...this.#handlersStore.values()]
        .filter(h => !h.id.startsWith('@condition:'))
        .map(({ registration, ...handler }) => structuredClone(handler)),
      choices: [...this.#choicesStore.values()].map(c => structuredClone(c)),
      merging: this.merging.snapshot()
    };
  }
  /** Restore a character into a fresh instance. Shared library/operation definitions load separately. */
  static fromCharacter(
    snapshot: ReturnType<Engine['exportCharacter']>,
    options: EngineOptions = {}
  ): Engine {
    validateSnapshotInput(snapshot, 'Character snapshot');
    if (!snapshot || !Array.isArray(snapshot.properties) || snapshot.properties.length > 100000) {
      throw Error('Invalid character property records');
    }
    if (snapshot.version !== 1) {
      throw Error(`Unsupported character snapshot version ${snapshot.version}`);
    }
    const engine = new Engine(options);
    engine.addMany(snapshot.properties.map(({ suppressions, ...rest }) => rest));
    for (const record of snapshot.properties) {
      for (const reason of record.suppressions ?? []) {
        engine.activate(record.id, false, reason);
      }
    }
    for (const modifier of snapshot.modifiers ?? []) {
      engine.addModifier(modifier);
    }
    for (const event of snapshot.events ?? []) {
      engine.registerEvent(event);
    }
    for (const handler of snapshot.eventHandlers ?? []) {
      engine.registerEventHandler(handler);
    }
    for (const handler of snapshot.handlers ?? []) {
      engine.registerHandler(handler);
    }
    for (const choice of snapshot.choices ?? []) {
      engine.registerChoice(choice);
    }
    if (snapshot.merging) {
      engine.transaction(() => {
        for (const group of snapshot.merging.groups) {
          engine.mergeOutputs.add(group.output);
        }
        engine.merging.restore(snapshot.merging);
        for (const c of snapshot.merging.conditions) {
          if (c.active) {
            engine.installConditionEffects(c.id, c.definition);
          }
        }
      });
    }
    return engine;
  }
  /** Save the execution cursor, pending decisions and runnable queue WITHOUT copying property state. */
  exportSession(): SessionSnapshot {
    if (this.running || this.transactionDepth || this.committing) {
      throw Error('Cannot save an executing or uncommitted game');
    }
    return {
      version: 1,
      opSequence: this.opSequence,
      queueOrder: structuredClone(this.queueOrder) as QueueOrderRule[],
      eventCounters: Object.fromEntries(
        [...this.eventCounters].map(([id, state]) => [id, { ...state }])
      ),
      operations: [...this.#operationsStore.values()]
        .filter(op => op.state !== 'completed' && op.state !== 'cancelled')
        .map(op => ({ ...structuredClone(op), plan: op.plan ? [...op.plan] : undefined }))
    };
  }
  /** Validate the whole snapshot BEFORE changing the engine; refuse changed rule registrations. */
  restoreSession(snapshot: SessionSnapshot): void {
    validateSnapshotInput(snapshot, 'Engine session snapshot');
    if (
      this.running ||
      this.transactionDepth ||
      this.committing ||
      this.#operationsStore.size ||
      this.ready.size
    ) {
      throw Error('Restore requires an idle engine with no existing operations');
    }
    if (
      !snapshot ||
      snapshot.version !== 1 ||
      !Number.isSafeInteger(snapshot.opSequence) ||
      snapshot.opSequence < 0
    ) {
      throw Error('Unsupported or malformed session snapshot');
    }
    if (JSON.stringify(snapshot.queueOrder) !== JSON.stringify(this.queueOrder)) {
      throw Error('Session scheduler policy does not match engine');
    }
    const counterEntries = Object.entries(snapshot.eventCounters ?? {});
    if (counterEntries.length !== this.eventCounters.size) {
      throw Error('Session event definitions do not match engine');
    }
    for (const [id, c] of counterEntries) {
      if (
        !this.eventCounters.has(id) ||
        !c ||
        !Number.isSafeInteger(c.count) ||
        c.count < 0 ||
        !Number.isFinite(c.total) ||
        c.total < 0 ||
        typeof c.armed !== 'boolean'
      ) {
        throw Error(`Invalid event counter ${id}`);
      }
    }
    if (!Array.isArray(snapshot.operations)) {
      throw Error('Session operations must be an array');
    }
    const ids = new Set<string>(),
      sequences = new Set<number>();
    let maxSequence = 0;
    const validStates = new Set(['setup', 'ready', 'suspended', 'waiting', 'failed']);
    const prepared: Operation[] = [];
    for (const raw of snapshot.operations) {
      if (
        !raw ||
        typeof raw !== 'object' ||
        typeof raw.id !== 'string' ||
        !raw.id ||
        ids.has(raw.id) ||
        !Number.isSafeInteger(raw.sequence) ||
        raw.sequence <= 0 ||
        sequences.has(raw.sequence) ||
        !Number.isFinite(raw.speed) ||
        !validStates.has(raw.state) ||
        !Number.isSafeInteger(raw.triggerIndex) ||
        !Number.isSafeInteger(raw.handlerIndex)
      ) {
        throw Error('Invalid operation in session');
      }
      ids.add(raw.id);
      sequences.add(raw.sequence);
      maxSequence = Math.max(maxSequence, raw.sequence);
      const def = this.#definitionsStore.get(raw.definition);
      if (!def) {
        throw Error(`Unknown session operation definition: ${raw.definition}`);
      }
      validatePayload(raw.payload, raw.state === 'setup' ? undefined : def.payloadSchema);
      if (
        raw.triggerIndex < 0 ||
        raw.triggerIndex > def.triggers.length ||
        raw.handlerIndex < 0 ||
        (raw.triggerIndex === def.triggers.length && raw.handlerIndex !== 0)
      ) {
        throw Error('Invalid session execution cursor');
      }
      if (raw.state === 'waiting') {
        const w = raw.waiting;
        if (
          !w ||
          typeof w.prompt !== 'string' ||
          !Array.isArray(w.choices) ||
          !w.choices.every(c => typeof c === 'string' && c.length > 0) ||
          !w.choices.every(c => Array.isArray(w.effects?.[c]))
        ) {
          throw Error('Invalid pending player decision');
        }
        for (const effects of Object.values(w.effects)) {
          validateEffects(effects);
        }
        validateEffects(w.remaining);
      } else if (raw.waiting) {
        throw Error('Unexpected decision on a nonwaiting operation');
      }
      if (raw.plan !== undefined) {
        if (
          raw.triggerIndex >= def.triggers.length ||
          !Array.isArray(raw.plan) ||
          !raw.plan.every(id => typeof id === 'string') ||
          raw.handlerIndex > raw.plan.length
        ) {
          throw Error('Invalid session handler cursor');
        }
        const trigger = def.triggers[raw.triggerIndex];
        const owner =
          trigger.on === 'target' ? raw.target : trigger.on === 'source' ? raw.source : trigger.on;
        const current = trigger.group
          ? (this.#groupsStore.get(owner)?.get(trigger.group) ?? [])
          : (this.directHandlers.get(owner)?.get(trigger.property!) ?? []);
        if (raw.plan.length !== current.length || raw.plan.some((id, i) => id !== current[i])) {
          throw Error('Session handler plan changed; refusing unsafe resume');
        }
      } else if (raw.handlerIndex !== 0) {
        throw Error('Session handler cursor needs a plan');
      }
      const copy = structuredClone(raw) as Operation;
      if (copy.plan) {
        copy.plan = Object.freeze([...copy.plan]);
      }
      prepared.push(copy);
    }
    if (maxSequence > snapshot.opSequence) {
      throw Error('Session sequence counter is behind operation IDs');
    }
    // No mutations above this point. A valid snapshot is restored as one logical operation.
    this.opSequence = snapshot.opSequence;
    for (const [id, state] of counterEntries) {
      this.eventCounters.set(id, { ...state });
    }
    for (const op of prepared) {
      this.#operationsStore.set(op.id, op);
      if (op.state === 'setup') {
        this.setupCount++;
      } else if (op.state === 'ready' || op.state === 'suspended') {
        this.ready.push(op);
      }
    }
  }
  /** Portable game snapshot. A sheet layout stays a separate presentation artifact. */
  exportGame() {
    return {
      version: 1 as const,
      character: this.exportCharacter(),
      definitions: {
        library: this.library.exportDefinitions(),
        operations: [...this.#definitionsStore.values()].map(x => structuredClone(x))
      },
      session: this.exportSession()
    };
  }
  static fromGame(snapshot: ReturnType<Engine['exportGame']>): Engine {
    validateSnapshotInput(snapshot, 'Game snapshot');
    if (!snapshot || snapshot.version !== 1) {
      throw Error('Unsupported game snapshot version');
    }
    if (
      !snapshot.definitions ||
      !Array.isArray(snapshot.definitions.library) ||
      !Array.isArray(snapshot.definitions.operations) ||
      !snapshot.session ||
      !snapshot.character
    ) {
      throw Error('Malformed game snapshot');
    }
    const engine = Engine.fromCharacter(snapshot.character, {
      queueOrder: snapshot.session.queueOrder
    });
    for (const definition of snapshot.definitions.library) {
      engine.library.add(definition);
    }
    for (const definition of snapshot.definitions.operations) {
      engine.registerOperationDefinition(definition);
    }
    engine.restoreSession(snapshot.session);
    return engine;
  }
}
