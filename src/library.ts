import type {
  LibraryDefinition,
  LibraryNode,
  PropertySpec,
  Scalar,
  Selector
} from './types.js';

/**
 * Catalog of reusable, immutable character definitions.
 *
 * The definitions are authoritative here. All public reads return copies so
 * editing an instantiated property cannot accidentally change its template.
 */
export class Library {
  readonly #definitionStore = new Map<string, LibraryDefinition>();
  private readonly indexes = new Map<string, Map<Scalar, Set<string>>>();

  /** A detached snapshot for code that needs to inspect the full catalog. */
  get definitions(): Map<string, LibraryDefinition> {
    return structuredClone(this.#definitionStore);
  }

  add(definition: LibraryDefinition): void {
    if (this.#definitionStore.has(definition.id)) {
      throw Error(`Duplicate library definition: ${definition.id}`);
    }

    const stored = structuredClone(definition);
    this.#definitionStore.set(definition.id, stored);

    for (const [field, value] of Object.entries(stored.metadata ?? {})) {
      let values = this.indexes.get(field);
      if (!values) {
        values = new Map();
        this.indexes.set(field, values);
      }

      let matches = values.get(value);
      if (!matches) {
        matches = new Set();
        values.set(value, matches);
      }
      matches.add(definition.id);
    }
  }

  get(id: string): LibraryDefinition | undefined {
    const definition = this.#definitionStore.get(id);
    return definition ? structuredClone(definition) : undefined;
  }

  ids(): string[] {
    return [...this.#definitionStore.keys()];
  }

  exportDefinitions(): LibraryDefinition[] {
    return [...this.#definitionStore.values()].map(definition =>
      structuredClone(definition)
    );
  }

  /**
   * Select definitions by metadata only. Character-instance field selectors
   * belong to Engine, not to the reusable definition catalog.
   */
  select(selector: Selector): string[] {
    if (Object.keys(selector.fields ?? {}).length) {
      throw Error(
        'Library selectors use definition metadata, not character-instance fields'
      );
    }

    const predicates = Object.entries(selector.where);
    if (!predicates.length) {
      return this.ids();
    }

    // Intersect the smallest indexed set first to avoid scanning the catalog.
    const matches = predicates
      .map(([field, value]) =>
        this.indexes.get(field)?.get(value) ?? new Set<string>()
      )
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
