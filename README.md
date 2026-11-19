# Ajourney Character Engine — v0.14

A framework-independent TypeScript prototype for **configurable RPG character state, incremental calculations, events, operations, and presentation**. Game-specific rules (attributes, damage types, Origins, inventory policies) are data, not hardcoded engine types.

**Project maturity:** tested engineering baseline, **not production-certified**. The automated suite verifies defined scenarios; it does not establish complete transactional, security, browser, or performance correctness. See [Current limitations and roadmap](ROADMAP.md).

## Getting started

**Requirements:** Node.js 20+; TypeScript 5.8.3 is a pinned development dependency. Generated `dist/` files are not committed.

```sh
npm install
npm test                   # compile and execute the current Node test suite
npm run demo               # Fire Strike / Counter Strike
npm run demo:encounter     # multi-actor action
npm run web                # build and serve locally at http://localhost:4173
npm run benchmark:editor   # 3,000-node authoring benchmark
```

Use `npm run build` before running compiled `dist/` examples directly. The demo server binds to `127.0.0.1`. For a copyable TypeScript API walkthrough, start with [Developer API](docs/API.md).

```ts
import {Engine,C,R,E} from './src/engine.js';

const engine = new Engine();
engine.add({id:'might',fields:{value:{type:'number',value:14}}});
engine.add({id:'modifier',fields:{value:{type:'number',
  formula:E('floor',E('div',E('sub',R('might.value'),C(10)),C(2)))}}});
console.log(engine.read('modifier.value')); // 2
engine.set('might.value',16);
console.log(engine.read('modifier.value')); // 3
```

## Architecture and supported behavior

| Layer | Present implementation |
| --- | --- |
| **Character state** | Typed properties, metadata, optional parent/children hierarchy, independent rule ownership, activation/suppression and reusable definitions |
| **Calculation** | Formula dependency graph, cached incremental reads, indexed selectors, ordered modifiers and guarded cycle handling |
| **Events and conditions** | Configurable event triggers and commands; lightweight condition instances with source-owned merge contributions, temporary modifiers, suppression and handlers |
| **Operations** | Named action definitions, target-owned response groups, Speed/creation ordering, setup barriers, higher-priority reactions, resumable cursors and player decisions |
| **Encounters** | Multiple character Engines in one shared operation queue, target slots/groups, eligibility rules, per-effect-step coordinated commits and session restoration |
| **Presentation** | Sheet tabs, independent UI elements and bindings; configurable HTML/SVG compositions with native browser animations; copy-on-write visual authoring editor |
| **Persistence** | JSON character/game and Encounter session snapshots; distinct presentation/composition state; compatibility checks, **not** general migrations |

**Important distinctions:** Property `parent`/`children` express a hierarchy and are not the same as the `owner` relation. Character inventory and container capacity/weight rules are **not** built-in container aggregates or admission constraints. The browser inventory example uses ordinary custom fields. Proposed container-owned membership, cached aggregate weight, and declarative rejection rules remain design ideas, not implemented APIs.

For an attached actor, character-originated operation commands are routed to its **Encounter** scheduler; the attached Engine cannot silently run a separate local operation queue. A reaction's higher Speed is considered at handler boundaries, **not** between individual effects in one atomic effect list.

## User interfaces and examples

- [Character-sheet browser demo](web/index.html) — engine-driven, reactive sheet.
- [Multi-character Encounter demo](web/encounter.html) — shared scheduling and targets.
- [Configurable visual composition demo](web/composition.html) — generic HTML/SVG nodes, bindings, keyframe tracks, timelines and triggers.
- [Visual composition editor](web/editor.html) — creator-facing inspector, node selection, authoring/interaction modes, drag positioning of HTML nodes, undo/redo and JSON import/export.
- [Legacy visual demo](web/visual.html) — v0.12 shape-specific effect prototype retained for compatibility, **not** the recommended new authoring model.

The editor and browser demos are prototypes. Passing TypeScript tests and JavaScript syntax checks **does not** mean browser interaction, accessibility or GPU performance has been fully validated.

## Documentation map

| Guide | Scope |
| --- | --- |
| [API reference](docs/API.md) | Public methods, usage, persistence and caveats |
| [Design](DESIGN.md) | Architecture and established separation of responsibilities |
| [Requirements matrix](docs/REQUIREMENTS.md) | Implemented, partial and missing functionality |
| [Roadmap](ROADMAP.md) | **Current** risks and priorities; no stale version-by-version to-do items |
| [Operations](docs/OPERATIONS.md) | Shared queue, eligibility, interruption and decisions |
| [Merging and conditions](docs/MERGING.md) | Source-preserving Potency merging and temporary condition effects |
| [Generic composition](docs/COMPOSITION.md) | Recommended HTML/SVG and native-animation configuration |
| [Composition editor](docs/EDITOR.md) | Authoring API, preview, history, performance |
| [Legacy VisualRuntime](docs/VISUAL.md) | Historical shape-specific v0.12 API; still available |
| [Performance](PERFORMANCE.md) | Complexity, reproducible benchmarks and clearly labeled historical numbers |
| [Release notes](RELEASE_NOTES.md) | Version-by-version history and past verification |
| [Contribution policy](docs/CONTRIBUTING.md) | How code changes must update docs and tests |

## Validation and performance

`npm test` runs the **current** suite, not a fixed historical test count. The v0.14 CI run passed **171 tests**, including a 5,000-edit document stress test. The editor benchmark measured 4,000 updates to a 3,000-node document in approximately **595 ms** on one GitHub runner (about 149 microseconds per edit). These are **workload-specific measurements**, not guaranteed latency or GPU results.

The character Engine never runs animation frames in the recommended composition architecture. `DOMComposition` delegates animation to the Web Animations API, while value bindings subscribe to targeted Presentation changes. See [Performance](PERFORMANCE.md) for limitations and measurement instructions.

The repository has no external runtime npm dependencies. It does **not** yet guarantee action-wide multi-stage rollback, complete mutable-state encapsulation, cross-version schema migrations, condition reapplication policies, generalized container admission constraints, or safe execution of arbitrary untrusted visual assets.
