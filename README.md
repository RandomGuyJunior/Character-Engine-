# Ajourney Character Engine — v0.25

A framework-independent TypeScript prototype for **configurable RPG character state, incremental calculations, events, operations, and presentation**. Game-specific rules (attributes, damage types, Origins, inventory policies) are data, not hardcoded engine types.

**Project maturity:** tested engineering baseline, **NOT production-certified**. See [Production-readiness gates](docs/PRODUCTION_READINESS.md) for the evidence and blockers required before deployment. The automated suite verifies defined scenarios; it does not establish complete transactional, security, browser, or performance correctness. See [Current limitations and roadmap](ROADMAP.md).

## Character Studio refinements (v0.25)

New UI elements and properties receive **generated opaque IDs**. Properties now have a typed primary value; choosing a Number property called **Mana** with initial value 10 makes `{{Mana}}` available in text, while an optional `current` subvalue is exposed as `{{Mana.current}}`. Linked-variable suggestions can appear when typing a property name, as well as `{{`. Duplicate property names must be disambiguated using their internal ID.

Linked properties are selected with a **search and removable chips**, rather than a long checkbox list. Fields in the inspector save on change/blur, with no individual Save buttons. New UI elements use bronze rather than green by default; empty display content no longer creates a placeholder beneath an expandable-only header. Progress bars have a taller track and configurable fill color. The Character Studio also supports **confirmed account-owned character deletion**, with both a typed UI confirmation and current revision validation on the server.

These are functional development features, not production identity/database certification. See [Character Studio](docs/CHARACTER_STUDIO.md).


## Getting started

**Requirements:** Node.js 20+; TypeScript 5.8.3 is a pinned development dependency. Generated `dist/` files are not committed.

```sh
npm install
npm test                   # compile and execute the current Node test suite
npm run demo               # Fire Strike / Counter Strike
npm run demo:encounter     # multi-actor action
npm run web                # build and serve LOCAL Character Studio at http://localhost:4173
npm run benchmark:editor   # 3,000-node authoring benchmark
npm run benchmark:containers # 5,000-item cached hierarchy transfer benchmark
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

## Local game libraries and character collaboration

Character Studio now has account-owned **game libraries** containing a reusable
starting template and indexed content catalog. Players can choose a game when
creating a character, browse public libraries by compact summaries, or use an
exact link-only library URL. Tags support configurable level-up choices,
conditional automatic grants, and action-triggered abilities.

Friends can exchange requests, view shared characters, and receive distinct
**Look** (read-only) or **Play** (operate values/resources and configured
inventory interactions, without permission to redesign properties, formulas
or layouts) permissions. Owners manage
private, friends-only and link-only visibility. All access checks are enforced
on the server; anonymous character links are read-only.

This is part of the **localhost-only development account prototype**, not a
production social or public hosting service. See
[Game Libraries and Character Sharing](docs/COMMUNITY.md) for the workflow,
API and important deployment restrictions.

## Working on the source code

The full TypeScript, browser JavaScript, tests, examples and supporting assets
follow a pinned, repository-wide code format. The contribution standard is
documented in [Code standards](docs/CODE_STYLE.md).

```sh
npm ci                  # exact dependency versions from package-lock.json
npm run format          # make formatting consistent across the repository
npm run format:check    # verify formatting without changing files
npm run lint            # structural safety and readable control-flow rules
npm run check:style     # whitespace, line endings and conflict markers
npm test                # strict TypeScript build and full regression suite
```

Run these checks locally while developing. GitHub Actions uses **one**
consolidated PR verification workflow (also manually dispatchable), rather
than duplicate jobs on every development push. The normal PR check runs the
build, full regression suite, syntax checks, documentation and source hygiene.
ESLint and Prettier are temporarily **advisory**: the inherited main branch
contains approximately 220 brace-style lint violations and 22 unformatted
web files. These are visible in CI and need a separate repository-wide cleanup
before hard gating. Benchmarks are **manual opt-in only** from workflow dispatch.
Removed demo files are not referenced in the workflow.

A private party roster does not automatically grant access to another
player's character sheet. Only owner, Look or Play permission enables
**Open sheet**; otherwise the party dashboard asks the viewer to request
access. Transparent UI shells preserve separately configured colored headers.
The core Engine, shared Encounter queue and Character Studio have separately
testable helper modules; keep the code's ownership boundaries intact when
extending features. Formatting changes must not alter operation order,
formula meaning, transactions, snapshots or UI events.

## Account-first Character Studio and Edit Mode (v0.22)

Open **http://localhost:4173/** after `npm run web` to begin at the Character Studio—not the earlier static demo. You can register a local development account, sign in, create and browse individually owned characters, and use **Edit Mode** to add properties, modify fields/subvalues, formulas and metadata, and add/reorder/configure sheet UI elements. Cards support configurable labels, field bindings, maximum values, tooltips, expanded details, ordering and text layout. Tabs can be added/renamed/removed. The UI uses the Visual Composer's warm amber/charcoal identity with a light/dark switch.

**Security boundary:** This is a **localhost-only development service**, with salted scrypt password hashes, HttpOnly same-site sessions, request bounds and character ownership/revision checks. Its single-process JSON file is *not* a production database or audited identity provider. Do not expose port 4173 to the internet or use a real reused password. See [Character Studio setup and security limitations](docs/CHARACTER_STUDIO.md) and [Production readiness](docs/PRODUCTION_READINESS.md).

After signing in, use the [Parties & Groups dashboard](web/parties.html) to invite friends and manage shared characters. Obsolete standalone browser demos have been retired; the underlying TypeScript engines and tests remain.

## Modular sheet display features and linked properties (v0.23)

**Edit Mode now links each UI element to zero, one or multiple character properties.** The user first selects which properties to expose; only those properties' subvalues are offered in the text editor as `{{propertyId.fieldId}}` variables, with on-type completion after `{{`. UI elements are *display projections*, not Engine dependency-graph nodes. A cached property read or a value written without an actual change does **not** refresh its card: a reverse index dispatches actual changed-value notifications only to elements linked to the changed property.

UI features are opt-in and reorderable: **Text**, **Progress bar** (current and maximum linked numeric fields), **Tooltip**, **Expandable information** and **Button**. Feature settings appear only after a feature is added. UI and property creation use composer-themed dialogs (not browser prompts), with hover/focus help on unfamiliar fields. Newly created properties have **no automatic `value:0` subvalue**; add a field only if required. Previous sheet elements remain compatible.

## Composable character cards and focused details (v0.24)

The Character Studio now supports a UI element made from **many independently configurable parts**, rather than a single flat textbox. You can add repeated **display**, **expanded**, **focused rich**, or **conditionally hidden** textboxes, as well as progress bars, icons, and buttons, and arrange each part within a three-column card. Every part can have its own label, color, border, alignment, and column width/start. A card may have a completely separate colored header and outer border, like the supplied book-item reference.

Configure per-tab **1/2/3 columns**; cards can span one, left+middle, middle+right, or all three columns. Choose exactly one details mode: **inline expansion** (click the card to reveal eligible parts below), **focused popup** (click the card for a larger dialog), or none. A conditionally hidden textbox is omitted entirely when false, including its expansion/focus affordance if no eligible text remains. Existing cards remain readable; the inspector offers an explicit **Convert to composable card** action.

The character list now shows names only, notification toasts automatically dismiss, and textboxes display safe rich emphasis/bullet formatting alongside `{{linked.field}}` variables. See [Character Studio authoring](docs/CHARACTER_STUDIO.md). Public-account security and real-browser E2E are **still open production gates**.

## Design fidelity and release scope

The implemented capabilities and remaining gaps are traced in [Design alignment](docs/DESIGN_ALIGNMENT.md). The generic [container and aggregate system](docs/CONTAINERS.md) now provides cached recursive numeric totals, optional child exclusion and declarative insert/remove/state constraints using the existing property hierarchy. A cart's 300 kg limit is **configuration**, not an Engine-defined inventory rule.

## Encapsulated state boundary (v0.21)

Engine cached JSON results, properties, indexes, modifiers, handlers, events, operations and registered rules are stored in **runtime-private fields**, with detached inspection snapshots instead of writable public Maps. `Engine.require(id)` returns a defensive copy; modify character state with `add`, `set`, `setFormula`, `move`, `addModifier`, `reviseOperation` and other validated commands. `Encounter` similarly guards roster, groups, action definitions and queued operations; `replaceAction` updates a definition only when it has no pending dependent operation. The Library returns detached definition records. Object-valued `read()`/`eval()` results and subscription change batches are also detached from authoritative cache state.

This reduces accidental state and cache corruption, but **does not implement server-side authorization, account ownership, a production save store or complete hostile-input security**. In particular, a caller holding a character's Engine still needs to be permission-checked by a trusted application boundary.

## Parties and Encounter rounds (v0.20)

An opt-in [PartyRegistry](docs/PARTIES.md) associates stable character IDs with party names and GM-configurable overview fields (for example Health and maximum Health). The [EncounterRounds](docs/PARTIES.md) wrapper attaches one or more parties to an Encounter and supports either character-owned initiative positions or Ajourney-style **party-owned slots**, where the party chooses who fills its positions every round.

Initiative ordering and tiebreakers are configured as data, not hardcoded to a single game's attribute. Explicit round transitions tick participant conditions once through the existing transactional machinery. **No wall-clock or offline ticking exists.** The GM [browser prototype](web/parties.html) demonstrates the workflow.

## Architecture and supported behavior

| Layer | Present implementation |
| --- | --- |
| **Character state** | Typed properties, metadata, optional parent/children hierarchy, independent rule ownership, activation/suppression and reusable definitions |
| **Calculation** | Formula dependency graph, cached incremental reads, indexed selectors, ordered modifiers and guarded cycle handling |
| **Parties and rounds** | Persistent party identities/member references, configurable GM overview, multi-party Encounter attachment, custom initiative and explicit round clocks |
| **Containers and aggregates** | Optional cached subtree sums over the existing hierarchy; named additive metrics, per-container child-exclusion fields and declarative placement/removal limits | 
| **Events and conditions** | Configurable event triggers and commands; lightweight condition instances with source-owned merge contributions, configurable same-instance reapplication, temporary modifiers, suppression and handlers |
| **Operations** | Named action definitions, target-owned response groups, Speed/creation ordering, setup barriers, higher-priority reactions, resumable cursors and player decisions |
| **Encounters** | Multiple character Engines in one shared operation queue, target slots/groups, eligibility rules, per-effect-step coordinated commits and session restoration |
| **Presentation** | Sheet tabs, independent UI elements and bindings; configurable HTML/SVG compositions with native browser animations; copy-on-write visual authoring editor |
| **Persistence** | JSON character/game and Encounter session snapshots; distinct presentation/composition state; compatibility checks, **not** general migrations |

**Important distinctions:** Property `parent`/`children` express a hierarchy and are not the same as the `owner` relation. Inventory and capacity behavior are **opt-in generic configuration**, not hardcoded kilogram, item, vehicle, or equipment rules. `ContainerRuntime` uses existing direct `children` and indexed `parent` membership; arbitrary custom reducers and multiplayer admission authorization remain future work. The original browser inventory demo still uses ordinary custom fields.

For an attached actor, character-originated operation commands are routed to its **Encounter** scheduler; the attached Engine cannot silently run a separate local operation queue. A reaction's higher Speed is considered at handler boundaries for **sequential** actions. Opt-in `transaction:'atomic'` actions instead resolve all stages/targets as one coordinated commit without player-decision or direct queue-control effects.

## User interfaces and examples

- [Character Studio login and character library](web/workspace.html) — the main account-backed interface with sheet editing, libraries, social permissions and player choices.
- [Parties & Groups](web/parties.html) — authenticated friend invitations, persistent parties and live character rosters.
- [Engine API and examples](docs/API.md) — programmatic operations, mechanics and performance examples without standalone demo web pages.

Removed prototype pages are no longer supported entry points. Engine-level visual composition, multi-character encounters, and DOM adapters remain available as reusable modules and automated tests.

## Documentation map

| Guide | Scope |
| --- | --- |
| [Production-readiness gates](docs/PRODUCTION_READINESS.md) | Tested invariants, open blockers and measurable acceptance criteria |
| [Design alignment](docs/DESIGN_ALIGNMENT.md) | Decisions from the discussion and current implementation/gap status |
| [Containers and admission](docs/CONTAINERS.md) | Cached hierarchical sums, optional exclusions and declarative constraints |
| [Parties and rounds](docs/PARTIES.md) | GM overview fields, group initiative and round clocks |
| [Character Studio](docs/CHARACTER_STUDIO.md) | Local account workflow, character/property Edit Mode and current security limits |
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

`npm test` runs the **current** suite, not a fixed historical test count. The v0.25 CI run passed **263 tests** (v0.23 baseline: 253), including randomized container aggregation checks and the earlier 5,000-edit document stress test. The editor benchmark measured 4,000 updates to a 3,000-node document in approximately **595 ms** on one GitHub runner (about 149 microseconds per edit). These are **workload-specific measurements**, not guaranteed latency or GPU results.

The character Engine never runs animation frames in the recommended composition architecture. `DOMComposition` delegates animation to the Web Animations API, while value bindings subscribe to targeted Presentation changes. See [Performance](PERFORMANCE.md) for limitations and measurement instructions.

The repository has no external runtime npm dependencies. It provides opt-in bounded atomic action resolution, but does **not** yet guarantee suspended/reaction-spanning action rollback, complete mutable-state encapsulation, cross-version schema migrations and deterministic replay, advanced condition precedence and conditional expiry policies, arbitrary hierarchical reducers/concurrent container authorization, or safe execution of arbitrary untrusted visual assets.
