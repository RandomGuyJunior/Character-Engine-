/** Authoring-only document editor for CompositionSpec.
 * Structural sharing, bounded undo/redo and no DOM/Engine dependency in the edit hot path.
 * The preview adapter is independent and consumes exported immutable snapshots.
 */
import type {
  CompositionSpec,
  VisualNode,
  VisualMapping,
  VisualTrack,
  VisualTimeline,
  VisualTrigger
} from './visual-composition.js';

export type CollectionName = 'nodes' | 'mappings' | 'tracks' | 'timelines' | 'triggers';
export type EditableItem =
  | VisualNode
  | VisualMapping
  | VisualTrack
  | VisualTimeline
  | VisualTrigger;
export type EditorChange = {
  revision: number;
  collection: CollectionName;
  id: string;
  kind: 'insert' | 'update' | 'remove' | 'rename' | 'move' | 'undo' | 'redo' | 'replace';
};
type State = { spec: CompositionSpec; revision: number; change: EditorChange };
const collections: readonly CollectionName[] = [
  'nodes',
  'mappings',
  'tracks',
  'timelines',
  'triggers'
];
const validId = (s: string) => typeof s === 'string' && !!s && s.length <= 256;
const deepCopy = <T>(x: T): T => structuredClone(x);

/**
 * Edits are copy-on-write at collection granularity, not a clone of the entire
 * document. History stores shared immutable revisions, bounded to maxHistory.
 * Returned document snapshots are cloned to prevent callers from mutating history.
 */
export class CompositionEditor {
  private state: CompositionSpec;
  private readonly past: State[] = [];
  private readonly future: State[] = [];
  private readonly listeners = new Set<(change: EditorChange) => void>();
  private readonly historyLimit: number;
  private editing = false;
  private revisionNumber = 0;
  constructor(initial: CompositionSpec, options: { maxHistory?: number } = {}) {
    this.historyLimit = options.maxHistory ?? 100;
    if (
      !Number.isSafeInteger(this.historyLimit) ||
      this.historyLimit < 0 ||
      this.historyLimit > 1000
    ) {
      throw Error('Invalid editor history limit');
    }
    if (!initial || initial.version !== 1 || !Array.isArray(initial.nodes)) {
      throw Error('Invalid composition document');
    }
    this.state = deepCopy(initial);
    this.uniqueIds(this.state);
  }
  get revision() {
    return this.revisionNumber;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  get historySize() {
    return this.past.length;
  }
  get snapshot(): CompositionSpec {
    return deepCopy(this.state);
  }
  subscribe(callback: (change: EditorChange) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  private emit(change: EditorChange) {
    for (const callback of [...this.listeners]) {
      callback(change);
    }
  }
  private list<T extends EditableItem>(spec: CompositionSpec, collection: CollectionName): T[] {
    return (spec[collection] ?? []) as T[];
  }
  private uniqueIds(spec: CompositionSpec) {
    for (const collection of collections) {
      const seen = new Set<string>();
      for (const item of this.list(spec, collection)) {
        if (!validId(item.id) || seen.has(item.id)) {
          throw Error('Invalid or duplicate ' + collection + ' ID: ' + item.id);
        }
        seen.add(item.id);
      }
    }
  }
  /** One atomic document edit, with no revalidation or subscriptions per animation frame. */
  private commit(
    collection: CollectionName,
    id: string,
    kind: EditorChange['kind'],
    modify: (before: CompositionSpec) => CompositionSpec
  ) {
    if (this.editing) {
      throw Error('Nested editor edit');
    }
    this.editing = true;
    try {
      const candidate = modify(this.state);
      if (candidate === this.state) {
        return false;
      }
      this.uniqueIds(candidate);
      const previous = this.state;
      this.state = candidate;
      const rev = ++this.revisionNumber;
      this.past.push({
        spec: previous,
        revision: rev - 1,
        change: { revision: rev, collection, id, kind }
      });
      if (this.past.length > this.historyLimit) {
        this.past.shift();
      }
      this.future.length = 0;
      this.emit({ revision: rev, collection, id, kind });
      return true;
    } finally {
      this.editing = false;
    }
  }
  /** Read one collection without cloning the entire document. Useful for large inspectors. */
  items<T extends EditableItem>(collection: CollectionName): T[] {
    return this.list<T>(this.state, collection).map(item => deepCopy(item));
  }
  count(collection: CollectionName): number {
    return this.list(this.state, collection).length;
  }
  get<T extends EditableItem>(collection: CollectionName, id: string): T | undefined {
    const item = this.list<T>(this.state, collection).find(entry => entry.id === id);
    return item ? deepCopy(item) : undefined;
  }
  /** Update one item by ID. ID changes must use rename to preserve references. */
  update<T extends EditableItem>(
    collection: CollectionName,
    id: string,
    patch: Partial<T>
  ): boolean {
    if ('id' in patch && patch.id !== id) {
      throw Error('Use rename to change an ID');
    }
    return this.commit(collection, id, 'update', before => {
      const list = this.list<T>(before, collection),
        i = list.findIndex(v => v.id === id);
      if (i < 0) {
        throw Error('Unknown ' + collection + ' ' + id);
      }
      const updated = { ...list[i], ...deepCopy(patch) };
      if (JSON.stringify(updated) === JSON.stringify(list[i])) {
        return before;
      }
      return { ...before, [collection]: list.map((item, j) => (j === i ? updated : item)) };
    });
  }
  /** Replace the complete configuration for one item, allowing fields to be removed. */
  replaceItem<T extends EditableItem>(
    collection: CollectionName,
    id: string,
    replacement: T
  ): boolean {
    if (replacement.id !== id) {
      throw Error('Use rename to change an ID');
    }
    return this.commit(collection, id, 'update', before => {
      const list = this.list<T>(before, collection),
        index = list.findIndex(x => x.id === id);
      if (index < 0) {
        throw Error('Unknown ' + collection + ' ' + id);
      }
      if (JSON.stringify(list[index]) === JSON.stringify(replacement)) {
        return before;
      }
      const next = {
        ...before,
        [collection]: list.map((item, i) => (i === index ? deepCopy(replacement) : item))
      };
      this.verifyReferences(next);
      return next;
    });
  }
  insert<T extends EditableItem>(collection: CollectionName, value: T, index?: number): boolean {
    if (!validId(value.id)) {
      throw Error('Invalid ID');
    }
    return this.commit(collection, value.id, 'insert', before => {
      const list = this.list<T>(before, collection);
      if (list.some(x => x.id === value.id)) {
        throw Error('Duplicate ' + collection + ' ' + value.id);
      }
      if (
        index !== undefined &&
        (!Number.isSafeInteger(index) || index < 0 || index > list.length)
      ) {
        throw Error('Invalid insertion index');
      }
      const next = list.slice();
      next.splice(index ?? next.length, 0, deepCopy(value));
      return { ...before, [collection]: next };
    });
  }
  /**
   * Removal is conservative by default. Referenced nodes/tracks/timelines
   * cannot disappear without an explicit cascade operation.
   */
  remove(collection: CollectionName, id: string, cascade = false): boolean {
    return this.commit(collection, id, 'remove', before => {
      if (!this.list(before, collection).some(x => x.id === id)) {
        throw Error('Unknown ' + collection + ' ' + id);
      }
      const next: CompositionSpec = {
        ...before,
        [collection]: this.list(before, collection).filter(x => x.id !== id)
      };
      if (collection === 'nodes') {
        const children = (before.nodes ?? []).filter(x => x.parent === id);
        if (children.length && !cascade) {
          throw Error('Node has children');
        }
        const subtree = new Set<string>([id]);
        if (cascade) {
          let changed = true;
          while (changed) {
            changed = false;
            for (const n of before.nodes) {
              if (n.parent && subtree.has(n.parent) && !subtree.has(n.id)) {
                subtree.add(n.id);
                changed = true;
              }
            }
          }
        }
        next.nodes = before.nodes.filter(n => !subtree.has(n.id));
        if (cascade) {
          next.mappings = (before.mappings ?? []).filter(x => !subtree.has(x.target.node));
          const removedTracks = new Set(
            (before.tracks ?? []).filter(x => subtree.has(x.node)).map(x => x.id)
          );
          next.tracks = (before.tracks ?? []).filter(x => !removedTracks.has(x.id));
          next.timelines = (before.timelines ?? []).map(t => ({
            ...t,
            steps: t.steps.filter(x => !removedTracks.has(x.track))
          }));
          next.triggers = (before.triggers ?? [])
            .filter(t => !subtree.has(t.node))
            .map(t => ({ ...t, actions: this.filterActions(t.actions, removedTracks) }));
        }
      }
      if (collection === 'tracks' && cascade) {
        next.timelines = (before.timelines ?? []).map(x => ({
          ...x,
          steps: x.steps.filter(s => s.track !== id)
        }));
        next.triggers = (before.triggers ?? []).map(x => ({
          ...x,
          actions: this.filterActions(x.actions, new Set([id]))
        }));
      }
      if (collection === 'timelines' && cascade) {
        next.triggers = (before.triggers ?? []).map(t => ({
          ...t,
          actions: this.filterActions(t.actions, new Set(), new Set([id]))
        }));
      }
      this.verifyReferences(next);
      return next;
    });
  }
  private filterActions(
    actions: VisualTrigger['actions'],
    tracks: Set<string>,
    timelines = new Set<string>()
  ): VisualTrigger['actions'] {
    return actions.flatMap((action): VisualTrigger['actions'] => {
      if (action.kind === 'counter') {
        return [
          { ...action, onComplete: this.filterActions(action.onComplete, tracks, timelines) }
        ];
      }
      if (action.kind === 'timeline' && timelines.has(action.timeline)) {
        return [];
      }
      if (
        ['play', 'pause', 'reverse', 'cancel'].includes(action.kind) &&
        'track' in action &&
        tracks.has(action.track)
      ) {
        return [];
      }
      return [action];
    });
  }
  /** Referential integrity is structural and only checked during edits. */
  private verifyReferences(spec: CompositionSpec) {
    const nodes = new Set(spec.nodes.map(x => x.id)),
      tracks = new Set((spec.tracks ?? []).map(x => x.id));
    const timelines = new Set((spec.timelines ?? []).map(x => x.id));
    for (const node of spec.nodes) {
      if (node.parent && !nodes.has(node.parent)) {
        throw Error('Missing node parent ' + node.parent);
      }
    }
    for (const node of spec.nodes) {
      const seen = new Set<string>();
      let p: VisualNode | undefined = node;
      while (p) {
        if (seen.has(p.id)) {
          throw Error('Node hierarchy cycle');
        }
        seen.add(p.id);
        p = p.parent ? spec.nodes.find(x => x.id === p!.parent) : undefined;
      }
    }
    for (const m of spec.mappings ?? []) {
      if (!nodes.has(m.target.node)) {
        throw Error('Missing mapping target ' + m.target.node);
      }
    }
    for (const track of spec.tracks ?? []) {
      if (!nodes.has(track.node)) {
        throw Error('Missing animation target ' + track.node);
      }
    }
    for (const tl of spec.timelines ?? []) {
      for (const step of tl.steps) {
        if (!tracks.has(step.track)) {
          throw Error('Missing timeline track ' + step.track);
        }
      }
    }
    const verifyActions = (actions: VisualTrigger['actions']): void => {
      for (const action of actions) {
        if (action.kind === 'counter') {
          verifyActions(action.onComplete);
        } else if (action.kind === 'timeline' && !timelines.has(action.timeline)) {
          throw Error('Missing timeline ' + action.timeline);
        } else if ('track' in action && !tracks.has(action.track)) {
          throw Error('Missing trigger track ' + action.track);
        }
      }
    };
    for (const t of spec.triggers ?? []) {
      if (!nodes.has(t.node)) {
        throw Error('Missing trigger target ' + t.node);
      }
      verifyActions(t.actions);
    }
  }
  move(id: string, parent?: string, index?: number): boolean {
    return this.commit('nodes', id, 'move', before => {
      const list = before.nodes,
        i = list.findIndex(n => n.id === id);
      if (i < 0) {
        throw Error('Unknown node ' + id);
      }
      if (parent && !list.some(n => n.id === parent)) {
        throw Error('Unknown new parent ' + parent);
      }
      if (parent === id) {
        throw Error('Node cannot contain itself');
      }
      let updated = list.map(n => (n.id === id ? { ...n, parent } : n));
      if (index !== undefined) {
        if (!Number.isSafeInteger(index) || index < 0 || index >= updated.length) {
          throw Error('Invalid node order');
        }
        const [item] = updated.splice(i, 1);
        updated.splice(index, 0, item);
      }
      const next = { ...before, nodes: updated };
      this.verifyReferences(next);
      return next;
    });
  }
  rename(collection: CollectionName, oldId: string, newId: string): boolean {
    if (!validId(newId)) {
      throw Error('Invalid new ID');
    }
    if (oldId === newId) {
      return false;
    }
    return this.commit(collection, oldId, 'rename', before => {
      const list = this.list(before, collection);
      if (!list.some(x => x.id === oldId)) {
        throw Error('Unknown ' + collection + ' ' + oldId);
      }
      if (list.some(x => x.id === newId)) {
        throw Error('Duplicate ' + collection + ' ' + newId);
      }
      const next: CompositionSpec = {
        ...before,
        [collection]: list.map(x => (x.id === oldId ? { ...x, id: newId } : x))
      };
      if (collection === 'nodes') {
        next.nodes = (next.nodes ?? []).map(x =>
          x.parent === oldId ? { ...x, parent: newId } : x
        );
        next.mappings = (before.mappings ?? []).map(m =>
          m.target.node === oldId ? { ...m, target: { ...m.target, node: newId } } : m
        );
        next.tracks = (before.tracks ?? []).map(t =>
          t.node === oldId ? { ...t, node: newId } : t
        );
        next.triggers = (before.triggers ?? []).map(t =>
          t.node === oldId ? { ...t, node: newId } : t
        );
      }
      if (collection === 'tracks') {
        next.timelines = (before.timelines ?? []).map(t => ({
          ...t,
          steps: t.steps.map(x => (x.track === oldId ? { ...x, track: newId } : x))
        }));
        next.triggers = (before.triggers ?? []).map(t => ({
          ...t,
          actions: this.renameActions(t.actions, 'track', oldId, newId)
        }));
      }
      if (collection === 'timelines') {
        next.triggers = (before.triggers ?? []).map(t => ({
          ...t,
          actions: this.renameActions(t.actions, 'timeline', oldId, newId)
        }));
      }
      this.verifyReferences(next);
      return next;
    });
  }
  private renameActions(
    actions: VisualTrigger['actions'],
    kind: 'track' | 'timeline',
    oldId: string,
    newId: string
  ): VisualTrigger['actions'] {
    return actions.map(action => {
      if (action.kind === 'counter') {
        return { ...action, onComplete: this.renameActions(action.onComplete, kind, oldId, newId) };
      }
      if (kind === 'timeline' && action.kind === 'timeline' && action.timeline === oldId) {
        return { ...action, timeline: newId };
      }
      if (kind === 'track' && 'track' in action && action.track === oldId) {
        return { ...action, track: newId };
      }
      return action;
    });
  }
  replace(spec: CompositionSpec): boolean {
    if (!spec || spec.version !== 1 || !Array.isArray(spec.nodes)) {
      throw Error('Invalid imported composition');
    }
    return this.commit('nodes', '*', 'replace', () => {
      const copy = deepCopy(spec);
      this.uniqueIds(copy);
      this.verifyReferences(copy);
      return copy;
    });
  }
  undo(): boolean {
    const previous = this.past.pop();
    if (!previous) {
      return false;
    }
    this.future.push({ spec: this.state, revision: this.revisionNumber, change: previous.change });
    this.state = previous.spec;
    this.emit({
      revision: ++this.revisionNumber,
      collection: previous.change.collection,
      id: previous.change.id,
      kind: 'undo'
    });
    return true;
  }
  redo(): boolean {
    const next = this.future.pop();
    if (!next) {
      return false;
    }
    this.past.push({ spec: this.state, revision: this.revisionNumber, change: next.change });
    this.state = next.spec;
    this.emit({
      revision: ++this.revisionNumber,
      collection: next.change.collection,
      id: next.change.id,
      kind: 'redo'
    });
    return true;
  }
  /** Export is intentionally a pure data operation; no gameplay Engine mutations. */
  exportJSON(spaces = 2): string {
    this.verifyReferences(this.state);
    return JSON.stringify(this.state, null, spaces);
  }
}
