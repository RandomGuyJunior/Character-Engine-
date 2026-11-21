/** Generic, renderer-independent visual composition.
 * Presentation updates cause targeted patches; native renderers own animation frames.
 */
import type { Presentation, ElementView } from './presentation.js';
import type { Command, Json } from './types.js';

export type VisualNode = {
  id: string;
  parent?: string;
  namespace: 'html' | 'svg';
  tag: string;
  text?: string;
  attributes?: Record<string, string>;
  styles?: Record<string, string>;
  classes?: string[];
};
export type VisualValue = { element: string; field?: string };
export type VisualTarget = {
  node: string;
  kind: 'text' | 'style' | 'attribute' | 'class';
  name?: string;
};
export type ValueMapping = {
  type?: 'number' | 'boolean' | 'string';
  min?: number;
  max?: number;
  from?: number;
  to?: number;
  unit?: string;
  prefix?: string;
  suffix?: string;
};
export type VisualMapping = {
  id: string;
  source: VisualValue;
  target: VisualTarget;
  map?: ValueMapping;
};
export type VisualKeyframe = Record<string, string | number>;
export type VisualTrack = {
  id: string;
  node: string;
  keyframes: VisualKeyframe[];
  duration: number;
  delay?: number;
  iterations?: number | 'infinite';
  easing?: string;
  direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  fill?: 'none' | 'forwards' | 'backwards' | 'both';
  composite?: 'replace' | 'add';
};
export type TimelineStep = { track: string; at: number };
export type VisualTimeline = { id: string; steps: TimelineStep[] };
export type VisualAction =
  | { kind: 'play' | 'pause' | 'reverse' | 'cancel'; track: string }
  | { kind: 'timeline'; timeline: string }
  | { kind: 'commands'; commands: Command[] }
  | { kind: 'counter'; id: string; threshold: number; onComplete: VisualAction[] };
export type VisualTrigger = {
  id: string;
  event: 'click' | 'pointerdown' | 'pointerup' | 'keydown' | 'mouseenter' | 'mouseleave';
  node: string;
  key?: string;
  actions: VisualAction[];
};
export type CompositionSpec = {
  version: 1;
  nodes: VisualNode[];
  mappings?: VisualMapping[];
  tracks?: VisualTrack[];
  timelines?: VisualTimeline[];
  triggers?: VisualTrigger[];
  reducedMotion?: boolean;
};
export type RenderPatch = { target: VisualTarget; value: string };
export interface CompositionHost {
  patch(change: RenderPatch): void;
  play(track: VisualTrack, delay: number): void;
  control(track: string, operation: 'pause' | 'reverse' | 'cancel'): void;
}
export type CompositionSnapshot = {
  version: 1;
  specSignature: string;
  counters: Record<string, { count: number; committed: boolean }>;
};

const id = (v: string) => {
  if (typeof v !== 'string' || !v || v.length > 256) {
    throw Error('Invalid identifier');
  }
  return v;
};
const finite = (v: number) => Number.isFinite(v);
const allowedEvent = new Set([
  'click',
  'pointerdown',
  'pointerup',
  'keydown',
  'mouseenter',
  'mouseleave'
]);
const allowedAction = new Set([
  'play',
  'pause',
  'reverse',
  'cancel',
  'timeline',
  'commands',
  'counter'
]);
const allowedKind = new Set(['text', 'style', 'attribute', 'class']);
const allowedNamespace = new Set(['html', 'svg']);
const allowedTag = new Set([
  'div',
  'span',
  'button',
  'section',
  'article',
  'p',
  'strong',
  'small',
  'label',
  'output',
  'svg',
  'g',
  'path',
  'circle',
  'rect',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'defs',
  'linearGradient',
  'stop',
  'mask',
  'clipPath',
  'filter',
  'feGaussianBlur'
]);
const escapeKey = (v: string) =>
  !v.startsWith('on') && !/^(href|src|srcdoc|innerhtml|outerhtml|style)$/i.test(v);
const mapValue = (value: Json | undefined, map: ValueMapping | undefined): string => {
  if (value === undefined || value === null) {
    return '';
  }
  if (map?.type === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (map?.type === 'string') {
    return String(value);
  }
  if (map?.type === 'number' || typeof value === 'number') {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return '';
    }
    let result = number;
    if (map?.from !== undefined || map?.to !== undefined) {
      const from = map.from ?? 0,
        to = map.to ?? 1;
      if (from === to) {
        throw Error('Invalid mapping range');
      }
      result = (result - from) / (to - from);
    }
    if (map?.min !== undefined) {
      result = Math.max(map.min, result);
    }
    if (map?.max !== undefined) {
      result = Math.min(map.max, result);
    }
    return (map?.prefix ?? '') + result + (map?.unit ?? '') + (map?.suffix ?? '');
  }
  return String(value);
};

/** Data-only UI orchestration. No timers, DOM nodes, or animation loops. */
export class CompositionRuntime {
  readonly nodes = new Map<string, VisualNode>();
  readonly mappings = new Map<string, VisualMapping>();
  readonly tracks = new Map<string, VisualTrack>();
  readonly timelines = new Map<string, VisualTimeline>();
  readonly triggers = new Map<string, VisualTrigger>();
  private readonly watchers = new Map<string, Set<string>>();
  private readonly cache = new Map<string, ElementView>();
  private readonly subscriptions: Array<() => void> = [];
  private readonly counters = new Map<string, { count: number; committed: boolean }>();
  private readonly seen = new Map<string, string>();
  private readonly signature: string;
  private disposed = false;
  private readonly reducedMotion: boolean;
  constructor(
    readonly presentation: Presentation,
    readonly spec: CompositionSpec,
    readonly host: CompositionHost
  ) {
    if (!spec || spec.version !== 1 || !Array.isArray(spec.nodes)) {
      throw Error('Invalid visual composition');
    }
    this.reducedMotion = spec.reducedMotion ?? false;
    if (
      spec.nodes.length > 20000 ||
      (spec.mappings?.length ?? 0) > 50000 ||
      (spec.tracks?.length ?? 0) > 20000 ||
      (spec.triggers?.length ?? 0) > 20000
    ) {
      throw Error('Composition exceeds size limits');
    }
    for (const node of spec.nodes) {
      id(node.id);
      if (this.nodes.has(node.id)) {
        throw Error('Duplicate visual node ' + node.id);
      }
      if (!allowedNamespace.has(node.namespace) || !allowedTag.has(node.tag)) {
        throw Error('Unsupported visual node tag ' + node.tag);
      }
      if (
        node.namespace === 'svg' &&
        [
          'div',
          'span',
          'button',
          'section',
          'article',
          'p',
          'strong',
          'small',
          'label',
          'output'
        ].includes(node.tag)
      ) {
        throw Error('HTML element in SVG namespace');
      }
      if (
        node.namespace === 'html' &&
        ![
          'div',
          'span',
          'button',
          'section',
          'article',
          'p',
          'strong',
          'small',
          'label',
          'output'
        ].includes(node.tag)
      ) {
        throw Error('SVG element in HTML namespace');
      }
      for (const name of Object.keys(node.attributes ?? {})) {
        if (!escapeKey(name.toLowerCase())) {
          throw Error('Unsafe visual attribute ' + name);
        }
      }
      this.nodes.set(node.id, structuredClone(node));
    }
    for (const node of this.nodes.values()) {
      if (node.parent && !this.nodes.has(node.parent)) {
        throw Error('Unknown visual parent ' + node.parent);
      }
    }
    for (const node of this.nodes.values()) {
      const visited = new Set<string>();
      let cursor: VisualNode | undefined = node;
      while (cursor) {
        if (visited.has(cursor.id)) {
          throw Error('Visual hierarchy cycle');
        }
        visited.add(cursor.id);
        cursor = cursor.parent ? this.nodes.get(cursor.parent) : undefined;
      }
    }
    const watch = (element: string, mapping: string) => {
      if (!presentation.elements.has(element)) {
        throw Error('Unknown Presentation element ' + element);
      }
      let set = this.watchers.get(element);
      if (!set) {
        this.watchers.set(element, (set = new Set()));
      }
      set.add(mapping);
    };
    for (const mapping of spec.mappings ?? []) {
      id(mapping.id);
      if (this.mappings.has(mapping.id)) {
        throw Error('Duplicate mapping ' + mapping.id);
      }
      if (!this.nodes.has(mapping.target.node)) {
        throw Error('Unknown mapping target ' + mapping.target.node);
      }
      if (!allowedKind.has(mapping.target.kind)) {
        throw Error('Unknown mapping kind');
      }
      if (mapping.target.kind !== 'text' && !mapping.target.name) {
        throw Error('Mapping target name missing');
      }
      if (mapping.target.name && !escapeKey(mapping.target.name.toLowerCase())) {
        throw Error('Unsafe mapping target ' + mapping.target.name);
      }
      if (mapping.map) {
        const m = mapping.map;
        for (const v of [m.min, m.max, m.from, m.to]) {
          if (v !== undefined && !finite(v)) {
            throw Error('Invalid mapping number');
          }
        }
        if (m.min !== undefined && m.max !== undefined && m.min > m.max) {
          throw Error('Invalid mapping bounds');
        }
        if (m.from !== undefined && m.to !== undefined && m.from === m.to) {
          throw Error('Invalid mapping range');
        }
      }
      this.mappings.set(mapping.id, structuredClone(mapping));
      watch(mapping.source.element, mapping.id);
    }
    for (const track of spec.tracks ?? []) {
      id(track.id);
      if (this.tracks.has(track.id)) {
        throw Error('Duplicate track ' + track.id);
      }
      if (
        !this.nodes.has(track.node) ||
        !finite(track.duration) ||
        track.duration < 0 ||
        track.duration > 600000
      ) {
        throw Error('Invalid track ' + track.id);
      }
      if (
        !Array.isArray(track.keyframes) ||
        !track.keyframes.length ||
        track.keyframes.length > 1000
      ) {
        throw Error('Invalid animation keyframes');
      }
      for (const frame of track.keyframes) {
        for (const [name, v] of Object.entries(frame)) {
          if (!escapeKey(name.toLowerCase()) || (typeof v !== 'string' && !finite(v))) {
            throw Error('Invalid keyframe');
          }
        }
      }
      if (track.delay !== undefined && (!finite(track.delay) || track.delay < 0)) {
        throw Error('Invalid track delay');
      }
      if (
        track.iterations !== undefined &&
        track.iterations !== 'infinite' &&
        (!finite(track.iterations) || track.iterations < 0)
      ) {
        throw Error('Invalid track iterations');
      }
      this.tracks.set(track.id, structuredClone(track));
    }
    for (const timeline of spec.timelines ?? []) {
      id(timeline.id);
      if (this.timelines.has(timeline.id)) {
        throw Error('Duplicate timeline ' + timeline.id);
      }
      for (const step of timeline.steps) {
        if (!this.tracks.has(step.track) || !finite(step.at) || step.at < 0) {
          throw Error('Invalid timeline step');
        }
      }
      this.timelines.set(timeline.id, structuredClone(timeline));
    }
    const validateAction = (action: VisualAction, depth = 0): void => {
      if (depth > 12) {
        throw Error('Nested visual actions too deep');
      }
      if (!allowedAction.has(action.kind)) {
        throw Error('Invalid visual action');
      }
      if (action.kind === 'counter') {
        id(action.id);
        if (
          !Number.isSafeInteger(action.threshold) ||
          action.threshold < 1 ||
          action.threshold > 10000
        ) {
          throw Error('Invalid counter threshold');
        }
        for (const nested of action.onComplete) {
          validateAction(nested, depth + 1);
        }
      } else if (action.kind === 'timeline') {
        if (!this.timelines.has(action.timeline)) {
          throw Error('Unknown timeline ' + action.timeline);
        }
      } else if (action.kind !== 'commands') {
        if (!this.tracks.has(action.track)) {
          throw Error('Unknown track ' + action.track);
        }
      }
    };
    for (const trigger of spec.triggers ?? []) {
      id(trigger.id);
      if (this.triggers.has(trigger.id)) {
        throw Error('Duplicate trigger ' + trigger.id);
      }
      if (!this.nodes.has(trigger.node) || !allowedEvent.has(trigger.event)) {
        throw Error('Invalid visual trigger');
      }
      for (const action of trigger.actions) {
        validateAction(action);
      }
      this.triggers.set(trigger.id, structuredClone(trigger));
    }
    // Layout choices, not renderer state, establish save compatibility.
    for (const trigger of this.triggers.values()) {
      const collect = (actions: VisualAction[]) => {
        for (const action of actions) {
          if (action.kind === 'counter') {
            const current = this.counters.get(action.id);
            if (current) {
              throw Error('Duplicate interaction counter ' + action.id);
            }
            this.counters.set(action.id, { count: 0, committed: false });
            collect(action.onComplete);
          }
        }
      };
      collect(trigger.actions);
    }
    // Avoid deep whole-spec hashing and nonportable crypto; fingerprint only counter topology.
    this.signature = JSON.stringify(
      [...this.counters.keys()].sort().map(key => [key, ...this.counterDetails(key)])
    );
    for (const [element] of this.watchers) {
      this.cache.set(element, presentation.view(element));
      this.subscriptions.push(
        presentation.subscribe(element, change => {
          if (this.disposed) {
            return;
          }
          this.cache.set(element, change.view);
          for (const mapping of this.watchers.get(element) ?? []) {
            this.flushMapping(mapping);
          }
        })
      );
    }
    for (const key of this.mappings.keys()) {
      this.flushMapping(key);
    }
  }
  private counterDetails(key: string): [number] {
    for (const trigger of this.triggers.values()) {
      const visit = (actions: VisualAction[]): number | undefined => {
        for (const action of actions) {
          if (action.kind === 'counter') {
            if (action.id === key) {
              return action.threshold;
            }
            const nested = visit(action.onComplete);
            if (nested !== undefined) {
              return nested;
            }
          }
        }
        return undefined;
      };
      const threshold = visit(trigger.actions);
      if (threshold !== undefined) {
        return [threshold];
      }
    }
    return [0];
  }
  private flushMapping(key: string) {
    const mapping = this.mappings.get(key)!;
    const view = this.cache.get(mapping.source.element);
    const value = mapping.source.field ? view?.values[mapping.source.field] : view?.value;
    const result = mapValue(value, mapping.map);
    if (this.seen.get(key) === result) {
      return;
    }
    this.seen.set(key, result);
    this.host.patch({ target: mapping.target, value: result });
  }
  /** Called only from deliberate user input, never a reactive presentation effect. */
  dispatch(node: string, event: VisualTrigger['event'], key?: string): boolean {
    if (this.disposed) {
      throw Error('Composition runtime disposed');
    }
    let invoked = false;
    for (const trigger of this.triggers.values()) {
      if (
        trigger.node !== node ||
        trigger.event !== event ||
        (trigger.key && trigger.key !== key)
      ) {
        continue;
      }
      const commands: Command[] = [];
      const staged = new Map<string, { count: number; committed: boolean }>();
      const controls: Array<() => void> = [];
      const run = (actions: VisualAction[]) => {
        for (const action of actions) {
          switch (action.kind) {
            case 'play':
              controls.push(() => this.host.play(this.tracks.get(action.track)!, 0));
              break;
            case 'pause':
            case 'reverse':
            case 'cancel': {
              const operation = action.kind,
                track = action.track;
              controls.push(() => this.host.control(track, operation));
              break;
            }
            case 'timeline':
              for (const step of this.timelines.get(action.timeline)!.steps) {
                controls.push(() => this.host.play(this.tracks.get(step.track)!, step.at));
              }
              break;
            case 'commands':
              commands.push(...action.commands);
              break;
            case 'counter': {
              const previous = staged.get(action.id) ?? this.counters.get(action.id)!;
              const next = Math.min(action.threshold, previous.count + 1);
              staged.set(action.id, { count: next, committed: previous.committed });
              if (next === action.threshold && !previous.committed) {
                run(action.onComplete);
                staged.set(action.id, { count: next, committed: true });
              }
              break;
            }
          }
        }
      };
      run(trigger.actions);
      // Rules are applied in one game transaction. On failure, no visual state is committed.
      if (commands.length) {
        this.presentation.engine.transaction(() => {
          for (const command of commands) {
            this.presentation.engine.command(command);
          }
        });
      }
      for (const [key, next] of staged) {
        this.counters.set(key, next);
      }
      for (const control of controls) {
        control();
      }
      invoked = true;
    }
    return invoked;
  }
  snapshot(): CompositionSnapshot {
    const counters: CompositionSnapshot['counters'] = {};
    for (const [key, state] of this.counters) {
      counters[key] = { ...state };
    }
    return { version: 1, specSignature: this.signature, counters };
  }
  restore(snapshot: CompositionSnapshot): void {
    if (
      !snapshot ||
      snapshot.version !== 1 ||
      snapshot.specSignature !== this.signature ||
      !snapshot.counters ||
      typeof snapshot.counters !== 'object' ||
      Array.isArray(snapshot.counters)
    ) {
      throw Error('Incompatible composition snapshot');
    }
    const updates = new Map<string, { count: number; committed: boolean }>();
    for (const [key, state] of Object.entries(snapshot.counters)) {
      const current = this.counters.get(key),
        limit = this.counterDetails(key)[0];
      if (
        !current ||
        !state ||
        !Number.isSafeInteger(state.count) ||
        state.count < 0 ||
        state.count > limit ||
        typeof state.committed !== 'boolean' ||
        (state.committed && state.count !== limit)
      ) {
        throw Error('Invalid saved interaction ' + key);
      }
      updates.set(key, state);
    }
    if (updates.size !== this.counters.size) {
      throw Error('Incomplete composition snapshot');
    }
    for (const [key, state] of updates) {
      const current = this.counters.get(key)!;
      current.count = state.count;
      current.committed = current.committed || state.committed;
    }
  }
  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const unsubscribe of this.subscriptions) {
      unsubscribe();
    }
    this.subscriptions.length = 0;
    this.watchers.clear();
    this.cache.clear();
    this.seen.clear();
  }
}
