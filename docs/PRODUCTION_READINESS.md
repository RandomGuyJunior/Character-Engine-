# Production-readiness gates — Character Engine v0.25

**Current verdict: NOT PRODUCTION-CERTIFIED.** This repository is a tested, performance-oriented framework prototype. CI demonstrates only its covered invariants, not complete safety, correctness, security or deployment readiness. The following is an acceptance checklist, not an assertion that the missing functionality is already implemented.

## Local deletion and editor ergonomics (v0.25)

Character deletion uses a typed confirmation dialog and a server-authoritative owner/revision check. It is **irreversible** in the development JSON store; do not assume a recycle bin or backup. Before production, implement deletion retention windows, backup/restore, audit trails, parent/GM permissions, real database transactions and a hardened identity provider. The revised linked-property selector, typed primary values, variable aliases, bronze defaults and auto-save need actual browser and accessibility testing; passing automated tests alone is insufficient.


## CI consolidation and party permission hardening (post-v0.25)

The two duplicated push-triggered workflows have been replaced with **one**
verification workflow, triggered only by a PR or explicit manual dispatch.
PR checks run the complete regression suite, module syntax, documentation,
and source hygiene as mandatory gates. ESLint and Prettier currently run as
**advisory failing audits** because the inherited branch has about 220
curly-rule lint violations and 22 nonconforming web files respectively.
Restore both as hard CI gates after a dedicated style/format cleanup.
Synthetic performance benchmarks are opt-in on manually dispatched runs. This avoids launching redundant
benchmark-heavy jobs on every development push. Deleting a retired demo page
must not leave a stale syntax-check command.

A transparent card's shell no longer suppresses its independently configured
header background. Authenticated party roster summaries include the current
viewer's effective character permission; the browser suppresses private
**Open sheet** links when permission is absent, rather than suggesting a
server-denied action. The local backend restricts shared **Play** grants to
`property.value.set` and admitted `player.element.drop` mutations,
rejecting mixed design/gameplay batches before execution. Edit Mode is
owner-only. Library action/choice APIs retain their separately validated
Play behaviors.

**Remaining authorization risk:** a Play user can still set any writable
character value via the generic value-change command, including values
that may require explicit GM authority in a particular RPG. A production
GM-authoritative service needs declarative per-action/per-value admission,
replay defenses, and a complete browser/permission threat review.
Passing local test runs or CI does not certify multiplayer security.

## Nonnegotiable design invariants

1. A character has **one canonical Engine state**; UI tabs and visual compositions are projections, not separate databases.
2. Rules remain configurable data. No hardcoded Ajourney class, Origin, damage type, Potency limit, container kind or magic-circle type in the generic kernel.
3. Source identity is preserved for every independent modifier, merge contribution, condition and handler.
4. Cached/indexed incremental calculation; no whole-character recalculation every frame or every turn; browser-native animation without game calculations per frame.
5. Encounter has one shared scheduler for attached actors, with deterministic Speed/sequence, setup barriers, reactions and resumable player decisions.
6. Property hierarchy (`parent`/`children`) is distinct from effect `owner` and independent UI layout. Container capacity is an optional constraint over the existing graph.
7. Transactional scope is explicit: sequential operations commit per effect step; opt-in bounded synchronous atomic operations coordinate all stages and targets. Player decisions and direct queue-control effects are excluded from atomic operations.

## Production gate matrix

| Gate | v0.17 status | Evidence required |
| --- | --- | --- |
| Calculation and hierarchy | Partial | Reference-model randomized tests for dynamic formulas, cycle recovery, selectors, metadata, ownership and arbitrary legal graph mutations |
| Transaction rollback | Partial; improved | Fail at every public mutation/effect/handler boundary; prove state, revision, event counters, cache and observers restore consistently |
| Whole-action Encounter atomicity | Partial; no-suspension atomic mode implemented | Prove rollback across all handlers, targets, stages and commit-time events; design durable compensation across decisions, reactions and nested submissions |
| Save and version migration | Partial; hostile input preflight implemented | Schema upgrades and cross-version compatibility; strong semantic snapshot validation and deterministic resume/replay at every supported cursor |
| Input and asset security | Partial; snapshot bounds improved in v0.19 | Semantic validation of nested save structures; SVG/CSS/URL safety, hostile rule packages and complete import coverage |
| Mutable-state encapsulation | **Partial; primary Engine, Encounter and Library registries plus read/observer JSON aliases protected in v0.21** | Audit remaining public runtime objects, callback payload aliasing and explicitly authorized writes; no shared unguarded mutable state |
| GM party and round authority | Partial: party registry, overview, initiative and explicit clock; no server-side authorization or persistent synced state | Authenticate/authorize GM edits, atomic multi-entity saves, browser E2E and multiplayer updates |
| Concurrency and authorization | **Open blocker** | Authorized per-actor decisions, race-free concurrent transfers and submissions, replay protection and trusted game authority |
| Conditions and merging | Partial | Strongest-of-distinct-instances, advanced expiry/reapplication clocks and customizable merging strategies |
| Generic containers | Partial | Custom aggregate reducers, concurrent moves, transactional admission with complex field changes |
| Performance budgets | Partial | P50/P95/P99 and memory/GC on real workloads and hardware, deterministic regression thresholds, blocked-queue scaling |
| Browser and accessibility | **Open blocker** | Cross-browser E2E, reduced motion, WCAG audit, mobile/GPU metrics, safe asset loading |
| Deployment and supply chain | **Open blocker** | Reproducible build, supported Node matrix, dependency scanning, reliable backups, recovery drills and production observability |

## Verified improvements in v0.17 and v0.18

- Aborted and nested Engine transaction savepoints restore the public `revision` after undo callbacks complete.
- A rejected duplicate operation ID does not consume an Engine or Encounter scheduling sequence number.
- Event definitions and handlers now validate declarative triggers, threshold data, policies, commands and selector comparisons **at registration**. A failed validation cannot partially register those rules.
- Regression tests cover commit-time event failure, subscriber silence, nested revision recovery, derived container cache after rollback, independent queue ordering, malformed definitions, and a 350-step randomized mutation reference model.
- v0.20 adds configurable GM party and Encounter round systems; its initial **236-test** CI suite passed. It does not change the unimplemented multiplayer authorization, storage coordination or UI security boundaries.
- v0.18 introduces bounded, opt-in `transaction:'atomic'` Encounter actions, with multi-stage/target failure rollback, no-suspension policy, and snapshot work-limit compatibility. The v0.18 verified suite contained **218 automated tests**. The v0.19 snapshot preflight adds bounded input and unsafe-key/prototype rejection; its **225-test CI suite passed**. This is not a production certification.

## Verified v0.21 encapsulation milestone

- Object-valued `Engine.read`/`Engine.eval` results and per-subscriber change notifications are cloned to prevent mutable cached JSON escaping across the public API.
- Engine and Encounter authoritative collection fields now use ECMAScript `#private` storage, not merely TypeScript visibility; inspectable public maps return detached copies.
- Internal formula evaluation continues using direct private indexes, rather than cloning the whole character for calculation. Encounter's common handler and membership lookups use targeted APIs to avoid cloning the whole registry.
- `Engine.require(id)` and `Library.get(id)` return detached property/definition records. Safe queued-operation updates go through `reviseOperation`; Encounter rule replacement is validated and blocked while dependent operations are live.
- Corruption tests cover property relationships, metadata, modifiers, Library definitions, Encounter roster/operation records and container admission.
- The v0.21 CI suite passed **247 tests**. The container benchmark recovered from an early encapsulation regression after targeted safe accessors were added; workload-specific times still need representative production profiling.
- Passing CI does **not** mean account permissions, production persistence, replay/migrations, browser security, or server concurrency are complete. Do not mark the overall gate as passed.

## Local Character Studio security boundary (v0.22)

The application now demonstrates account IDs, salted scrypt credentials, opaque local HttpOnly sessions, owned character reads/edits, bounded command validation, revision conflict detection and a gitignored local JSON account file. This is a proof of app workflow and developer testing, **not production authorization or storage certification**.

The localhost-only service intentionally lacks production TLS/secure cookies, a transactional multi-process datastore, managed sessions, recovery flows, multi-device session invalidation, intrusion monitoring, backup restore, real deployment hardening and a security review. It rebuilds Engine snapshots during each edit instead of using a production active-character cache. Do not publish it behind a proxy as-is. See [Character Studio](CHARACTER_STUDIO.md).

## Character UI editing refinement (v0.23)

The browser now keeps a reverse lookup from **linked character property IDs to UI cards**, not a second mathematical formula graph. It responds only to changes carrying actual value differences and updates the affected visible cards. Modular opt-in display features, autocomplete, empty properties and styled authoring dialogs improve usability. This milestone **does not** complete browser accessibility/E2E, authoritative production authentication, database persistence, full rules authoring or hostile-input security; the overall release remains **NOT PRODUCTION-CERTIFIED**.

## Composable display and interaction hardening (v0.24)

The v0.24 Character Studio allows owners to author a multi-part card (including independent header colors, borders, repeated textboxes, conditional visibility, focus dialogs, and 3-column positioning), instead of a forced flat layout. Conditions only inspect explicitly linked properties, and the server rejects invalid layout ranges, colors, and unlinked condition references. Rich text is deliberately rendered as safe DOM text/emphasis/bullets, not arbitrary HTML. Earlier feature-only cards can be explicitly converted without deleting saved legacy props.

**Still not production-certified:** real browser/visual/accessibility tests, WYSIWYG rich-text and general rules authoring, production identity and password lifecycle, transactional database, multiuser concurrency, and broader hostile-input tests remain outstanding. Do not use local account services on a public network.

## Required release procedure

1. Agree on the deployment trust boundary: local trusted rules versus arbitrary remote community packages and concurrent players.
2. Close all blockers applicable to that trust model. Keep experimental APIs clearly separated.
3. Require deterministic randomized reference-model tests, failure injection and restore/replay equivalence for every public mutation and scheduling boundary.
4. Run representative workloads with controlled hardware and report p50/p95/p99, CPU, memory, garbage collection and reproducible regression thresholds.
5. Test browser input, keyboard accessibility, reduced motion, unsafe assets, mobile GPU and low-end frame rates.
6. Perform peer security/threat review, clean-room build, version migration/rollback and operational recovery testing.
7. Record evidence per gate and only then change the project status to production-ready.

See [Design alignment](DESIGN_ALIGNMENT.md), [Requirements](REQUIREMENTS.md), [Current roadmap](../ROADMAP.md), and [Performance](../PERFORMANCE.md) for subsystem-level evidence and remaining work.
