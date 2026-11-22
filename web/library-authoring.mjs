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
      children: (children.get(propertyId) ?? []).map((child, index) => {
        const childKey = cleanKey(child, 'child_' + index);
        return build(child, childKey, templateId + '/' + childKey);
      })
    };
  }
  const root = build(rootId, 'root', '$root');
  const definition = {
    id: cleanKey(id, 'ability'),
    name: String(name || engine.require(rootId).name || id),
    icon, description, tags, root
  };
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
              new RegExp('(^|[^A-Za-z0-9_./:-])' + escaped + '(?=$|[^A-Za-z0-9_./:-])', 'g'),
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
