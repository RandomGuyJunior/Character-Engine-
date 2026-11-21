/** Renderer-independent, deterministic visual interactions.
 * Engine calculations are never performed per animation frame. The host supplies timestamps.
 */
import type { Presentation, ElementView } from './presentation.js';
import type { Command, Json } from './types.js';

export type VisualBinding = { element: string; field?: string };
export type VisualActivation =
  | { kind: 'always' }
  | { kind: 'visible'; element: string }
  | { kind: 'active'; element: string };
export type VisualConnector = {
  id: string;
  type: 'connector';
  from: string;
  to: string;
  progress: VisualBinding;
  range?: [number, number];
  duration?: number;
  color?: string;
  flowSpeed?: number;
  when?: VisualActivation;
};
export type VisualChains = {
  id: string;
  type: 'chains';
  element: string;
  lockedWhen: VisualBinding;
  duration?: number;
  when?: VisualActivation;
};
export type VisualCircle = {
  id: string;
  type: 'circle';
  element: string;
  progress: VisualBinding;
  duration?: number;
  rings?: number;
  spinSpeed?: number;
  when?: VisualActivation;
};
export type VisualUnlock = {
  id: string;
  type: 'unlock';
  element: string;
  presses: number;
  duration?: number;
  commands?: readonly Command[];
  when?: VisualActivation;
};
export type VisualEffect = VisualConnector | VisualChains | VisualCircle | VisualUnlock;
export type VisualSheet = {
  version: 1;
  effects: VisualEffect[];
  reducedMotion?: boolean;
  maxDuration?: number;
};
export type VisualSnapshot = {
  version: 1;
  interactions: Record<string, { touches: number; completed: boolean; committed: boolean }>;
};
export type VisualView = {
  id: string;
  type: VisualEffect['type'];
  visible: boolean;
  progress: number;
  target: number;
  playing: boolean;
  from?: string;
  to?: string;
  element?: string;
  phase?: number;
  rings?: number;
  locked?: boolean;
  completed?: boolean;
};
type AnimationState = {
  start: number;
  from: number;
  target: number;
  duration: number;
  touches: number;
  completed: boolean;
  committed: boolean;
};
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const finite = (n: number, label: string) => {
  if (!Number.isFinite(n)) {
    throw Error('Invalid ' + label);
  }
  return n;
};
const integer = (n: number, label: string) => {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw Error('Invalid ' + label);
  }
  return n;
};
const named = (s: string, label: string) => {
  if (typeof s !== 'string' || !s) {
    throw Error('Invalid ' + label);
  }
  return s;
};
const bindNumber = (v: Json | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const truthy = (v: Json | undefined) => Boolean(v);
const smooth = (x: number) => x * x * (3 - 2 * x);

/** Stores only compact per-effect state, not duplicated character properties. */
export class VisualRuntime {
  private readonly specs = new Map<string, VisualEffect>();
  private readonly states = new Map<string, AnimationState>();
  private readonly watchers = new Map<string, Set<string>>();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly dirty = new Set<string>();
  private readonly cached = new Map<string, ElementView>();
  private readonly pending = new Set<string>();
  /** Only active interpolations and ambient effects are scanned per animation frame. */
  private readonly animatedIds = new Set<string>();
  private disposed = false;
  private now = 0;
  private readonly reducedMotion: boolean;
  private readonly maxDuration: number;
  constructor(
    readonly presentation: Presentation,
    readonly sheet: VisualSheet
  ) {
    if (sheet.version !== 1 || !Array.isArray(sheet.effects)) {
      throw Error('Invalid visual sheet');
    }
    this.reducedMotion = sheet.reducedMotion ?? false;
    this.maxDuration = sheet.maxDuration ?? 60000;
    finite(this.maxDuration, 'maximum duration');
    if (this.maxDuration < 0) {
      throw Error('Invalid maximum duration');
    }
    const known = new Set(presentation.elements.keys());
    const watch = (element: string, id: string) => {
      if (!known.has(element)) {
        throw Error('Visual reference to unknown UI element ' + element);
      }
      let ids = this.watchers.get(element);
      if (!ids) {
        this.watchers.set(element, (ids = new Set()));
      }
      ids.add(id);
    };
    for (const raw of sheet.effects) {
      const effect = structuredClone(raw);
      named(effect.id, 'visual ID');
      if (this.specs.has(effect.id)) {
        throw Error('Duplicate visual ID ' + effect.id);
      }
      const duration = effect.duration ?? 400;
      finite(duration, 'animation duration');
      if (duration < 0 || duration > this.maxDuration) {
        throw Error('Animation duration out of bounds');
      }
      switch (effect.type) {
        case 'connector':
          watch(effect.from, effect.id);
          watch(effect.to, effect.id);
          watch(effect.progress.element, effect.id);
          if (effect.range) {
            const [min, max] = effect.range;
            finite(min, 'range min');
            finite(max, 'range max');
            if (max <= min) {
              throw Error('Invalid progress range');
            }
          }
          if (effect.flowSpeed !== undefined) {
            finite(effect.flowSpeed, 'flow speed');
          }
          break;
        case 'chains':
          watch(effect.element, effect.id);
          watch(effect.lockedWhen.element, effect.id);
          break;
        case 'circle':
          watch(effect.element, effect.id);
          watch(effect.progress.element, effect.id);
          if (effect.rings !== undefined) {
            integer(effect.rings, 'ring count');
          }
          if (effect.spinSpeed !== undefined) {
            finite(effect.spinSpeed, 'spin speed');
          }
          break;
        case 'unlock':
          watch(effect.element, effect.id);
          if (
            !Number.isSafeInteger(effect.presses) ||
            effect.presses < 1 ||
            effect.presses > 10000
          ) {
            throw Error('Invalid press count');
          }
          break;
        default:
          throw Error('Unknown visual effect');
      }
      if (effect.when) {
        if (!['always', 'visible', 'active'].includes(effect.when.kind)) {
          throw Error('Invalid visual activation kind');
        }
        if (effect.when.kind !== 'always') {
          watch(effect.when.element, effect.id);
        }
      }
      this.specs.set(effect.id, effect);
    }
    for (const [element] of this.watchers) {
      this.cached.set(element, presentation.view(element));
      this.unsubscribers.push(
        presentation.subscribe(element, change => {
          if (this.disposed) {
            return;
          }
          this.cached.set(element, change.view);
          for (const id of this.watchers.get(element) ?? []) {
            this.pending.add(id);
          }
        })
      );
    }
    for (const id of this.specs.keys()) {
      const target = this.valueFor(id);
      this.states.set(id, {
        start: 0,
        from: target,
        target,
        duration: 0,
        touches: 0,
        completed: false,
        committed: false
      });
      this.updateAnimationMembership(id, 0);
      this.dirty.add(id);
    }
  }
  private updateAnimationMembership(id: string, now: number): void {
    if (this.reducedMotion) {
      this.animatedIds.delete(id);
      return;
    }
    const spec = this.specs.get(id)!,
      s = this.states.get(id)!;
    const transition = s.duration > 0 && now - s.start < s.duration;
    const ambient =
      this.visible(spec) &&
      ((spec.type === 'circle' && s.target > 0 && (spec.spinSpeed ?? 0.1) !== 0) ||
        (spec.type === 'connector' && s.target > 0 && (spec.flowSpeed ?? 1) !== 0));
    if (transition || ambient) {
      this.animatedIds.add(id);
    } else {
      this.animatedIds.delete(id);
    }
  }
  private read(binding: VisualBinding): Json | undefined {
    const view = this.cached.get(binding.element);
    return binding.field ? view?.values[binding.field] : view?.value;
  }
  private valueFor(id: string): number {
    const spec = this.specs.get(id)!;
    switch (spec.type) {
      case 'connector': {
        const n = bindNumber(this.read(spec.progress));
        return spec.range ? clamp((n - spec.range[0]) / (spec.range[1] - spec.range[0])) : clamp(n);
      }
      case 'circle':
        return clamp(bindNumber(this.read(spec.progress)));
      case 'chains':
        return truthy(this.read(spec.lockedWhen)) ? 1 : 0;
      case 'unlock':
        return this.states.get(id)?.target ?? 0;
    }
  }
  private at(state: AnimationState, now: number): number {
    if (state.duration === 0) {
      return state.target;
    }
    const t = clamp((now - state.start) / state.duration);
    return state.from + (state.target - state.from) * smooth(t);
  }
  /** Call after engine changes or at the start of rendering; no frame-based engine reads. */
  sync(now: number): void {
    if (this.disposed) {
      throw Error('Visual runtime disposed');
    }
    finite(now, 'timestamp');
    if (now < this.now) {
      throw Error('Visual time cannot move backward');
    }
    this.now = now;
    for (const id of this.pending) {
      const state = this.states.get(id)!,
        spec = this.specs.get(id)!;
      if (spec.type === 'unlock') {
        this.dirty.add(id);
        this.updateAnimationMembership(id, now);
        continue;
      }
      const target = this.valueFor(id);
      if (target === state.target) {
        this.dirty.add(id);
        this.updateAnimationMembership(id, now);
        continue;
      }
      state.from = this.at(state, now);
      state.target = target;
      state.start = now;
      state.duration = this.reducedMotion ? 0 : (spec.duration ?? 400);
      this.dirty.add(id);
      this.updateAnimationMembership(id, now);
    }
    this.pending.clear();
  }
  /** Mark visual interaction progress without touching the Engine until the configured threshold. */
  press(id: string, now: number): boolean {
    this.sync(now);
    const spec = this.specs.get(id);
    if (!spec || spec.type !== 'unlock') {
      throw Error('Visual is not a press-unlock interaction: ' + id);
    }
    const state = this.states.get(id)!;
    if (state.completed || !this.visible(spec)) {
      return false;
    }
    const prior = state.touches;
    const completed = prior + 1 >= spec.presses;
    // Engine commands run once, transactionally, only after the final required press.
    if (completed && !state.committed && spec.commands?.length) {
      this.presentation.engine.transaction(() => {
        for (const command of spec.commands!) {
          this.presentation.engine.command(command);
        }
      });
    }
    state.touches = prior + 1;
    state.completed = completed;
    if (completed) {
      state.committed = true;
    }
    state.from = this.at(state, now);
    state.target = clamp(state.touches / spec.presses);
    state.start = now;
    state.duration = this.reducedMotion ? 0 : (spec.duration ?? 400);
    this.dirty.add(id);
    this.updateAnimationMembership(id, now);
    return completed;
  }
  /** Explicitly reset one visual puzzle; repeated presses never replay committed commands. */
  reset(id: string, now: number): void {
    this.sync(now);
    const spec = this.specs.get(id);
    if (!spec || spec.type !== 'unlock') {
      throw Error('Not a visual unlock ' + id);
    }
    const state = this.states.get(id)!;
    state.from = this.at(state, now);
    state.target = 0;
    state.start = now;
    state.duration = this.reducedMotion ? 0 : (spec.duration ?? 400);
    state.touches = 0;
    state.completed = false;
    this.dirty.add(id);
    // reset() restarts the visual sequence, never the already dispatched game commands.
    this.updateAnimationMembership(id, now);
  }
  private visible(spec: VisualEffect): boolean {
    const check = (element: string) => this.cached.get(element)?.visible === true;
    if (spec.type === 'connector' && (!check(spec.from) || !check(spec.to))) {
      return false;
    }
    if (spec.type !== 'connector' && !check(spec.element)) {
      return false;
    }
    if (!spec.when || spec.when.kind === 'always') {
      return true;
    }
    const e = this.cached.get(spec.when.element);
    return spec.when.kind === 'visible' ? e?.visible === true : e?.active === true;
  }
  /** One small renderer instruction per effect. Values are interpolated, never recalculated from character rules. */
  view(id: string, now = this.now): VisualView {
    this.sync(now);
    const spec = this.specs.get(id);
    if (!spec) {
      throw Error('Unknown visual ' + id);
    }
    const s = this.states.get(id)!,
      progress = this.at(s, now);
    const result: VisualView = {
      id,
      type: spec.type,
      visible: this.visible(spec),
      progress,
      target: s.target,
      playing: !this.reducedMotion && s.duration > 0 && now - s.start < s.duration
    };
    switch (spec.type) {
      case 'connector':
        result.from = spec.from;
        result.to = spec.to;
        result.phase = ((now / 1000) * (spec.flowSpeed ?? 1)) % 1;
        break;
      case 'chains':
        result.element = spec.element;
        result.locked = s.target > 0;
        break;
      case 'circle':
        result.element = spec.element;
        result.phase = ((now / 1000) * (spec.spinSpeed ?? 0.1)) % 1;
        result.rings = Math.ceil(progress * (spec.rings ?? 3));
        break;
      case 'unlock':
        result.element = spec.element;
        result.completed = s.completed;
        break;
    }
    return result;
  }
  /** Persist interactions separately from character state and sheet layout.
   * A completed command cannot be replayed by restoring or resetting a visual.
   */
  snapshot(): VisualSnapshot {
    const interactions: VisualSnapshot['interactions'] = {};
    for (const [id, spec] of this.specs) {
      if (spec.type === 'unlock') {
        const state = this.states.get(id)!;
        interactions[id] = {
          touches: state.touches,
          completed: state.completed,
          committed: state.committed
        };
      }
    }
    return { version: 1, interactions };
  }
  restore(snapshot: VisualSnapshot, now: number): void {
    this.sync(now);
    if (
      !snapshot ||
      snapshot.version !== 1 ||
      !snapshot.interactions ||
      typeof snapshot.interactions !== 'object' ||
      Array.isArray(snapshot.interactions)
    ) {
      throw Error('Invalid visual snapshot');
    }
    const updates: Array<{ id: string; touches: number; completed: boolean; committed: boolean }> =
      [];
    for (const [id, saved] of Object.entries(snapshot.interactions)) {
      const spec = this.specs.get(id);
      if (!spec || spec.type !== 'unlock') {
        throw Error('Unknown saved unlock ' + id);
      }
      if (
        !saved ||
        !Number.isSafeInteger(saved.touches) ||
        saved.touches < 0 ||
        saved.touches > spec.presses ||
        typeof saved.completed !== 'boolean' ||
        typeof saved.committed !== 'boolean' ||
        saved.completed !== (saved.touches === spec.presses) ||
        (saved.completed && !saved.committed)
      ) {
        throw Error('Invalid saved unlock state ' + id);
      }
      updates.push({ id, ...saved });
    }
    // Validate all saved state before changing any live interaction.
    for (const saved of updates) {
      const state = this.states.get(saved.id)!;
      // Once dispatched, game commands cannot be replayed by loading an earlier snapshot.
      const committed = state.committed || saved.committed;
      state.committed = committed;
      state.touches = saved.touches;
      state.completed = saved.completed;
      state.from = state.target =
        state.touches / (this.specs.get(saved.id) as VisualUnlock).presses;
      state.duration = 0;
      state.start = now;
      this.dirty.add(saved.id);
      this.updateAnimationMembership(saved.id, now);
    }
  }
  takeDirty(): string[] {
    const ids = new Set(this.dirty);
    this.dirty.clear();
    return [...ids];
  }
  /** Animated IDs only; idle effects don't need requestAnimationFrame work. */
  animated(now = this.now): string[] {
    this.sync(now);
    if (this.reducedMotion) {
      return [];
    }
    const ids: string[] = [];
    for (const id of this.animatedIds) {
      this.updateAnimationMembership(id, now);
      if (this.animatedIds.has(id)) {
        ids.push(id);
      }
    }
    return ids;
  }
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    this.unsubscribers.length = 0;
    this.watchers.clear();
    this.cached.clear();
    this.states.clear();
    this.pending.clear();
    this.dirty.clear();
    this.animatedIds.clear();
  }
}
