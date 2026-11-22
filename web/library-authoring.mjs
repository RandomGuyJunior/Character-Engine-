/**
 * Authoring bridge from one character's selected property subtree to reusable
 * library content. The source Engine and presentation are never modified.
 */
const cleanKey = (value, fallback) => {
  const key = String(value ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80);
  return key || fallback;
};

export function captureContent(engine, presentation, rootId, {
  id, name, icon = '', description = '', tags = [], includeUi = true
}) {
  if (!engine.hasProperty(rootId)) throw Error('Select an existing property first');

  const children = new Map();
  for (const propertyId of engine.propertyIds()) {
    const parent = engine.parentOf(propertyId);
    if (!parent) continue;
    let descendants = children.get(parent);
    if (!descendants) children.set(parent, (descendants = []));
    descendants.push(propertyId);
  }

  const visited = new Set();
  const replacements = new Map();
  function build(propertyId, key, templateId) {
    if (visited.has(propertyId)) throw Error('Invalid cyclic property hierarchy');
    visited.add(propertyId);
    const property = engine.require(propertyId);
    replacements.set(propertyId, templateId);
    return {
      key,
      ...(property.name ? { name: property.name } : {}),
      fields: structuredClone(property.fields),
      metadata: structuredClone(property.metadata ?? {}),
      enabled: property.enabled !== false,
      children: (() => {
        const usedKeys = new Set();
        return (children.get(propertyId) ?? []).map((child, index) => {
          const base = cleanKey(child, 'child_' + index);
          let childKey = base;
          for (let suffix = 1; usedKeys.has(childKey); suffix++) {
            childKey = base + '_' + suffix;
          }
          usedKeys.add(childKey);
          return build(child, childKey, templateId + '/' + childKey);
        });
      })()
    };
  }
  const root = build(rootId, 'root', '$root');
  const definition = {
    id: cleanKey(id, 'ability'),
    name: String(name || engine.require(rootId).name || id),
    icon, description, tags, root
  };
  // A reusable formula must not continue pointing at the source character's
  // property IDs. Convert references within the captured subtree into
  // instance-relative placeholders that are bound when the ability is granted.
  function rewriteFormula(node) {
    if (Array.isArray(node)) return node.map(rewriteFormula);
    if (!node || typeof node !== 'object') return node;
    if (typeof node.ref === 'string') {
      const entry = [...replacements.entries()]
        .sort((a, b) => b[0].length - a[0].length)
        .find(([source]) => node.ref === source || node.ref.startsWith(source + '.'));
      if (entry) {
        return { ...node, ref: entry[1] + node.ref.slice(entry[0].length) };
      }
    }
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, rewriteFormula(value)]));
  }
  function bindNodeFormulas(node) {
    for (const spec of Object.values(node.fields)) {
      if (spec.formula) spec.formula = rewriteFormula(spec.formula);
    }
    for (const child of node.children ?? []) bindNodeFormulas(child);
  }
  bindNodeFormulas(root);
  const uiElements = [];
  if (includeUi && presentation) {
    const layout = presentation.exportLayout();
    for (const element of layout.elements ?? []) {
      const linked = element.props?.linkedProperties ?? [];
      if (!linked.some(id => visited.has(id)) && !visited.has(element.bind?.property)) continue;
      let spec = structuredClone(element);
      function rewrite(value) {
        if (typeof value === 'string') {
          let result = value;
          for (const [source, target] of [...replacements].sort((a, b) => b[0].length - a[0].length)) {
            const escaped = source.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
            result = result.replace(
              new RegExp('(^|[^A-Za-z0-9_./:-])' + escaped + '(?=$|\\.|[^A-Za-z0-9_./:-])', 'g'),
              (_, prefix) => prefix + target
            );
          }
          return result;
        }
        if (Array.isArray(value)) return value.map(rewrite);
        if (value && typeof value === 'object') {
          return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
        }
        return value;
      }
      spec = rewrite(spec);
      spec.id = 'card_' + uiElements.length;
      delete spec.children;
      uiElements.push(spec);
      if (uiElements.length >= 100) break;
    }
  }
  return { definition, uiElements };
}
