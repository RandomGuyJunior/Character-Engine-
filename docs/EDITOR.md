# Visual Composition Editor (v0.14)

The editor authors **generic HTML/SVG composition data**, rather than making magic circles, chains, progression lines or any other particular effect a first-class engine concept.

- **Document model:** [`src/visual-editor.ts`](../src/visual-editor.ts)
- **Editor model:** [`src/visual-editor.ts`](../src/visual-editor.ts) (the standalone browser prototype has been retired)
- **Native rendering runtime:** [`src/visual-dom.ts`](../src/visual-dom.ts)
- **Composition format:** [`COMPOSITION.md`](COMPOSITION.md)

## Design contract

**The character Engine remains authoritative.** The editor modifies only a `CompositionSpec`. It never mutates the character rule graph, properties, conditions or operation queue. The browser preview uses a dedicated example Engine/Presentation; explicit UI interactions in the preview may execute configured game commands **against that example Engine only**.

**No animation-frame work in the character Engine.** The preview uses native DOM/SVG and the Web Animations API. Edits rebuild the affected preview composition on a coalesced animation frame; animation playback itself does not require an editor loop, character calculations or repeated layout calculations. Structural edits are much less frequent than rendering frames.

**Copy-on-write editing.** A modification copies the changed document collection and item, preserving unchanged array/item references internally. Bounded undo history keeps old immutable roots. Externally exposed snapshots and items are cloned, so callers cannot corrupt history by modifying returned records. History has a configurable maximum (default 100, maximum 1000).

**Stable identity and references.** An item ID is independent of the property it represents. Renaming a node updates references in its mappings, tracks, triggers and children; renaming a track updates timeline steps and nested trigger actions. Deleting referenced items is rejected unless explicit cascade cleanup is requested. Reparenting prevents loops.

**No particular game visuals are hardcoded.** The same editing operations apply to arbitrary supported HTML/SVG nodes, styling, value mappings, animation tracks, timelines and user-input triggers.

## Editor features

The browser editor has a visual node/collection explorer, selectable item inspector, generic JSON configuration fields, undo/redo buttons and keyboard shortcut, live preview, binding input demo, and JSON import/export. Edit mode permits node selection and dragging of HTML nodes; a separate **Test interactions** mode allows configured commands to execute against the example preview character.

Supported collections:

| Collection | Editing capability |
|---|---|
| Nodes | Create, select, change text/attributes/styles/tag/parent, reorder, rename, remove |
| Bindings | Create, edit value source, target and normalization |
| Animations | Create, edit keyframes and native timing parameters |
| Timelines | Create and edit ordered animation track references |
| Interactions | Create triggers, counters and action lists |

The inspector edits the **complete** selected item, so removing a field from the JSON actually removes that field. JSON import/export validates the composition through the DOM adapter before accepting or exporting it. This is an initial structured inspector, not yet a drag-and-drop graphical keyframe/timeline editor.

## Structural API

```ts
import {CompositionEditor} from '../src/visual-editor.js';

const editor=new CompositionEditor(existingComposition,{maxHistory:100});
editor.insert('nodes',{id:'my-path',namespace:'svg',tag:'path',
  parent:'art',attributes:{d:'M 0 0 L 300 150'}});
editor.update('nodes','my-path',{styles:{stroke:'#ffc076',fill:'none'}});
editor.rename('nodes','my-path','power-link'); // updates all supported references
editor.undo();  // back to my-path
editor.redo();  // rename back to power-link
const json=editor.exportJSON();
```

`editor.subscribe(change => ...)` emits document revision and change information on edits. The editor does not add character-engine subscriptions. The browser preview separately connects one `DOMComposition` instance, and disposes its prior subscriptions and native animations when refreshing.

## Performance and validation

- Editing an ordinary item copies the relevant array (`O(collection size)`), not the whole document, plus the edited item. Historical revision roots share unaffected arrays and objects.
- Renaming, cascade-deleting, reparenting and full import are intentionally less frequent structural operations that scan references and can take `O(document size)` work.
- Editor history is bounded. No animation frames invoke `editor.update`, `engine.read` or `engine.set`.
- Preview re-renders are **coalesced to one per animation frame** when multiple document notifications occur together; they are not repeated while native animations run.
- Imported documents and node contents require validation through the actual `DOMComposition` runtime before being used in a live preview.
- Existing runtime safety constraints reject executable HTML event attributes, unsupported tags and dangerous style patterns. Do not treat these checks as a comprehensive sanitizer for arbitrary untrusted SVG, CSS or remotely linked assets.
- The current implementation is single-user authoring. Collaborative editing, independent merge conflicts, multi-document composition libraries and incremental structural DOM diffing are later stages.

## Performance benchmark

Run `npm run benchmark:editor` to measure 4,000 edits on a 3,000-node composition, undo/redo over a 50-entry history, and exported document size. The v0.14 GitHub CI run observed roughly 595.1 ms total editing time (about 148.8 µs per update); this does not include browser rendering. The benchmark produces numeric measurements rather than enforcing hardware-specific thresholds; compare results on the same machine and Node version. Collection-scoped `items()` and `count()` prevent unnecessary cloning of unrelated mappings, tracks and timeline records when browsing the editor.

## Tests

`test/visual-editor.test.ts` exercises referential rename propagation through nested actions, deletion and cascade cleanup, hierarchy cycles, immutable snapshots, undo/redo branches, import rollback, and 5,000 consecutive edits with a history limit.

The existing `visual-composition` and `visual-performance` test suites cover reactive bindings, operations triggered only by deliberate user interaction, native animation instructions, and absence of game-rule reads during animation playback. Browser syntax checks are part of CI.

## Run

```sh
npm install
npm run web
```

Use the Editor API and its tests rather than the retired standalone browser demos. Character Studio at **http://localhost:4173/** is the supported account-backed UI.
