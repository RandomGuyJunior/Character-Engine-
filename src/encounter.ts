/** A shared, data-driven action scheduler spanning independent character Engines.
 * Character groups select candidates; response groups belong to each target Engine.
 * Neither character state nor UI layouts are duplicated into operations or groups.
 */
import { Engine } from './engine.js';
import type { QueueOrderRule } from './engine.js';
import { BinaryHeap } from './heap.js';
import {
  validateEffects,
  validatePayload,
  validateExpr,
  validateSnapshotInput
} from './validate.js';
import type {
  Expr,
  Effect,
  Json,
  FieldType,
  Operation,
  OperationInput,
  HandlerRuntime
} from './types.js';

const isRecord = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const name = (x: unknown, label: string): string => {
  if (typeof x !== 'string' || !x) {
    throw Error(`Invalid ${label}`);
  }
  return x;
};
const numeric = (x: unknown, label: string): number => {
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    throw Error(`Invalid ${label}: expected a finite number`);
  }
  return x;
};
const actorKey = '@character';
export type TargetSlot = {
  id: string;
  min: number;
  max: number;
  group?: string;
  excludeSource?: boolean;
};
export type EncounterStage = {
  slot: string;
  group?: string;
  property?: string;
  targetKey?: string;
  effects?: Effect[];
};
export type EncounterAction = {
  id: string;
  targets: TargetSlot[];
  stages: EncounterStage[];
  /** Default sequential: each effect step commits independently.
   * Atomic: all targets/stages succeed or fail together, without scheduling pauses.
   */
  transaction?: 'sequential' | 'atomic';
  /** Same character may occupy different named roles, when explicitly permitted. */
  allowSharedTargets?: boolean;
  /** Default: target eligibility is validated when the action is submitted, not again mid-resolution. */
  targetValidation?: 'on-submit' | 'per-step';
  payloadSchema?: Record<string, FieldType>;
  /** Optional scheduler eligibility predicate over source/selected target/payload. */
  queueWhen?: Expr;
};
export type EncounterInput = {
  definition: string;
  source: string;
  targets: Record<string, string[]>;
  speed: number;
  payload: Record<string, Json>;
  id?: string;
};
export type EncounterDecision = {
  prompt: string;
  choices: string[];
  effects: Record<string, Effect[]>;
  remaining: Effect[];
  owner: string;
  actorId: string;
};
export type EncounterOperation = {
  id: string;
  definition: string;
  sequence: number;
  source: string;
  targets: Record<string, string[]>;
  speed: number;
  payload: Record<string, Json>;
  parentId?: string;
  depth?: number;
  state:
    | 'setup'
    | 'ready'
    | 'suspended'
    | 'executing'
    | 'waiting'
    | 'completed'
    | 'cancelled'
    | 'failed';
  stageIndex: number;
  targetIndex: number;
  handlerIndex: number;
  plan?: readonly string[];
  applied?: boolean;
  waiting?: EncounterDecision;
};
export type EncounterResult = {
  status: 'idle' | 'setup' | 'waiting' | 'blocked' | 'limit' | 'error';
  steps: number;
  operation?: EncounterOperation;
  error?: string;
};
export type EncounterSnapshot = {
  version: 1;
  id: string;
  roster: string[];
  groups: Record<string, string[]>;
  queueOrder: QueueOrderRule[];
  actionSignatures: Record<string, string>;
  opSequence: number;
  operations: Array<Omit<EncounterOperation, 'plan'> & { plan?: string[] }>;
  queueFilters?: QueueFilter[];
  waitingPolicy?: 'halt' | 'continue';
  maxOperationDepth?: number;
  maxAtomicWork?: number;
};
export type QueueFilter = { id: string; when: Expr };
export type EncounterOptions = {
  retainCompletedOperations?: boolean;
  maxLog?: number;
  queueOrder?: readonly QueueOrderRule[];
  maxPendingOperations?: number;
  queueFilters?: readonly QueueFilter[];
  /** Halt the scheduler for input or continue resolving unrelated operations. */
  waitingPolicy?: 'halt' | 'continue';
  /** Maximum nested operation ancestry; root operations have depth 0. */
  maxOperationDepth?: number;
  /** Upper bound on targets and effects resolved by one atomic action. */
  maxAtomicWork?: number;
};

// Compact non-cryptographic rule fingerprint: stored sessions refer to shared definitions.
function ruleFingerprint(rule: EncounterAction): string {
  const s = JSON.stringify(rule);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    hash ^= BigInt(s.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `fnv64:${hash.toString(16).padStart(16, '0')}`;
}

function assertAtomicEffects(effects: readonly Effect[]): void {
  for (const effect of effects) {
    if (['decision', 'submit', 'submitTargets', 'cancel'].includes(effect.kind)) {
      throw Error('Atomic action cannot contain scheduler control effect: ' + effect.kind);
    }
  }
}
function validateAction(def: EncounterAction) {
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
/** Registry and one Speed queue for all actors in the encounter. Does not own character properties. */
export class Encounter {
  readonly #characterStore = new Map<string, Engine>();
  /** Read-only inspection copy; use Encounter commands to change membership or queues. */
  get characters(): Map<string, Engine> {
    return new Map(this.#characterStore);
  }
  readonly #groupStore = new Map<string, Set<string>>();
  /** Read-only inspection copy; use Encounter commands to change membership or queues. */
  get groups(): Map<string, Set<string>> {
    return structuredClone(this.#groupStore);
  }
  readonly #actionStore = new Map<string, EncounterAction>();
  /** Read-only inspection copy; use Encounter commands to change membership or queues. */
  get actions(): Map<string, EncounterAction> {
    return structuredClone(this.#actionStore);
  }
  readonly #operationStore = new Map<string, EncounterOperation>();
  /** Read-only inspection copy; use Encounter commands to change membership or queues. */
  get operations(): Map<string, EncounterOperation> {
    return structuredClone(this.#operationStore);
  }
  readonly #logStore: string[] = [];
  get log(): string[] {
    return [...this.#logStore];
  }
  private readonly queue: BinaryHeap<EncounterOperation>;
  private readonly order: readonly QueueOrderRule[];
  private readonly keepCompleted: boolean;
  private readonly maxLog: number;
  private readonly maxPending: number;
  private readonly waitingPolicy: 'halt' | 'continue';
  private readonly maxOperationDepth: number;
  private readonly maxAtomicWork: number;
  private executingCause?: EncounterOperation;
  private readonly queueFilters = new Map<string, Expr>();
  private sequence = 0;
  // Incremented by committed character changes, only needed when queued
  // eligibility predicates can change. Ordinary handler boundaries do not scan.
  private eligibilityRevision = 0;
  private readonly detachEligibility = new Map<string, () => void>();
  private setupCount = 0;
  private liveCount = 0;
  private running = false;
  /** One operation submission bridge per character, detached on removal. */
  private readonly detachCharacterQueue = new Map<string, () => void>();
  /** Translate a character-owned event's one-target command into an Encounter action.
   * The source and destination are actor IDs, never implicit property IDs.
   * The Encounter owns the only execution queue while actors are attached.
   */
  submitFromCharacter(actorId: string, input: OperationInput): EncounterOperation {
    this.actor(actorId);
    if (input.source !== actorId) {
      throw Error('Character-originated operation source must match its actor ID');
    }
    const action = this.action(input.definition);
    if (action.targets.length !== 1) {
      throw Error(
        'Character operation command requires one target slot; use Encounter.submit for multi-target actions'
      );
    }
    const slot = action.targets[0];
    if (slot.min !== 1 || slot.max !== 1) {
      throw Error('Character operation command requires exactly one target');
    }
    return this.submit({
      definition: input.definition,
      source: actorId,
      targets: { [slot.id]: [input.target] },
      speed: input.speed,
      payload: input.payload,
      id: input.id
    });
  }
  constructor(
    readonly id: string,
    options: EncounterOptions = {}
  ) {
    name(id, 'encounter ID');
    this.order = structuredClone(
      options.queueOrder ?? [
        { key: 'speed', direction: 'desc' },
        { key: 'sequence', direction: 'asc' }
      ]
    );
    if (!this.order.length) {
      throw Error('Encounter requires queue ordering');
    }
    for (const rule of this.order) {
      if (
        !['speed', 'sequence', 'payload'].includes(rule.key) ||
        !['asc', 'desc'].includes(rule.direction) ||
        (rule.key === 'payload' && !rule.field)
      ) {
        throw Error('Invalid encounter queue rule');
      }
    }
    this.queue = new BinaryHeap((a, b) => this.above(a, b));
    this.keepCompleted = options.retainCompletedOperations ?? false;
    this.maxLog = options.maxLog ?? 1000;
    this.maxPending = options.maxPendingOperations ?? 10000;
    this.waitingPolicy = options.waitingPolicy ?? 'halt';
    this.maxOperationDepth = options.maxOperationDepth ?? 64;
    this.maxAtomicWork = options.maxAtomicWork ?? 10000;
    if (!Number.isSafeInteger(this.maxAtomicWork) || this.maxAtomicWork < 1) {
      throw Error('Invalid atomic work limit');
    }
    if (!Number.isSafeInteger(this.maxOperationDepth) || this.maxOperationDepth < 0) {
      throw Error('Invalid maximum operation ancestry depth');
    }
    if (!['halt', 'continue'].includes(this.waitingPolicy)) {
      throw Error('Invalid encounter waiting policy');
    }
    for (const filter of options.queueFilters ?? []) {
      this.registerQueueFilter(filter);
    }
    if (!Number.isSafeInteger(this.maxPending) || this.maxPending < 1) {
      throw Error('Invalid pending operation limit');
    }
  }
  /** Queue-wide, data-defined eligibility rules independent of priority ordering. */
  registerQueueFilter(spec: QueueFilter): void {
    if (this.running) {
      throw Error('Cannot edit queue filters during execution');
    }
    name(spec.id, 'queue filter ID');
    if (this.queueFilters.has(spec.id)) {
      throw Error('Duplicate queue filter ' + spec.id);
    }
    validateExpr(spec.when);
    this.queueFilters.set(spec.id, structuredClone(spec.when));
  }
  unregisterQueueFilter(id: string): void {
    if (this.running) {
      throw Error('Cannot edit queue filters during execution');
    }
    this.queueFilters.delete(id);
  }
  listQueueFilters(): QueueFilter[] {
    return [...this.queueFilters].map(([id, when]) => ({ id, when: structuredClone(when) }));
  }
  private trace(value: string) {
    if (this.maxLog === 0) {
      return;
    }
    this.#logStore.push(value);
    if (this.#logStore.length > this.maxLog) {
      this.#logStore.splice(0, this.#logStore.length - this.maxLog);
    }
  }
  private above(a: EncounterOperation, b: EncounterOperation) {
    for (const rule of this.order) {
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
      if (x === null || x === undefined) {
        return false;
      }
      if (y === null || y === undefined) {
        return true;
      }
      const cmp =
        typeof x === 'number' && typeof y === 'number'
          ? x < y
            ? -1
            : 1
          : String(x) < String(y)
            ? -1
            : 1;
      return rule.direction === 'desc' ? cmp > 0 : cmp < 0;
    }
    return a.sequence < b.sequence;
  }
  addCharacter(id: string, engine: Engine) {
    name(id, 'character ID');
    if (this.#characterStore.has(id)) {
      throw Error(`Duplicate character ${id}`);
    }
    if ([...this.#characterStore.values()].includes(engine)) {
      throw Error('An Engine can belong to only one actor in an Encounter');
    }
    // Binding is strict: actor events and direct commands must not create local queued work.
    const detach = engine.attachOperationQueue(input => {
      const op = this.submitFromCharacter(id, input);
      return () => this.cancel(op.id);
    });
    this.#characterStore.set(id, engine);
    this.detachCharacterQueue.set(id, detach);
    this.detachEligibility.set(
      id,
      engine.subscribeChanges(changes => {
        if (changes.length) {
          this.eligibilityRevision++;
        }
      })
    );
  }
  removeCharacter(id: string) {
    if (
      [...this.#operationStore.values()].some(
        o =>
          !['completed', 'cancelled'].includes(o.state) &&
          (o.source === id || Object.values(o.targets).some(ids => ids.includes(id)))
      )
    ) {
      throw Error(`Cannot remove character ${id} during a pending operation`);
    }
    const detach = this.detachCharacterQueue.get(id);
    detach?.();
    this.detachCharacterQueue.delete(id);
    this.detachEligibility.get(id)?.();
    this.detachEligibility.delete(id);
    this.#characterStore.delete(id);
    for (const members of this.#groupStore.values()) {
      members.delete(id);
    }
  }
  join(group: string, actor: string) {
    name(group, 'group ID');
    this.actor(actor);
    let members = this.#groupStore.get(group);
    if (!members) {
      this.#groupStore.set(group, (members = new Set()));
    }
    members.add(actor);
  }
  leave(group: string, actor: string) {
    this.#groupStore.get(group)?.delete(actor);
  }
  members(group: string): string[] {
    return [...(this.#groupStore.get(group) ?? [])];
  }
  actor(id: string): Engine {
    const engine = this.#characterStore.get(id);
    if (!engine) {
      throw Error(`Character not in encounter: ${id}`);
    }
    return engine;
  }
  hasCharacter(id: string): boolean {
    return this.#characterStore.has(id);
  }
  get participantCount(): number {
    return this.#characterStore.size;
  }
  hasUnfinishedOperations(): boolean {
    for (const op of this.#operationStore.values()) {
      if (!['completed', 'cancelled'].includes(op.state)) {
        return true;
      }
    }
    return false;
  }
  registerAction(input: EncounterAction) {
    validateAction(input);
    if (this.#actionStore.has(input.id)) {
      throw Error(`Duplicate action definition ${input.id}`);
    }
    this.#actionStore.set(input.id, structuredClone(input));
  }
  /** Change a rule only when no queued/active operation refers to it.
   * Direct editing of an inspected action snapshot cannot modify the scheduler.
   */
  replaceAction(input: EncounterAction): void {
    validateAction(input);
    if (this.running) {
      throw Error('Cannot replace action while Encounter is executing');
    }
    if (!this.#actionStore.has(input.id)) {
      throw Error('Unknown encounter action ' + input.id);
    }
    for (const op of this.#operationStore.values()) {
      if (op.definition === input.id && !['completed', 'cancelled'].includes(op.state)) {
        throw Error('Cannot replace action while operations depend on it');
      }
    }
    this.#actionStore.set(input.id, structuredClone(input));
  }
  eligible(actionId: string, slotId: string, source: string): string[] {
    const action = this.action(actionId);
    this.actor(source);
    const slot = action.targets.find(s => s.id === slotId);
    if (!slot) {
      throw Error(`Unknown target slot ${slotId}`);
    }
    const candidates = slot.group ? this.members(slot.group) : [...this.#characterStore.keys()];
    return candidates.filter(
      id => this.#characterStore.has(id) && (!slot.excludeSource || id !== source)
    );
  }
  /** Indexed group membership validation. Called again per step only when configured. */
  validateTargets(action: EncounterAction, source: string, targets: Record<string, string[]>) {
    this.actor(source);
    if (!isRecord(targets)) {
      throw Error('Target selections must be an object');
    }
    const declared = new Set(action.targets.map(s => s.id));
    for (const key of Object.keys(targets)) {
      if (!declared.has(key)) {
        throw Error(`Unknown target selection: ${key}`);
      }
    }
    const overall = new Set<string>();
    for (const slot of action.targets) {
      const entries = targets[slot.id] ?? [];
      if (!Array.isArray(entries) || entries.length < slot.min || entries.length > slot.max) {
        throw Error(`Invalid target count for ${slot.id}`);
      }
      const within = new Set<string>();
      for (const id of entries) {
        name(id, 'target character ID');
        this.actor(id);
        if (within.has(id)) {
          throw Error(`Duplicate target in slot ${slot.id}: ${id}`);
        }
        within.add(id);
        if (slot.excludeSource && id === source) {
          throw Error(`Source not eligible for slot ${slot.id}`);
        }
        if (slot.group && !this.#groupStore.get(slot.group)?.has(id)) {
          throw Error(`Target ${id} is not in group ${slot.group}`);
        }
        if (!action.allowSharedTargets && overall.has(id)) {
          throw Error(`Character ${id} is selected in multiple slots`);
        }
        overall.add(id);
      }
    }
  }
  private action(id: string) {
    const action = this.#actionStore.get(id);
    if (!action) {
      throw Error(`Unknown encounter action: ${id}`);
    }
    return action;
  }
  begin(input: EncounterInput): EncounterOperation {
    this.action(input.definition);
    this.actor(input.source);
    numeric(input.speed, 'Speed');
    validatePayload(input.payload);
    if (this.liveCount >= this.maxPending) {
      throw Error('Encounter pending operation limit reached');
    }
    // A nested operation remembers its causal origin without depending on a retained parent object.
    const parent = this.executingCause,
      depth = (parent?.depth ?? -1) + 1;
    if (depth > this.maxOperationDepth) {
      throw Error(
        `Operation ancestry depth limit exceeded: ${parent?.id ?? 'root'} at depth ${depth}`
      );
    }
    // Partial setup can fill required targets and payload before seal().
    const sequence = this.sequence + 1,
      id = input.id ?? `enc_op_${sequence}`;
    if (this.#operationStore.has(id)) {
      throw Error(`Duplicate encounter operation ${id}`);
    }
    this.sequence = sequence;
    const op: EncounterOperation = {
      id,
      definition: input.definition,
      sequence,
      source: input.source,
      targets: structuredClone(input.targets),
      speed: input.speed,
      payload: structuredClone(input.payload),
      parentId: parent?.id,
      depth,
      state: 'setup',
      stageIndex: 0,
      targetIndex: 0,
      handlerIndex: 0
    };
    this.#operationStore.set(id, op);
    this.setupCount++;
    this.liveCount++;
    return op;
  }
  seal(id: string) {
    const op = this.#operationStore.get(id);
    if (!op || op.state !== 'setup') {
      throw Error(`Operation not in setup: ${id}`);
    }
    const def = this.action(op.definition);
    this.validateTargets(def, op.source, op.targets);
    validatePayload(op.payload, def.payloadSchema);
    this.setupCount--;
    op.state = 'ready';
    this.queue.push(op);
    this.trace(`Queued ${def.id} ${op.id} speed ${op.speed}`);
    return op;
  }
  submit(input: EncounterInput) {
    const op = this.begin(input);
    try {
      return this.seal(op.id);
    } catch (e) {
      this.cancel(op.id);
      throw e;
    }
  }
  cancel(id: string) {
    const op = this.#operationStore.get(id);
    if (!op || ['completed', 'cancelled'].includes(op.state)) {
      return;
    }
    if (op.state === 'setup') {
      this.setupCount--;
    } else {
      this.queue.remove(op);
    }
    op.state = 'cancelled';
    this.liveCount--;
    this.trace(`Cancelled ${id}`);
    if (!this.keepCompleted) {
      this.#operationStore.delete(id);
    }
  }
  /** Rebuild the heap on mutation of any priority key, rather than corrupting its order. */
  revise(id: string, change: { speed?: number; payload?: Record<string, Json> }) {
    if (this.running) {
      throw Error('Cannot revise priority during scheduler execution');
    }
    const op = this.#operationStore.get(id);
    if (!op || !['ready', 'suspended', 'setup'].includes(op.state)) {
      throw Error('Only queued/setup operations can be revised');
    }
    const speed = change.speed === undefined ? op.speed : numeric(change.speed, 'Speed');
    const payload = change.payload
      ? { ...op.payload, ...structuredClone(change.payload) }
      : op.payload;
    validatePayload(
      payload,
      op.state === 'setup' ? undefined : this.action(op.definition).payloadSchema
    );
    const queued = op.state !== 'setup';
    const priorityChanged = this.order.some(rule =>
      rule.key === 'speed'
        ? !Object.is(op.speed, speed)
        : rule.key === 'payload'
          ? !Object.is(op.payload[rule.field!], payload[rule.field!])
          : false
    );
    if (queued && priorityChanged) {
      this.queue.remove(op);
    }
    op.speed = speed;
    op.payload = payload;
    if (queued && priorityChanged) {
      this.queue.push(op);
    }
  }
  private evaluate(
    expr: Expr,
    op: EncounterOperation,
    targetId: string,
    owner: string
  ): Json | undefined {
    const target = this.actor(targetId),
      source = this.actor(op.source);
    const context = {
      op: {
        source: op.source,
        target: targetId,
        payload: op.payload,
        targets: op.targets
      } as Operation,
      self: owner,
      resolve: (kind: 'ref' | 'self' | 'source' | 'target', field: string): Json | undefined => {
        if (kind === 'source') {
          return source.read(field);
        }
        if (kind === 'self') {
          return target.read(`${owner}.${field}`);
        }
        return target.read(field);
      }
    };
    return target.eval(expr, context);
  }
  private fieldPath(value: Json | undefined): string {
    if (typeof value !== 'string' || !value.includes('.')) {
      throw Error('Effect path must resolve to property.field');
    }
    return value;
  }
  private actorFromEffect(
    kind: 'source' | 'target' | undefined,
    op: EncounterOperation,
    targetId: string
  ) {
    return this.actor(kind === 'source' ? op.source : targetId);
  }
  /** Each normal effect step has a coordinated transaction. For atomic actions
   * the caller already coordinates every participant for the entire action.
   */
  private execute(
    op: EncounterOperation,
    targetId: string,
    owner: string,
    effects: readonly Effect[],
    coordinated = true
  ): void {
    const originalPayload = structuredClone(op.payload),
      originalWaiting = op.waiting,
      originalState = op.state;
    const sequenceBefore = this.sequence;
    const read = (expr: Expr) => this.evaluate(expr, op, targetId, owner);
    const actors = [this.actor(targetId)];
    if (op.source !== targetId) {
      actors.push(this.actor(op.source));
    }
    const apply = () => {
      for (let i = 0; i < effects.length; i++) {
        const effect = effects[i];
        switch (effect.kind) {
          case 'payloadSet': {
            const v = read(effect.value);
            if (v === undefined) {
              throw Error(`Missing payload value ${effect.key}`);
            }
            op.payload[effect.key] = structuredClone(v);
            break;
          }
          case 'fieldSet':
          case 'fieldAdd': {
            const engine = this.actorFromEffect(effect.actor, op, targetId),
              key = this.fieldPath(read(effect.path));
            const value = read(effect.value);
            if (value === undefined) {
              throw Error('Missing field effect value');
            }
            if (effect.kind === 'fieldSet') {
              engine.set(key, value, op.id);
            } else {
              engine.set(
                key,
                numeric(engine.read(key), 'current field') + numeric(value, 'field delta'),
                op.id
              );
            }
            break;
          }
          case 'activate': {
            const engine = this.actorFromEffect(effect.actor, op, targetId),
              property = read(effect.property);
            if (typeof property !== 'string') {
              throw Error('Activation property must resolve to a string');
            }
            engine.activate(property, effect.active, effect.reason);
            break;
          }
          case 'submit': {
            const child = this.action(effect.definition);
            if (child.targets.length !== 1) {
              throw Error(`Legacy submit requires one target slot: ${effect.definition}`);
            }
            const src = read(effect.source),
              dest = read(effect.target),
              speed = read(effect.speed);
            if (typeof src !== 'string' || typeof dest !== 'string') {
              throw Error('Submitted source and target must be character IDs');
            }
            const payload: Record<string, Json> = {};
            for (const [key, expr] of Object.entries(effect.payload)) {
              const v = read(expr);
              if (v === undefined) {
                throw Error(`Missing submitted payload ${key}`);
              }
              payload[key] = v;
            }
            this.submit({
              definition: effect.definition,
              source: src,
              targets: { [child.targets[0].id]: [dest] },
              speed: numeric(speed, 'submitted Speed'),
              payload
            });
            break;
          }
          case 'submitTargets': {
            const src = read(effect.source),
              speed = read(effect.speed);
            if (typeof src !== 'string') {
              throw Error('Submitted source must be a character ID');
            }
            const selections: Record<string, string[]> = {};
            for (const [slot, exprs] of Object.entries(effect.targets)) {
              const values = exprs.map(x => read(x));
              if (values.some(v => typeof v !== 'string')) {
                throw Error('Submitted targets must resolve to character IDs');
              }
              selections[slot] = values as string[];
            }
            const payload: Record<string, Json> = {};
            for (const [key, expr] of Object.entries(effect.payload)) {
              const v = read(expr);
              if (v === undefined) {
                throw Error(`Missing submitted payload ${key}`);
              }
              payload[key] = v;
            }
            this.submit({
              definition: effect.definition,
              source: src,
              targets: selections,
              speed: numeric(speed, 'submitted Speed'),
              payload
            });
            break;
          }
          case 'decision': {
            op.waiting = {
              prompt: effect.prompt,
              choices: [...effect.choices],
              effects: structuredClone(effect.onChoice),
              remaining: structuredClone(effects.slice(i + 1)),
              owner,
              actorId: targetId
            };
            op.state = 'waiting';
            this.trace(`${op.id} waiting: ${effect.prompt}`);
            return;
          }
          case 'applyCondition': {
            const target = this.actorFromEffect(effect.actor, op, targetId);
            const id = read(effect.id),
              source = effect.source ? read(effect.source) : op.id;
            if (typeof id !== 'string' || typeof source !== 'string') {
              throw Error('Condition identifiers must be strings');
            }
            target.applyCondition({ id, definition: effect.definition, source });
            break;
          }
          case 'tickConditions': {
            const event = read(effect.event);
            if (typeof event !== 'string') {
              throw Error('Condition event must be a string');
            }
            this.actorFromEffect(effect.actor, op, targetId).advanceConditions(event);
            break;
          }
          case 'cancel':
            op.state = 'cancelled';
            return;
        }
      }
    };
    // Start savepoints on the two actors participating in this step. This avoids
    // copying whole character sheets or touching unrelated actors during an action.
    const preceding = this.executingCause;
    this.executingCause = op;
    try {
      if (coordinated) {
        Engine.coordinate(actors, apply);
      } else {
        assertAtomicEffects(effects);
        apply();
      }
    } catch (error) {
      op.payload = originalPayload;
      op.waiting = originalWaiting;
      op.state = originalState;
      for (const child of [...this.#operationStore.values()]) {
        if (child.sequence > sequenceBefore) {
          this.cancel(child.id);
        }
      }
      throw error;
    } finally {
      this.executingCause = preceding;
    }
  }
  /** All stages/targets commit as one unit, with no intermediate observer writes.
   * The initial scan prevents known incompatible handlers from running after
   * earlier stage effects. New handlers are checked at execution as well.
   */
  private executeAtomic(op: EncounterOperation, action: EncounterAction): void {
    const sequenceBefore = this.sequence,
      originalPayload = structuredClone(op.payload);
    const originalWaiting = op.waiting,
      originalState = op.state;
    const actorIds = new Set<string>([op.source]);
    for (const stage of action.stages) {
      for (const id of op.targets[stage.slot] ?? []) {
        actorIds.add(id);
      }
    }
    const participants = [...actorIds].map(id => this.actor(id));
    let work = 0;
    const charge = (amount: number) => {
      work += amount;
      if (work > this.maxAtomicWork) {
        throw Error('Atomic action work limit exceeded');
      }
    };
    for (const stage of action.stages) {
      assertAtomicEffects(stage.effects ?? []);
      for (const id of op.targets[stage.slot] ?? []) {
        charge(1 + (stage.effects?.length ?? 0));
        const engine = this.actor(id);
        for (const handlerId of this.plan(op, stage, id)) {
          const handler = engine.getHandler(handlerId);
          if (handler) {
            charge(1 + handler.effects.length);
            assertAtomicEffects(handler.effects);
          }
        }
      }
    }
    work = 0;
    try {
      Engine.coordinate(participants, () => {
        for (const stage of action.stages) {
          if (action.targetValidation === 'per-step') {
            this.validateTargets(action, op.source, op.targets);
          }
          for (const targetId of op.targets[stage.slot] ?? []) {
            charge(1 + (stage.effects?.length ?? 0));
            const engine = this.actor(targetId);
            for (const id of this.plan(op, stage, targetId)) {
              const handler = engine.getHandler(id);
              if (handler) {
                charge(1 + handler.effects.length);
                assertAtomicEffects(handler.effects);
              }
              if (
                handler &&
                engine.active(handler.owner) &&
                (!handler.when || Boolean(this.evaluate(handler.when, op, targetId, handler.owner)))
              ) {
                this.execute(op, targetId, handler.owner, handler.effects, false);
              }
            }
            this.execute(op, targetId, '', stage.effects ?? [], false);
          }
        }
      });
    } catch (error) {
      op.payload = originalPayload;
      op.waiting = originalWaiting;
      op.state = originalState;
      for (const child of [...this.#operationStore.values()]) {
        if (child.sequence > sequenceBefore) {
          this.cancel(child.id);
        }
      }
      throw error;
    }
    op.stageIndex = action.stages.length;
    op.targetIndex = 0;
    op.handlerIndex = 0;
    op.plan = undefined;
    op.applied = false;
  }
  /** An action-specific scheduler filter. A false filter keeps the operation queued. */
  private queueEligible(op: EncounterOperation): boolean {
    const def = this.action(op.definition);
    if (!def.queueWhen && !this.queueFilters.size) {
      return true;
    }
    let primary = op.source;
    for (const slot of def.targets) {
      const found = op.targets[slot.id]?.[0];
      if (found) {
        primary = found;
        break;
      }
    }
    if (def.queueWhen && !this.evaluate(def.queueWhen, op, primary, '')) {
      return false;
    }
    for (const predicate of this.queueFilters.values()) {
      if (!this.evaluate(predicate, op, primary, '')) {
        return false;
      }
    }
    return true;
  }
  private takeEligible(): {
    op?: EncounterOperation;
    blocked: boolean;
    failed?: EncounterOperation;
    error?: string;
  } {
    const skipped: EncounterOperation[] = [];
    let chosen: EncounterOperation | undefined,
      failed: EncounterOperation | undefined,
      error: string | undefined;
    while (this.queue.size) {
      const candidate = this.queue.pop()!;
      if (candidate.state !== 'ready' && candidate.state !== 'suspended') {
        continue;
      }
      try {
        if (this.queueEligible(candidate)) {
          chosen = candidate;
          break;
        }
        skipped.push(candidate);
      } catch (caught) {
        candidate.state = 'failed';
        failed = candidate;
        error = String(caught);
        this.trace(`Failed eligibility ${candidate.id}: ${error}`);
        break;
      }
    }
    for (const pending of skipped) {
      this.queue.push(pending);
    }
    return { op: chosen, blocked: skipped.length > 0, failed, error };
  }
  private higherEligible(op: EncounterOperation): { preempt: boolean; blocked: boolean } {
    // Heap peek is O(1). If the best queued priority cannot preempt the
    // running operation, no lower entry can, even when some are blocked.
    const highest = this.queue.peek();
    if (!highest || !this.above(highest, op)) {
      return { preempt: false, blocked: false };
    }
    // Preserve knowledge of blocked higher-priority operations across handler
    // boundaries; later character changes can make them runnable.
    const next = this.takeEligible();
    if (next.failed) {
      throw Error('Eligibility failed for ' + next.failed.id + ': ' + next.error);
    }
    if (next.op) {
      this.queue.push(next.op);
    }
    return { preempt: Boolean(next.op && this.above(next.op, op)), blocked: next.blocked };
  }
  private plan(op: EncounterOperation, stage: EncounterStage, targetId: string): readonly string[] {
    const engine = this.actor(targetId);
    if (stage.group) {
      return engine.handlerPlan(stage.targetKey ?? actorKey, { group: stage.group });
    }
    if (stage.property) {
      return engine.handlerPlan(stage.targetKey ?? actorKey, { property: stage.property });
    }
    return [];
  }
  run(maxSteps = 10000): EncounterResult {
    if (this.running) {
      throw Error('Encounter scheduler reentry');
    }
    if (!Number.isSafeInteger(maxSteps) || maxSteps < 1) {
      throw Error('Invalid step budget');
    }
    if (this.setupCount) {
      return { status: 'setup', steps: 0 };
    }
    let steps = 0;
    let blockedObserved = false;
    this.running = true;
    try {
      while (steps < maxSteps) {
        if (this.setupCount) {
          return { status: 'setup', steps };
        }
        const next = this.takeEligible();
        blockedObserved = blockedObserved || next.blocked;
        if (next.failed) {
          return { status: 'error', operation: next.failed, error: next.error, steps };
        }
        const op = next.op;
        if (!op) {
          const waiting = [...this.#operationStore.values()].find(x => x.state === 'waiting');
          return {
            status: waiting ? 'waiting' : next.blocked ? 'blocked' : 'idle',
            operation: waiting,
            steps
          };
        }
        op.state = 'executing';
        const action = this.action(op.definition);
        let preempt = false;
        let seenEligibilityRevision = this.eligibilityRevision;
        if (action.transaction === 'atomic') {
          try {
            this.executeAtomic(op, action);
            op.state = 'completed';
            this.liveCount--;
            steps++;
            this.trace(`Completed atomic ${action.id} ${op.id}`);
            if (!this.keepCompleted) {
              this.#operationStore.delete(op.id);
            }
          } catch (error) {
            op.state = 'failed';
            this.trace(`Failed atomic ${op.id}: ${String(error)}`);
            return { status: 'error', operation: op, steps, error: String(error) };
          }
          continue;
        }
        while (steps < maxSteps && op.state === 'executing' && !preempt) {
          const checkpoint = {
            stageIndex: op.stageIndex,
            targetIndex: op.targetIndex,
            handlerIndex: op.handlerIndex,
            plan: op.plan,
            applied: op.applied,
            waiting: op.waiting,
            sequence: this.sequence
          };
          try {
            if (op.stageIndex >= action.stages.length) {
              op.state = 'completed';
              this.liveCount--;
              this.trace(`Completed ${action.id} ${op.id}`);
              if (!this.keepCompleted) {
                this.#operationStore.delete(op.id);
              }
            } else {
              const stage = action.stages[op.stageIndex],
                selected = op.targets[stage.slot] ?? [];
              if (op.targetIndex >= selected.length) {
                op.stageIndex++;
                op.targetIndex = 0;
                op.handlerIndex = 0;
                op.applied = false;
                op.plan = undefined;
              } else {
                const targetId = selected[op.targetIndex],
                  engine = this.actor(targetId);
                if (action.targetValidation === 'per-step') {
                  this.validateTargets(action, op.source, op.targets);
                }
                if (!op.plan) {
                  op.plan = this.plan(op, stage, targetId);
                  op.handlerIndex = 0;
                }
                if (op.handlerIndex < op.plan.length) {
                  const hid = op.plan[op.handlerIndex++],
                    handler: HandlerRuntime | undefined = engine.getHandler(hid);
                  if (
                    handler &&
                    engine.active(handler.owner) &&
                    (!handler.when ||
                      Boolean(this.evaluate(handler.when, op, targetId, handler.owner)))
                  ) {
                    this.execute(op, targetId, handler.owner, handler.effects);
                  }
                } else if (!op.applied) {
                  this.execute(op, targetId, '', stage.effects ?? []);
                  op.applied = true;
                } else {
                  op.targetIndex++;
                  op.handlerIndex = 0;
                  op.plan = undefined;
                  op.applied = false;
                }
              }
            }
            steps++;
          } catch (error) {
            op.stageIndex = checkpoint.stageIndex;
            op.targetIndex = checkpoint.targetIndex;
            op.handlerIndex = checkpoint.handlerIndex;
            op.plan = checkpoint.plan;
            op.applied = checkpoint.applied;
            op.waiting = checkpoint.waiting;
            op.state = 'failed';
            this.trace(`Failed ${op.id}: ${String(error)}`);
            return { status: 'error', operation: op, steps, error: String(error) };
          }
          if (
            (op.state as EncounterOperation['state']) === 'waiting' &&
            this.waitingPolicy === 'halt'
          ) {
            return { status: 'waiting', operation: op, steps };
          }
          if ((op.state as EncounterOperation['state']) === 'cancelled') {
            if (!this.keepCompleted) {
              this.#operationStore.delete(op.id);
            }
            break;
          }
          const eligibilityChanged =
            blockedObserved && this.eligibilityRevision !== seenEligibilityRevision;
          seenEligibilityRevision = this.eligibilityRevision;
          if (this.sequence !== checkpoint.sequence || eligibilityChanged) {
            const priority = this.higherEligible(op);
            blockedObserved = blockedObserved || priority.blocked;
            if (priority.preempt) {
              preempt = true;
            }
          }
        }
        if (op.state === 'executing') {
          op.state = 'suspended';
          this.queue.push(op);
        }
      }
      return { status: 'limit', steps };
    } finally {
      this.running = false;
    }
  }
  decide(operationId: string, choice: string) {
    const op = this.#operationStore.get(operationId);
    if (!op || op.state !== 'waiting' || !op.waiting) {
      throw Error(`Operation not waiting: ${operationId}`);
    }
    const waiting = op.waiting;
    if (!waiting.choices.includes(choice)) {
      throw Error(`Invalid choice: ${choice}`);
    }
    op.waiting = undefined;
    op.state = 'executing';
    try {
      this.execute(op, waiting.actorId, waiting.owner, waiting.effects[choice] ?? []);
      if ((op.state as EncounterOperation['state']) === 'waiting') {
        op.waiting!.remaining.push(...waiting.remaining);
        return;
      }
      if (op.state === 'executing') {
        this.execute(op, waiting.actorId, waiting.owner, waiting.remaining);
      }
    } catch (e) {
      op.state = 'waiting';
      op.waiting = waiting;
      throw e;
    }
    if (op.state === 'executing') {
      op.state = 'suspended';
      this.queue.push(op);
    } else if (op.state === 'cancelled' && !this.keepCompleted) {
      this.#operationStore.delete(op.id);
    }
  }
  retry(id: string) {
    const op = this.#operationStore.get(id);
    if (!op || op.state !== 'failed') {
      throw Error(`Operation not failed: ${id}`);
    }
    op.state = 'suspended';
    this.queue.push(op);
  }
  exportSession(): EncounterSnapshot {
    if (this.running) {
      throw Error('Cannot save an executing encounter');
    }
    return {
      version: 1,
      id: this.id,
      roster: [...this.#characterStore.keys()],
      groups: Object.fromEntries([...this.#groupStore].map(([id, members]) => [id, [...members]])),
      queueOrder: structuredClone(this.order) as QueueOrderRule[],
      actionSignatures: Object.fromEntries(
        [...this.#actionStore].map(([id, def]) => [id, ruleFingerprint(def)])
      ),
      queueFilters: this.listQueueFilters(),
      waitingPolicy: this.waitingPolicy,
      maxOperationDepth: this.maxOperationDepth,
      maxAtomicWork: this.maxAtomicWork,
      opSequence: this.sequence,
      operations: [...this.#operationStore.values()]
        .filter(x => !['completed', 'cancelled'].includes(x.state))
        .map(x => ({ ...structuredClone(x), plan: x.plan ? [...x.plan] : undefined }))
    };
  }
  /** Restore only lightweight encounter execution state. Character engines must be loaded separately. */
  restoreSession(snapshot: EncounterSnapshot) {
    validateSnapshotInput(snapshot, 'Encounter session snapshot');
    if (this.running || this.#operationStore.size) {
      throw Error('Restore requires an empty idle encounter');
    }
    if (
      snapshot?.version !== 1 ||
      snapshot.id !== this.id ||
      !Number.isSafeInteger(snapshot.opSequence) ||
      snapshot.opSequence < 0
    ) {
      throw Error('Invalid encounter snapshot');
    }
    if (JSON.stringify(snapshot.roster) !== JSON.stringify([...this.#characterStore.keys()])) {
      throw Error('Encounter roster changed');
    }
    if (
      JSON.stringify(snapshot.groups) !==
      JSON.stringify(Object.fromEntries([...this.#groupStore].map(([id, m]) => [id, [...m]])))
    ) {
      throw Error('Encounter groups changed');
    }
    if (JSON.stringify(snapshot.queueOrder) !== JSON.stringify(this.order)) {
      throw Error('Encounter scheduling policy changed');
    }
    if ((snapshot.waitingPolicy ?? 'halt') !== this.waitingPolicy) {
      throw Error('Encounter waiting policy changed');
    }
    if (
      snapshot.maxOperationDepth !== undefined &&
      snapshot.maxOperationDepth !== this.maxOperationDepth
    ) {
      throw Error('Encounter operation ancestry limit changed');
    }
    if ((snapshot.maxAtomicWork ?? 10000) !== this.maxAtomicWork) {
      throw Error('Encounter atomic work limit changed');
    }
    if (JSON.stringify(snapshot.queueFilters ?? []) !== JSON.stringify(this.listQueueFilters())) {
      throw Error('Encounter queue filters changed');
    }
    if (
      JSON.stringify(snapshot.actionSignatures) !==
      JSON.stringify(
        Object.fromEntries([...this.#actionStore].map(([id, a]) => [id, ruleFingerprint(a)]))
      )
    ) {
      throw Error('Encounter action definitions changed');
    }
    if (!Array.isArray(snapshot.operations) || snapshot.operations.length > this.maxPending) {
      throw Error('Invalid encounter operations');
    }
    const prepared: EncounterOperation[] = [],
      ids = new Set<string>(),
      sequences = new Set<number>();
    let maximum = 0;
    for (const original of snapshot.operations) {
      const op = structuredClone(original);
      if (
        !isRecord(op) ||
        typeof op.id !== 'string' ||
        !op.id ||
        ids.has(op.id) ||
        !Number.isSafeInteger(op.sequence) ||
        op.sequence < 1 ||
        sequences.has(op.sequence) ||
        !Number.isFinite(op.speed) ||
        !Number.isSafeInteger(op.depth ?? 0) ||
        (op.depth ?? 0) < 0 ||
        (op.depth ?? 0) > this.maxOperationDepth ||
        (op.parentId !== undefined && (typeof op.parentId !== 'string' || !op.parentId)) ||
        !['setup', 'ready', 'suspended', 'waiting', 'failed'].includes(op.state) ||
        !Number.isSafeInteger(op.stageIndex) ||
        op.stageIndex < 0 ||
        !Number.isSafeInteger(op.targetIndex) ||
        op.targetIndex < 0 ||
        !Number.isSafeInteger(op.handlerIndex) ||
        op.handlerIndex < 0
      ) {
        throw Error('Invalid stored encounter operation');
      }
      ids.add(op.id);
      sequences.add(op.sequence);
      maximum = Math.max(maximum, op.sequence);
      const action = this.action(op.definition);
      this.validateTargets(action, op.source, op.targets);
      validatePayload(op.payload, op.state === 'setup' ? undefined : action.payloadSchema);
      if (op.stageIndex > action.stages.length) {
        throw Error('Invalid stored stage cursor');
      }
      if (
        action.transaction === 'atomic' &&
        (op.stageIndex !== 0 ||
          op.targetIndex !== 0 ||
          op.handlerIndex !== 0 ||
          op.plan !== undefined ||
          op.applied ||
          op.waiting ||
          op.state === 'waiting' ||
          op.state === 'suspended')
      ) {
        throw Error('Atomic action cannot restore a partial cursor');
      }
      if (
        op.stageIndex < action.stages.length &&
        op.targetIndex > (op.targets[action.stages[op.stageIndex].slot]?.length ?? 0)
      ) {
        throw Error('Invalid stored target cursor');
      }
      if (op.stageIndex === action.stages.length && (op.handlerIndex !== 0 || op.plan)) {
        throw Error('Invalid final stage cursor');
      }
      if (op.plan) {
        const stage = action.stages[op.stageIndex],
          targetId = op.targets[stage.slot]?.[op.targetIndex];
        if (
          !targetId ||
          op.handlerIndex > op.plan.length ||
          JSON.stringify(op.plan) !== JSON.stringify(this.plan(op, stage, targetId))
        ) {
          throw Error('Encounter handler plan changed; refusing unsafe resume');
        }
      } else if (op.handlerIndex !== 0) {
        throw Error('Handler cursor missing plan');
      }
      if (op.state === 'waiting') {
        const w = op.waiting;
        if (
          !w ||
          typeof w.prompt !== 'string' ||
          typeof w.owner !== 'string' ||
          !Array.isArray(w.choices) ||
          !w.choices.length ||
          w.choices.some(x => typeof x !== 'string' || !x) ||
          new Set(w.choices).size !== w.choices.length ||
          !isRecord(w.effects) ||
          w.choices.some(x => !Array.isArray(w.effects[x])) ||
          !Array.isArray(w.remaining) ||
          !this.#characterStore.has(w.actorId)
        ) {
          throw Error('Invalid pending encounter choice');
        }
        for (const e of Object.values(w.effects)) {
          validateEffects(e);
        }
        validateEffects(w.remaining);
      } else if (op.waiting) {
        throw Error('Unexpected decision in encounter snapshot');
      }
      if (op.plan) {
        op.plan = [...op.plan];
      }
      prepared.push(op);
    }
    if (maximum > snapshot.opSequence) {
      throw Error('Operation counter behind stored operations');
    }
    // All input is validated before mutating the live queue.
    this.sequence = snapshot.opSequence;
    this.liveCount = prepared.length;
    for (const op of prepared) {
      this.#operationStore.set(op.id, op);
      if (op.state === 'setup') {
        this.setupCount++;
      } else if (op.state === 'ready' || op.state === 'suspended') {
        this.queue.push(op);
      }
    }
  }
}
