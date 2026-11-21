/** Pure JSON sheet specification; NOT coupled to character ownership, computational hierarchy, or a UI framework. */
import type { Engine } from './engine.js';
import { validateExpr } from './validate.js';
import type { Expr } from './types.js';
import type { Json, Scalar, Selector, Command, Change } from './types.js';

export type Binding =
  | { property: string; field: string; inspectInactive?: boolean }
  | { via: { property: string; field: string }; field: string; inspectInactive?: boolean };
export type Condition =
  | { kind: 'all' | 'any'; rules: Condition[] }
  | { kind: 'not'; rule: Condition }
  | {
      kind: 'field';
      bind: Binding;
      op: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'truthy' | 'exists';
      value?: Json;
    }
  | { kind: 'active'; property: string; expected?: boolean }
  | { kind: 'expanded'; element: string; expected?: boolean };
export type ElementSpec = {
  id: string;
  type: string;
  bind?: Binding;
  bindings?: Record<string, Binding>;
  text?: string;
  textTemplate?: string;
  children?: string[];
  expanded?: boolean;
  style?: string;
  icon?: string;
  animation?: string;
  visibleWhen?: Condition;
  selector?: Selector;
  collectionField?: string;
  order?: number;
  grid?: { row?: number; column?: number; span?: number };
  props?: Record<string, Json>;
  overrides?: Record<string, Json>;
  commands?: Record<string, Command[]>;
};
export type TabSpec = {
  id: string;
  title: string;
  elements: string[];
  icon?: string;
  columns?: 1 | 2 | 3;
};
export type SheetSpec = { id: string; tabs: TabSpec[]; elements: ElementSpec[]; version?: number };
export type Theme = {
  id: string;
  tokens: Record<string, string | number>;
  components?: Record<string, Record<string, Json>>;
  styles?: Record<string, Record<string, Json>>;
  animations?: Record<string, Record<string, Json>>;
};
export type ElementView = {
  id: string;
  type: string;
  visible: boolean;
  active?: boolean;
  expanded?: boolean;
  text?: string;
  value?: Json;
  values: Record<string, Json | undefined>;
  style: Record<string, Json>;
  icon?: string;
  animation?: string;
  children: string[];
  members?: string[];
  grid?: ElementSpec['grid'];
};
export type UIChange = {
  id: string;
  reason: 'data' | 'theme' | 'layout' | 'interaction' | 'structure';
  view: ElementView;
};
/** Compare rendered values, including JSON records, without comparing object identities. */
const sameDisplayValue = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }

  if (Array.isArray(left) !== Array.isArray(right)) {
    return false;
  }
  if (Array.isArray(left)) {
    const rightArray = right as unknown[];
    return (
      left.length === rightArray.length &&
      left.every((value, index) => sameDisplayValue(value, rightArray[index]))
    );
  }

  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = Object.keys(leftRecord);
  return (
    keys.length === Object.keys(rightRecord).length &&
    keys.every(
      key =>
        Object.prototype.hasOwnProperty.call(rightRecord, key) &&
        sameDisplayValue(leftRecord[key], rightRecord[key])
    )
  );
};

const key = (property: string, field: string) => `${property}.${field}`;

/** Comparisons in UI conditions are distinct from arithmetic Engine formulas. */
const compare = (left: unknown, operator: string, right: unknown): boolean => {
  switch (operator) {
    case 'eq':
      return Object.is(left, right);
    case 'ne':
      return !Object.is(left, right);
    case 'lt':
      return typeof left === 'number' && typeof right === 'number' && left < right;
    case 'lte':
      return typeof left === 'number' && typeof right === 'number' && left <= right;
    case 'gt':
      return typeof left === 'number' && typeof right === 'number' && left > right;
    case 'gte':
      return typeof left === 'number' && typeof right === 'number' && left >= right;
    case 'truthy':
      return Boolean(left);
    case 'exists':
      return left !== undefined && left !== null;
    default:
      return false;
  }
};

/** Layout can show the same property multiple times and can reference a property via a live slot ID. */
export class Presentation {
  readonly elements = new Map<string, ElementSpec>();
  readonly tabs = new Map<string, TabSpec>();
  readonly reverseBindings = new Map<string, Set<string>>();
  readonly listeners = new Map<string, Set<(change: UIChange) => void>>();
  private readonly layoutListeners = new Set<() => void>();
  private elementDependencies = new Map<string, Set<string>>();
  private indirectSourceDependencies = new Map<string, Set<string>>();
  private parentsByChild = new Map<string, Set<string>>();
  private expand = new Map<string, boolean>();
  private readonly dirty = new Set<string>();
  private readonly collectionAll = new Set<string>();
  private collectionByMetadata = new Map<string, Set<string>>();
  private collectionByField = new Map<string, Set<string>>();
  private readonly off: () => void;
  private theme: Theme;
  private alive = true;
  constructor(
    readonly engine: Engine,
    readonly sheet: SheetSpec,
    theme: Theme
  ) {
    this.theme = theme;
    for (const tab of sheet.tabs) {
      if (this.tabs.has(tab.id)) {
        throw Error(`Duplicate tab ${tab.id}`);
      }
      this.tabs.set(tab.id, structuredClone(tab));
    }
    for (const e of sheet.elements) {
      if (this.elements.has(e.id)) {
        throw Error(`Duplicate element ${e.id}`);
      }
      this.elements.set(e.id, structuredClone(e));
      this.expand.set(e.id, e.expanded ?? true);
    }
    this.validate();
    for (const element of this.elements.values()) {
      this.indexElement(element.id);
    }
    this.off = engine.subscribeChanges(changes => this.engineChanged(changes));
  }
  private validate() {
    for (const tab of this.tabs.values()) {
      for (const id of tab.elements) {
        if (!this.elements.has(id)) {
          throw Error(`Unknown element ${id} in tab ${tab.id}`);
        }
      }
    }
    this.parentsByChild.clear();
    for (const element of this.elements.values()) {
      for (const child of element.children ?? []) {
        if (!this.elements.has(child)) {
          throw Error(`Unknown UI child ${child}`);
        }
        let parents = this.parentsByChild.get(child);
        if (!parents) {
          this.parentsByChild.set(child, (parents = new Set()));
        }
        parents.add(element.id);
      }
    }
    const visiting = new Set<string>(),
      done = new Set<string>();
    const visit = (id: string) => {
      if (done.has(id)) {
        return;
      }
      if (visiting.has(id)) {
        throw Error(`UI element nesting cycle at ${id}`);
      }
      visiting.add(id);
      for (const child of this.elements.get(id)?.children ?? []) {
        visit(child);
      }
      visiting.delete(id);
      done.add(id);
    };
    for (const id of this.elements.keys()) {
      visit(id);
    }
  }
  private resolve(binding: Binding): string | undefined {
    if ('property' in binding) {
      return key(binding.property, binding.field);
    }
    const source = this.engine.read(key(binding.via.property, binding.via.field));
    return typeof source === 'string' && source ? key(source, binding.field) : undefined;
  }
  private read(binding: Binding, inspection = true): Json | undefined {
    const resolved = this.resolve(binding);
    if (!resolved) {
      return undefined;
    }
    const active = Boolean(this.engine.read(resolved) !== undefined);
    if (active) {
      return this.engine.read(resolved);
    }
    if (inspection && binding.inspectInactive !== false) {
      return this.engine.inspect(resolved).value;
    }
    return undefined;
  }
  private conditionRefs(
    condition: Condition | undefined,
    deps: Set<string>,
    indirect: Set<string>
  ) {
    if (!condition) {
      return;
    }
    switch (condition.kind) {
      case 'field':
        this.bindingRefs(condition.bind, deps, indirect);
        break;
      case 'active':
        deps.add(`@active:${condition.property}`);
        break;
      case 'expanded':
        deps.add(`@expanded:${condition.element}`);
        break;
      case 'not':
        this.conditionRefs(condition.rule, deps, indirect);
        break;
      case 'all':
      case 'any':
        for (const c of condition.rules) {
          this.conditionRefs(c, deps, indirect);
        }
        break;
    }
  }
  private bindingRefs(binding: Binding, deps: Set<string>, indirect: Set<string>) {
    if ('via' in binding) {
      const via = key(binding.via.property, binding.via.field);
      deps.add(via);
      indirect.add(via);
    }
    const resolved = this.resolve(binding);
    if (resolved) {
      deps.add(resolved);
      if (binding.inspectInactive !== false) {
        const i = resolved.lastIndexOf('.');
        deps.add(`@active:${resolved.slice(0, i)}`);
      }
    }
  }
  private deindexElement(id: string) {
    for (const dependency of this.elementDependencies.get(id) ?? []) {
      this.reverseBindings.get(dependency)?.delete(id);
    }
    this.elementDependencies.delete(id);
    this.indirectSourceDependencies.delete(id);
    this.collectionAll.delete(id);
    for (const set of this.collectionByMetadata.values()) {
      set.delete(id);
    }
    for (const set of this.collectionByField.values()) {
      set.delete(id);
    }
  }
  private indexElement(id: string) {
    this.deindexElement(id);
    const element = this.elements.get(id)!;
    const deps = new Set<string>(),
      indirect = new Set<string>();
    if (element.bind) {
      this.bindingRefs(element.bind, deps, indirect);
    }
    for (const binding of Object.values(element.bindings ?? {})) {
      this.bindingRefs(binding, deps, indirect);
    }
    if (element.bind && 'property' in element.bind) {
      deps.add(`@name:${element.bind.property}`);
    }
    this.conditionRefs(element.visibleWhen, deps, indirect);
    // A child changes visibility when its UI parent expands/collapses.
    for (const parent of this.parentsByChild.get(id) ?? []) {
      deps.add(`@expanded:${parent}`);
    }
    for (const dep of deps) {
      let members = this.reverseBindings.get(dep);
      if (!members) {
        this.reverseBindings.set(dep, (members = new Set()));
      }
      members.add(id);
    }
    this.elementDependencies.set(id, deps);
    if (indirect.size) {
      this.indirectSourceDependencies.set(id, indirect);
    }
    if (element.selector) {
      this.collectionAll.add(id);
      for (const field of Object.keys(element.selector.where)) {
        let ids = this.collectionByMetadata.get(field);
        if (!ids) {
          this.collectionByMetadata.set(field, (ids = new Set()));
        }
        ids.add(id);
      }
      for (const field of Object.keys(element.selector.fields ?? {})) {
        let ids = this.collectionByField.get(field);
        if (!ids) {
          this.collectionByField.set(field, (ids = new Set()));
        }
        ids.add(id);
      }
    }
  }
  private check(condition: Condition | undefined): boolean {
    if (!condition) {
      return true;
    }
    switch (condition.kind) {
      case 'all':
        return condition.rules.every(c => this.check(c));
      case 'any':
        return condition.rules.some(c => this.check(c));
      case 'not':
        return !this.check(condition.rule);
      case 'field':
        return compare(this.read(condition.bind, false), condition.op, condition.value);
      case 'active':
        return this.engine.active(condition.property) === (condition.expected ?? true);
      case 'expanded':
        return this.expanded(condition.element) === (condition.expected ?? true);
    }
  }
  private visibleWithParents(id: string, seen = new Set<string>()): boolean {
    if (seen.has(id)) {
      return true;
    }
    seen.add(id);
    const e = this.elements.get(id)!;
    if (!this.check(e.visibleWhen)) {
      return false;
    }
    for (const parent of this.parentsByChild.get(id) ?? []) {
      if (!this.expanded(parent) || !this.visibleWithParents(parent, seen)) {
        return false;
      }
    }
    return true;
  }
  expanded(id: string) {
    return this.expand.get(id) ?? true;
  }
  view(id: string): ElementView {
    const e = this.elements.get(id);
    if (!e) {
      throw Error(`Unknown UI element ${id}`);
    }
    const values: Record<string, Json | undefined> = {};
    for (const [name, binding] of Object.entries(e.bindings ?? {})) {
      values[name] = this.read(binding);
    }
    const base = this.theme.components?.[e.type] ?? {};
    const named = e.style ? (this.theme.styles?.[e.style] ?? {}) : {};
    const style = { ...base, ...named, ...e.overrides };
    let text = e.text;
    if (text === undefined && e.bind && 'property' in e.bind) {
      text = this.engine.getPropertyName(e.bind.property);
    }
    if (e.textTemplate) {
      text = e.textTemplate.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name: string) =>
        String(values[name] ?? '')
      );
    }
    const own = e.bind ? ('property' in e.bind ? e.bind.property : undefined) : undefined;
    return {
      id,
      type: e.type,
      visible: this.visibleWithParents(id),
      active: own ? this.engine.active(own) : undefined,
      expanded: e.children?.length ? this.expanded(id) : undefined,
      text,
      value: e.bind ? this.read(e.bind) : undefined,
      values,
      style,
      icon: e.icon,
      animation: e.animation,
      children: this.expanded(id) ? [...(e.children ?? [])] : [],
      members: e.selector ? this.engine.select(e.selector) : undefined,
      grid: e.grid
    };
  }
  /** Emitted only for elements whose dependencies were affected. */
  subscribe(id: string, callback: (change: UIChange) => void): () => void {
    if (!this.elements.has(id)) {
      throw Error(`Unknown UI element ${id}`);
    }
    // Materialize current dependency cache so derived fields can be precisely invalidated.
    this.view(id);
    let listeners = this.listeners.get(id);
    if (!listeners) {
      this.listeners.set(id, (listeners = new Set()));
    }
    listeners.add(callback);
    return () => {
      listeners!.delete(callback);
      if (!listeners!.size) {
        this.listeners.delete(id);
      }
    };
  }
  subscribeLayout(fn: () => void): () => void {
    this.layoutListeners.add(fn);
    return () => this.layoutListeners.delete(fn);
  }
  private layoutChanged() {
    for (const fn of [...this.layoutListeners]) {
      fn();
    }
  }
  private notify(id: string, reason: UIChange['reason']) {
    if (!this.elements.has(id)) {
      return;
    }
    this.dirty.add(id);
    const subscribers = this.listeners.get(id);
    if (subscribers?.size) {
      const change = { id, reason, view: this.view(id) };
      for (const callback of [...subscribers]) {
        callback(change);
      }
    }
  }
  private engineChanged(changes: readonly Change[]) {
    if (!this.alive) {
      return;
    }
    const affected = new Set<string>();
    for (const change of changes) {
      // Display subscriptions are not a second calculation dependency graph:
      // a property read or invalidation is not an observable value transition.
      if (change.kind === 'value' && sameDisplayValue(change.old, change.value)) {
        continue;
      }
      for (const id of this.reverseBindings.get(change.path) ?? []) {
        affected.add(id);
      }
      if (change.property && (change.kind === 'activation' || change.kind === 'structure')) {
        for (const id of this.reverseBindings.get(`@active:${change.property}`) ?? []) {
          affected.add(id);
        }
        for (const id of this.collectionAll) {
          affected.add(id);
        }
      }
      if (change.kind === 'metadata') {
        for (const id of this.collectionByMetadata.get(change.field ?? '') ?? []) {
          affected.add(id);
        }
      }
      if (change.kind === 'value') {
        for (const id of this.collectionByField.get(change.field ?? '') ?? []) {
          affected.add(id);
        }
      }
      // A fixed binding to a property will start/stop working as properties are created/removed.
      if (change.kind === 'structure') {
        for (const [dep, ids] of this.reverseBindings) {
          if (dep.startsWith(`${change.property}.`)) {
            for (const id of ids) {
              affected.add(id);
            }
          }
        }
      }
    }
    // Re-index only the elements whose dynamic property-ID sources actually changed.
    // Fixed bindings and selector collections already have stable reverse indexes.
    const paths = new Set(
      changes
        .filter(change => change.kind !== 'value' || !sameDisplayValue(change.old, change.value))
        .map(change => change.path)
    );
    for (const id of affected) {
      if ([...(this.indirectSourceDependencies.get(id) ?? [])].some(dep => paths.has(dep))) {
        this.indexElement(id);
      }
    }
    for (const id of affected) {
      this.notify(id, 'data');
    }
  }
  takeDirty() {
    const result = [...this.dirty];
    this.dirty.clear();
    return result;
  }
  setTheme(theme: Theme) {
    this.theme = theme;
    for (const id of this.listeners.keys()) {
      this.notify(id, 'theme');
    }
  }
  setExpanded(id: string, value: boolean) {
    if (!this.elements.has(id)) {
      throw Error(`Unknown UI element ${id}`);
    }
    if (this.expanded(id) === value) {
      return;
    }
    this.expand.set(id, value);
    this.notify(id, 'interaction');
    for (const child of this.descendants(id)) {
      this.notify(child, 'interaction');
    }
  }
  private descendants(id: string): Set<string> {
    const all = new Set<string>(),
      stack = [...(this.elements.get(id)?.children ?? [])];
    while (stack.length) {
      const next = stack.pop()!;
      if (all.has(next)) {
        continue;
      }
      all.add(next);
      stack.push(...(this.elements.get(next)?.children ?? []));
    }
    return all;
  }
  /** Add or rename tabs independently of character state. */
  addTab(input: TabSpec): void {
    if (
      !input ||
      typeof input.id !== 'string' ||
      !input.id.trim() ||
      typeof input.title !== 'string' ||
      !input.title.trim()
    ) {
      throw Error('Invalid tab');
    }
    if (this.tabs.has(input.id)) {
      throw Error('Duplicate UI tab ' + input.id);
    }
    if (this.tabs.size >= 64) {
      throw Error('UI tab limit reached');
    }
    if (input.elements?.length) {
      throw Error('Create an empty tab, then add its elements');
    }
    this.tabs.set(input.id, structuredClone({ ...input, elements: [] }));
    this.layoutChanged();
  }
  /** Browser sheet grid setting, not a game Engine property. */
  setTabColumns(id: string, columns: 1 | 2 | 3): void {
    if (![1, 2, 3].includes(columns)) {
      throw Error('Tab columns must be 1, 2 or 3');
    }
    const tab = this.tabs.get(id);
    if (!tab) {
      throw Error('Unknown UI tab ' + id);
    }
    tab.columns = columns;
    this.layoutChanged();
  }
  renameTab(id: string, title: string): void {
    if (typeof title !== 'string' || !title.trim() || title.length > 128) {
      throw Error('Invalid tab title');
    }
    const tab = this.tabs.get(id);
    if (!tab) {
      throw Error('Unknown UI tab ' + id);
    }
    tab.title = title.trim();
    this.layoutChanged();
  }
  removeTab(id: string): void {
    const tab = this.tabs.get(id);
    if (!tab) {
      throw Error('Unknown UI tab ' + id);
    }
    if (this.tabs.size <= 1) {
      throw Error('At least one UI tab is required');
    }
    if (tab.elements.length) {
      throw Error('Move or remove elements before deleting this tab');
    }
    this.tabs.delete(id);
    this.layoutChanged();
  }
  /** Editable sheet structure without changing engine properties or calculation dependencies. */
  updateElement(element: ElementSpec) {
    if (!this.elements.has(element.id)) {
      throw Error(`Unknown UI element ${element.id}`);
    }
    const before = this.elements.get(element.id)!;
    const childrenChanged =
      JSON.stringify(before.children ?? []) !== JSON.stringify(element.children ?? []);
    this.elements.set(element.id, structuredClone(element));
    if (childrenChanged) {
      try {
        this.validate();
      } catch (e) {
        this.elements.set(element.id, before);
        this.validate();
        throw e;
      }
      // The edited edge changes only the immediate children's reverse binding dependencies.
      for (const child of new Set([...(before.children ?? []), ...(element.children ?? [])])) {
        this.indexElement(child);
      }
    }
    this.indexElement(element.id);
    this.notify(element.id, 'layout');
    // A changed parent visibility condition affects descendants without editing their bindings.
    const affected = this.descendants(element.id);
    if (childrenChanged) {
      for (const former of before.children ?? []) {
        affected.add(former);
        for (const descendant of this.descendants(former)) {
          affected.add(descendant);
        }
      }
    }
    for (const child of affected) {
      this.notify(child, 'layout');
    }
    this.layoutChanged();
  }
  /** Sheet-editing commands modify presentation only; no property calculation or character revision. */
  addElement(element: ElementSpec, tabId: string, index?: number): void {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      throw Error(`Unknown UI tab ${tabId}`);
    }
    if (this.elements.has(element.id)) {
      throw Error(`Duplicate UI element ${element.id}`);
    }
    const cloned = structuredClone(element);
    this.elements.set(element.id, cloned);
    const at = Math.max(0, Math.min(index ?? tab.elements.length, tab.elements.length));
    tab.elements.splice(at, 0, element.id);
    try {
      this.validate();
    } catch (e) {
      tab.elements.splice(at, 1);
      this.elements.delete(element.id);
      this.validate();
      throw e;
    }
    this.expand.set(element.id, element.expanded ?? true);
    this.indexElement(element.id);
    for (const child of element.children ?? []) {
      this.indexElement(child);
      this.notify(child, 'layout');
    }
    this.notify(element.id, 'layout');
    this.layoutChanged();
  }
  /** Move a displayed element between tabs or reorder inside a tab. Its binding stays unchanged. */
  moveElement(id: string, tabId: string, index: number): void {
    if (!this.elements.has(id)) {
      throw Error(`Unknown UI element ${id}`);
    }
    const target = this.tabs.get(tabId);
    if (!target) {
      throw Error(`Unknown UI tab ${tabId}`);
    }
    if (!Number.isSafeInteger(index)) {
      throw Error('Invalid UI position');
    }
    for (const tab of this.tabs.values()) {
      tab.elements = tab.elements.filter(element => element !== id);
    }
    for (const element of this.elements.values()) {
      if (element.children?.includes(id)) {
        element.children = element.children.filter(child => child !== id);
      }
    }
    this.validate();
    target.elements.splice(Math.max(0, Math.min(index, target.elements.length)), 0, id);
    this.validate();
    this.indexElement(id);
    this.notify(id, 'layout');
    this.layoutChanged();
  }
  /** A separate presentation-only admission predicate, never an inventory rule.
   * These references describe the dragged UI element and its destination:
   * drag.id/type, container.id/type/childCount/nextCount, and scalar props.
   * No user-defined JavaScript or direct Engine field evaluation is permitted. */
  canNestElement(id: string, parentId: string): boolean {
    const dragged = this.elements.get(id),
      target = this.elements.get(parentId);
    if (!dragged || !target || id === parentId || this.descendants(id).has(parentId)) {
      return false;
    }
    if (target.props?.dropTargetEnabled !== true) {
      return false;
    }
    const accepted = target.props?.acceptedElementTypes;
    if (Array.isArray(accepted) && accepted.length && !accepted.includes(dragged.type)) {
      return false;
    }
    const rule = target.props?.dropWhen;
    if (rule === undefined) {
      return true;
    }
    validateExpr(rule);
    const currentCount = target.children?.length ?? 0;
    const nextCount = currentCount + (target.children?.includes(id) ? 0 : 1);
    const values: Record<string, Json> = {
      'drag.id': id,
      'drag.type': dragged.type,
      'container.id': parentId,
      'container.type': target.type,
      'container.childCount': currentCount,
      'container.nextCount': nextCount
    };
    const resolve = (reference: string): Json | undefined => {
      if (Object.prototype.hasOwnProperty.call(values, reference)) {
        return values[reference];
      }
      const dot = reference.startsWith('drag.props.')
        ? 'drag.props.'
        : reference.startsWith('container.props.')
          ? 'container.props.'
          : null;
      if (dot) {
        const key = reference.slice(dot.length);
        if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(key)) {
          throw Error('Invalid UI drop property reference: ' + reference);
        }
        const props = dot === 'drag.props.' ? dragged.props : target.props;
        const value = props?.[key];
        return value === undefined ? null : value;
      }
      throw Error('Unsupported UI drop reference: ' + reference);
    };
    return (
      this.engine.eval(rule as Expr, { resolve: (_kind, reference) => resolve(reference) }) === true
    );
  }
  /** Nest a UI element inside a configured drop target. Sheet hierarchy remains
   * presentation-only: no character property is moved or recalculated. */
  nestElement(id: string, parentId: string, index?: number): void {
    if (!this.elements.has(id) || !this.elements.has(parentId)) {
      throw Error('Unknown UI element');
    }
    if (id === parentId || this.descendants(id).has(parentId)) {
      throw Error('UI nesting cycle');
    }
    const target = this.elements.get(parentId)!;
    if (target.props?.dropTargetEnabled !== true) {
      throw Error('This UI element is not a drop container');
    }
    const accepted = target.props?.acceptedElementTypes;
    if (
      Array.isArray(accepted) &&
      accepted.length &&
      !accepted.includes(this.elements.get(id)!.type)
    ) {
      throw Error('This UI container rejects that element type');
    }
    if (!this.canNestElement(id, parentId)) {
      throw Error('UI drop admission condition rejected this element');
    }
    const previousTabs = new Map([...this.tabs].map(([key, tab]) => [key, [...tab.elements]]));
    const previousChildren = new Map(
      [...this.elements].map(([key, element]) => [key, [...(element.children ?? [])]])
    );
    try {
      for (const tab of this.tabs.values()) {
        tab.elements = tab.elements.filter(x => x !== id);
      }
      for (const element of this.elements.values()) {
        if (element.children) {
          element.children = element.children.filter(x => x !== id);
        }
      }
      const children = target.children ?? (target.children = []);
      children.splice(Math.max(0, Math.min(index ?? children.length, children.length)), 0, id);
      this.validate();
    } catch (error) {
      for (const [key, ids] of previousTabs) {
        this.tabs.get(key)!.elements = ids;
      }
      for (const [key, ids] of previousChildren) {
        this.elements.get(key)!.children = ids;
      }
      this.validate();
      throw error;
    }
    this.indexElement(id);
    this.notify(id, 'layout');
    this.notify(parentId, 'layout');
    this.layoutChanged();
  }
  /** Remove a visual element without deleting the underlying character property. */
  removeElement(id: string): void {
    const element = this.elements.get(id);
    if (!element) {
      throw Error(`Unknown UI element ${id}`);
    }
    const priorParents = [...(this.parentsByChild.get(id) ?? [])];
    for (const tab of this.tabs.values()) {
      tab.elements = tab.elements.filter(element => element !== id);
    }
    for (const parent of priorParents) {
      const node = this.elements.get(parent)!;
      node.children = node.children?.filter(child => child !== id);
    }
    const orphans = [...(element.children ?? [])];
    this.deindexElement(id);
    this.elements.delete(id);
    this.expand.delete(id);
    this.listeners.delete(id);
    this.dirty.delete(id);
    this.validate();
    for (const target of new Set([...priorParents, ...orphans])) {
      this.indexElement(target);
      this.notify(target, 'layout');
    }
    this.layoutChanged();
  }
  /** UI click and commands are explicitly wired; an inactive property's actions do not execute. */
  dispatch(id: string, action: string): boolean {
    const element = this.elements.get(id);
    if (!element) {
      throw Error(`Unknown UI element ${id}`);
    }
    if (!this.visibleWithParents(id)) {
      return false;
    }
    if (element.bind) {
      const resolved = this.resolve(element.bind);
      if (resolved) {
        const prop = resolved.slice(0, resolved.lastIndexOf('.'));
        if (!this.engine.active(prop)) {
          return false;
        }
      }
    }
    const commands = element.commands?.[action];
    if (!commands?.length) {
      return false;
    }
    this.engine.transaction(() => {
      for (const command of commands) {
        this.engine.command(command);
      }
    });
    return true;
  }
  exportLayout(): SheetSpec {
    return {
      id: this.sheet.id,
      version: this.sheet.version ?? 1,
      tabs: [...this.tabs.values()].map(t => structuredClone(t)),
      elements: [...this.elements.values()].map(e => ({
        ...structuredClone(e),
        expanded: this.expand.get(e.id)
      }))
    };
  }
  dispose() {
    this.alive = false;
    this.off();
    this.listeners.clear();
    this.layoutListeners.clear();
    this.reverseBindings.clear();
    this.elementDependencies.clear();
    this.indirectSourceDependencies.clear();
  }
}
