/** JSON-compatible, runtime-independent configuration; no Ajourney-specific stat or damage keywords. */
export type Scalar = number | string | boolean | null;
export type Json = Scalar | Json[] | { [key: string]: Json };
export type FieldType = 'number' | 'string' | 'boolean' | 'json';
export type Expr =
  | { const: Json }
  | { ref: string }
  | { payload: string }
  | { actor: 'source' | 'target' }
  | { selection: { slot: string; index?: number } }
  | { self: string }
  | { source: string }
  | { target: string }
  | {
      op:
        | 'add'
        | 'sub'
        | 'mul'
        | 'div'
        | 'floor'
        | 'ceil'
        | 'min'
        | 'max'
        | 'eq'
        | 'ne'
        | 'lt'
        | 'lte'
        | 'gt'
        | 'gte'
        | 'and'
        | 'or'
        | 'not'
        | 'if'
        | 'coalesce'
        | 'abs'
        | 'neg'
        | 'concat';
      args: Expr[];
    };
export type FieldSpec = { type: FieldType; value?: Json; formula?: Expr };
export type PropertySpec = {
  id: string;
  name?: string;
  parent?: string;
  owner?: string;
  definitionId?: string;
  fields: Record<string, FieldSpec>;
  metadata?: Record<string, Scalar>;
  enabled?: boolean;
};
export type Property = PropertySpec & {
  enabled: boolean;
  suppressions: Set<string>;
  last: Map<string, Json | undefined>;
  dirty: Set<string>;
  children: Set<string>;
};
export type Selector = {
  where: Record<string, Scalar>;
  fields?: Record<string, Scalar>;
  activeOnly?: boolean;
};
export type Modifier = {
  id: string;
  source: string;
  mode: 'add' | 'replace' | 'max' | 'min';
  amount: Expr;
  order?: number;
} & (
  | { target: string; selector?: never; field?: never }
  | { selector: Selector; field: string; target?: never }
);
export type Change = {
  kind: 'value' | 'activation' | 'structure' | 'metadata' | 'parent' | 'name';
  path: string;
  old?: Json;
  value?: Json;
  property?: string;
  field?: string;
  source?: string;
};
export type Diagnostic = { code: string; message: string; property?: string; path?: string };
export type ChangeTrigger = {
  kind: 'field';
  path: string;
  test:
    | 'changed'
    | 'increased'
    | 'decreased'
    | 'becomes'
    | 'appears'
    | 'disappears'
    | 'crossesAbove'
    | 'crossesBelow';
  value?: Json;
};
export type EventTrigger = ChangeTrigger | { kind: 'manual' };
export type EventPolicy =
  | { kind: 'every' }
  | { kind: 'everyN'; n: number }
  | { kind: 'magnitude'; n: number; path: string }
  | { kind: 'rearm'; rearm: ChangeTrigger };
export type Command =
  | { kind: 'set' | 'add'; path: string; value: Expr }
  | { kind: 'activate'; property: string; active: boolean; reason?: string }
  | { kind: 'event'; id: string }
  | { kind: 'instantiate'; definition: string; instance: string; parent?: string }
  | { kind: 'operation'; input: OperationInput }
  | { kind: 'selectSet' | 'selectAdd'; selector: Selector; field: string; value: Expr };
export type EventSpec = {
  id: string;
  triggers: EventTrigger[];
  policy?: EventPolicy;
  actions?: Command[];
};
export type EventHandlerSpec = {
  id: string;
  event: string;
  owner: string;
  order?: number;
  actions: Command[];
};
export type OperationTarget = {
  on: 'target' | 'source' | string;
  group?: string;
  property?: string;
};
export type OperationDefinition = {
  id: string;
  triggers: OperationTarget[];
  apply: Effect[];
  payloadSchema?: Record<string, FieldType>;
};
export type OperationInput = {
  definition: string;
  source: string;
  target: string;
  speed: number;
  payload: Record<string, Json>;
  id?: string;
};
export type OpState =
  | 'setup'
  | 'ready'
  | 'executing'
  | 'suspended'
  | 'waiting'
  | 'completed'
  | 'cancelled'
  | 'failed';
export type Operation = {
  id: string;
  definition: string;
  source: string;
  target: string;
  targets?: Record<string, string[]>;
  speed: number;
  sequence: number;
  payload: Record<string, Json>;
  state: OpState;
  triggerIndex: number;
  handlerIndex: number;
  plan?: readonly string[];
  applied?: boolean;
  waiting?: {
    prompt: string;
    choices: readonly string[];
    effects: Record<string, Effect[]>;
    handlerOwner: string;
    remaining: Effect[];
  };
};
export type Effect =
  | { kind: 'payloadSet'; key: string; value: Expr }
  | { kind: 'fieldSet' | 'fieldAdd'; path: Expr; value: Expr; actor?: 'source' | 'target' }
  | {
      kind: 'activate';
      property: Expr;
      active: boolean;
      reason?: string;
      actor?: 'source' | 'target';
    }
  | {
      kind: 'submit';
      definition: string;
      source: Expr;
      target: Expr;
      speed: Expr;
      payload: Record<string, Expr>;
    }
  | {
      kind: 'submitTargets';
      definition: string;
      source: Expr;
      targets: Record<string, Expr[]>;
      speed: Expr;
      payload: Record<string, Expr>;
    }
  | { kind: 'decision'; prompt: string; choices: string[]; onChoice: Record<string, Effect[]> }
  | {
      kind: 'applyCondition';
      definition: string;
      id: Expr;
      source?: Expr;
      actor?: 'source' | 'target';
    }
  | { kind: 'tickConditions'; event: Expr; actor?: 'source' | 'target' }
  | { kind: 'cancel' };
export type HandlerSpec = {
  id: string;
  owner: string;
  target: string;
  group: string;
  order: number;
  when?: Expr;
  effects: Effect[];
};
export type HandlerRuntime = HandlerSpec & { registration: number };
export type LibraryNode = {
  key: string;
  name?: string;
  fields: Record<string, FieldSpec>;
  metadata?: Record<string, Scalar>;
  enabled?: boolean;
  children?: LibraryNode[];
};
export type LibraryDefinition = {
  id: string;
  root: LibraryNode;
  /** Cached display metadata for player choice dialogs; never loads a subtree. */
  name?: string;
  description?: string;
  icon?: string;
  /** Searchable, case-insensitive content tags (all requested tags must match). */
  tags?: string[];
  metadata?: Record<string, Scalar>;
};
export type ChoiceSpec = {
  id: string;
  choiceProperty?: string;
  options?: string[];
  /** Limit eligible library content through indexed tag intersection. */
  tags?: string[];
  eligibility?: Selector;
  count?: number;
  /** Maximum number of eligible options offered to the player at once. */
  offerCount?: number;
  placement?: 'chosenParent' | 'sourceParent' | 'fixedParent' | 'root';
  parent?: string;
};
export const C = (value: Json): Expr => ({ const: value });
export const R = (ref: string): Expr => ({ ref });
export const P = (payload: string): Expr => ({ payload });
export const S = (self: string): Expr => ({ self });
export const E = (op: Extract<Expr, { op: string }>['op'], ...args: Expr[]): Expr => ({ op, args });
