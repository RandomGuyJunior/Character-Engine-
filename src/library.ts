import type { LibraryDefinition, LibraryNode, PropertySpec, Scalar, Selector } from './types.js';

/**
 * Catalog of reusable, immutable character definitions.
 *
 * The definitions are authoritative here. All public reads return copies so
 * editing an instantiated property cannot accidentally change its template.
 */
export type LibraryContentSummary = {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  tags: string[];
};

/** Normalize tags once on mutation and once per query, never per candidate. */
export function normalizeLibraryTags(input: readonly string[] = []): string[] {
  if (!Array.isArray(input) || input.length > 64) {
    throw Error('Library tags must be an array of at most 64 entries');
  }
  const tags = new Set<string>();
  for (const value of input) {
    if (typeof value !== 'string' || !value.trim() || value.length > 64) {
      throw Error('Library tags must be nonempty strings of at most 64 characters');
    }
    tags.add(value.trim().toLowerCase());
  }
  return [...tags];
}

export class Library {
  readonly #definitionStore = new Map<string, LibraryDefinition>();
  private readonly indexes = new Map<string, Map<Scalar, Set<string>>>();
  private readonly tags = new Map<string, Set<string>>();
  private readonly summaries = new Map<string, LibraryContentSummary>();

  /** A detached snapshot for code that needs to inspect the full catalog. */
  get definitions(): Map<string, LibraryDefinition> {
    return structuredClone(this.#definitionStore);
  }

  private indexDefinition(definition: LibraryDefinition): void {
    for (const [field, value] of Object.entries(definition.metadata ?? {})) {
      let values = this.indexes.get(field);
      if (!values) {
        this.indexes.set(field, (values = new Map()));
      }
      let ids = values.get(value);
      if (!ids) {
        values.set(value, (ids = new Set()));
      }
      ids.add(definition.id);
    }
    const tags = normalizeLibraryTags(definition.tags ?? []);
    for (const tag of tags) {
      let ids = this.tags.get(tag);
      if (!ids) {
        this.tags.set(tag, (ids = new Set()));
      }
      ids.add(definition.id);
    }
    this.summaries.set(definition.id, {
      id: definition.id,
      name: definition.name ?? definition.root.name ?? definition.id,
      description: definition.description,
      icon: definition.icon,
      tags
    });
  }

  private unindexDefinition(definition: LibraryDefinition): void {
    for (const [field, value] of Object.entries(definition.metadata ?? {})) {
      const values = this.indexes.get(field);
      const ids = values?.get(value);
      ids?.delete(definition.id);
      if (!ids?.size) {
        values?.delete(value);
      }
      if (!values?.size) {
        this.indexes.delete(field);
      }
    }
    for (const tag of normalizeLibraryTags(definition.tags ?? [])) {
      const ids = this.tags.get(tag);
      ids?.delete(definition.id);
      if (!ids?.size) {
        this.tags.delete(tag);
      }
    }
    this.summaries.delete(definition.id);
  }

  private validatedCopy(definition: LibraryDefinition): LibraryDefinition {
    if (!definition?.id || typeof definition.id !== 'string') {
      throw Error('Invalid library definition ID');
    }
    for (const key of ['name', 'description', 'icon'] as const) {
      const value = definition[key];
      if (value !== undefined && (typeof value !== 'string' || value.length > 2000)) {
        throw Error('Invalid library display metadata: ' + key);
      }
    }
    const copy = structuredClone(definition);
    normalizeLibraryTags(copy.tags ?? []);
    return copy;
  }

  add(definition: LibraryDefinition): void {
    if (this.#definitionStore.has(definition.id)) {
      throw Error(`Duplicate library definition: ${definition.id}`);
    }
    const copy = this.validatedCopy(definition);
    this.#definitionStore.set(copy.id, copy);
    this.indexDefinition(copy);
  }

  /** Replace a definition and update only its old/new tag and metadata buckets. */
  update(definition: LibraryDefinition): void {
    const previous = this.#definitionStore.get(definition.id);
    if (!previous) {
      throw Error(`Unknown definition: ${definition.id}`);
    }
    const copy = this.validatedCopy(definition);
    this.unindexDefinition(previous);
    this.#definitionStore.set(copy.id, copy);
    this.indexDefinition(copy);
  }

  remove(id: string): void {
    const definition = this.#definitionStore.get(id);
    if (!definition) {
      throw Error(`Unknown definition: ${id}`);
    }
    this.unindexDefinition(definition);
    this.#definitionStore.delete(id);
  }

  /** Lookup touches only the smallest matching tag bucket, never every entry. */
  idsByTags(query: readonly string[]): string[] {
    const tags = normalizeLibraryTags(query);
    if (!tags.length) {
      return this.ids();
    }
    const indexes = tags
      .map(tag => this.tags.get(tag) ?? new Set<string>())
      .sort((a, b) => a.size - b.size);
    if (!indexes[0].size) {
      return [];
    }
    return [...indexes[0]].filter(id => indexes.every(index => index.has(id)));
  }

  /** Search results use compact cached display metadata, not cloned subtrees. */
  searchByTags(query: readonly string[], limit = 100): LibraryContentSummary[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) {
      throw Error('Library search limit must be from 1 to 10000');
    }
    const result: LibraryContentSummary[] = [];
    for (const id of this.idsByTags(query)) {
      result.push(structuredClone(this.summaries.get(id)!));
      if (result.length >= limit) {
        break;
      }
    }
    return result;
  }

  get(id: string): LibraryDefinition | undefined {
    const definition = this.#definitionStore.get(id);
    return definition ? structuredClone(definition) : undefined;
  }

  ids(): string[] {
    return [...this.#definitionStore.keys()];
  }

  exportDefinitions(): LibraryDefinition[] {
    return [...this.#definitionStore.values()].map(definition => structuredClone(definition));
  }

  /**
   * Select definitions by metadata only. Character-instance field selectors
   * belong to Engine, not to the reusable definition catalog.
   */
  select(selector: Selector): string[] {
    if (Object.keys(selector.fields ?? {}).length) {
      throw Error('Library selectors use definition metadata, not character-instance fields');
    }

    const predicates = Object.entries(selector.where);
    if (!predicates.length) {
      return this.ids();
    }

    // Intersect the smallest indexed set first to avoid scanning the catalog.
    const matches = predicates
      .map(([field, value]) => this.indexes.get(field)?.get(value) ?? new Set<string>())
      .sort((left, right) => left.size - right.size);

    return [...matches[0]].filter(id => matches.every(set => set.has(id)));
  }

  /**
   * Materialize a detached property subtree without changing the catalog.
   * Instantiation and collision validation happen later in Engine.
   */
  prepare(definitionId: string, rootId: string, parent?: string): PropertySpec[] {
    const definition = this.#definitionStore.get(definitionId);
    if (!definition) {
      throw Error(`Unknown definition: ${definitionId}`);
    }

    const specs: PropertySpec[] = [];

    const visit = (node: LibraryNode, id: string, parentId?: string): void => {
      specs.push({
        id,
        name: node.name,
        parent: parentId,
        definitionId: definition.id,
        enabled: node.enabled,
        metadata: { ...node.metadata },
        fields: Object.fromEntries(
          Object.entries(node.fields).map(([field, spec]) => [field, { ...spec }])
        )
      });

      for (const child of node.children ?? []) {
        visit(child, `${id}/${child.key}`, id);
      }
    };

    visit(definition.root, rootId, parent);
    return specs;
  }
}
