# Ajourney Engine — performance and reproducibility (v0.25)

**Scope:** benchmark-backed engineering baseline, not a claim of production performance. Historical results below were measured on earlier builds; only the commands below describe the current repository. Node.js benchmarks do **not** measure browser animation frame times, GPU workload, accessibility or low-end device responsiveness.

## v0.25 UI selection and alias resolution

Property linking filters the current character property IDs as the user searches, showing a bounded number of results. Selected links render as removable chips. Alias resolution reads only linked properties and does not establish Engine graph dependencies. An on-blur field save avoids writes for text inputs unchanged from their initial value. These are architectural choices, not independently measured browser throughput; validate with large property counts and many concurrent users before production claims.


## Indexed operation queue revision benchmark (2026-11-21)

The operation scheduler now maintains a **heap-entry identity -> position** index.
Cancellation and queued Speed/payload-priority changes remove entries in
**O(log R)** rather than an O(R) identity scan, with O(R) additional index
memory. Normal heap push/pop remain O(log R), though they also update the index.
The queued operation's Speed and sequence ordering semantics do not change.

`npm run benchmark:heap` runs the old scanning heap and the new indexed heap
against the **same 8,000-operation / 12,000-priority-revision** workload across
five independent repeats and checks identical drained ordering. On one
GitHub Actions Node 22 runner, median priority revision times were:

| Implementation | Median revision time | Relative |
| --- | ---: | ---: |
| Linear-search heap | 33.6 ms | 1.0x |
| Indexed heap | 4.5 ms | 7.47x faster |

This is an **isolated revision-heavy synthetic workload**, not a claim about
average gameplay, memory/GC, p99 latency, or scenarios dominated by push/pop.
`test/heap-index.test.ts` independently tests 15,000 seeded heap mutations
and separate Engine/Encounter revision/cancellation workloads against stable
sorting. Existing operation, reaction, rollback, and session tests remain
mandatory. Reconsider the extra index memory for unusually large queues.

## Current performance architecture

| Subsystem | Normal update strategy | Important caveat |
| --- | --- | --- |
| Character formulas | Cached field reads; indexed dependencies and targeted dirty propagation | Reverse invalidation may still traverse a large reachable graph even when derived values do not change |
| Selectors/modifiers | Metadata and watched scalar-field indexes; targeted membership maintenance | Broad selectors necessarily enumerate many candidates |
| Encounter operations | Binary heap for eligible scheduling; shared queue for attached actors | Blocked-operation eligibility can require scanning; heavy blocked workloads need profiling |
| Potency merging | Incrementally maintained source contribution weight and cached effective rank | Only binary Potency strategy; source updates and custom aggregates are future work |\n| Hierarchy aggregates | Cached per-node numeric sums, deltas on ordinary moves/field updates | Rare structural and compound changes rebuild; generic reducers and concurrent policies remain unimplemented |
| Conditions | Indexed expiry by event and source-owned registration cleanup; constant-time refresh/extend | Strongest/across-definition and complex duration policies remain unimplemented |
| Generic visual composition | Indexed Presentation subscriptions and native Web Animations API | Native SVG filter effects may repaint; absence of JavaScript frame loops does not guarantee GPU acceleration |
| Editor | Copy-on-write collection updates; bounded revision history; preview updates coalesced | Structural/rename/cascade/import operations can scan the whole document; preview reconstruction still costs DOM work |

## Current reproducible benchmark commands

```sh
npm install
npm test
npm run benchmark
npm run benchmark:math
npm run benchmark:index
npm run benchmark:hierarchy
npm run benchmark:scenario
npm run benchmark:encounter
npm run benchmark:editor
npm run benchmark:containers
npm run benchmark:conditions
```

The scripts compile first. For consistent results, pin the Node version, run repeated independent processes, record JIT warm-up/GC conditions, and measure tail latency (p95/p99) and retained heap—not just a single total time.

### v0.14 editor benchmark

The CI run measured **4,000 consecutive edits against 3,000 visual nodes** using a bounded 50-revision history:

| Observation | CI runner value |
| --- | ---: |
| 4,000 update time | ~595.1 ms |
| Average document edit | ~148.8 µs |
| 50 undo + 50 redo | ~0.14 ms |

This is the **document editing model only**; it excludes browser DOM preview reconstruction, rendering, user input latency, GPU and memory pressure on mobile devices. The model's simple item edits copy the affected collection array; history retains shared unchanged structures. Compare against the same baseline on target hardware before changing storage.

### Current validation boundary

The v0.15 CI suite passed **186 tests** on the implementation branch, including randomized container aggregation oracles alongside editor, character and Encounter regressions. Historical test counts below are release-specific snapshots. A green CI run cannot establish general worst-case complexity or correctness across arbitrary third-party rulesets.

## Complexity expectations and risks

- Clean cached field read: expected O(1).
- Field mutation: dependent graph invalidation and observed recomputation; may be O(reachable graph).
- Standard heap insert/pop/remove: O(log R) for runnable operations with an O(R) position index. Eligibility scanning can add work when many operations are blocked.
- Target/group handler lookup: indexed lookup plus O(number of matching handlers) execution.
- Editor `update`: O(size of edited collection) from copy-on-write array replacement; bounded history but nontrivial retained memory for large changed records.
- Editor `rename`, `move` and cascaded removal: structural reference scans and validation; may be O(total composition size).
- Cached binary merge source update: constant-time aggregate bookkeeping on average (excluding downstream publication and large-number arithmetic).

**Container performance:** `ContainerRuntime` now caches recursive numeric sums; normal moves update affected ancestors rather than scanning the full contained subtree. A focused 1,000-item test asserts that 100 moves do not re-read all child weights. A reproducible 5,000-item/1,000-move benchmark is available (`npm run benchmark:containers`). **Two GitHub Actions Node 22 runs** measured ~7.14–10.13 ms initial aggregate build and ~7.94–11.63 ms for 1,000 internal moves (~7.94–11.63 µs/move), with zero Engine field reads during the measured moves. This is shallow-tree, single-run evidence only; do not infer p99 latency or real-game performance from it. See [Container guide](docs/CONTAINERS.md).

## Condition reapplication benchmark (v0.16)

Run `npm run benchmark:conditions` to measure creation of 3,000 independent timed condition instances and 12,000 same-ID refresh operations. It verifies no duplicate instances or contributions and no character revision changes during renewal. A single GitHub Actions Node 22 run reported **20.23 ms for 12,000 renewals** (about **1.69 µs each**) across **3,000 instances**. This is a single-threaded synthetic benchmark, not a bound on effect installation, Encounter latency, or other hardware.

## v0.17 validation cost boundary

Event/handler rule validation runs once at definition registration. No additional full rule validation is executed in the event-dispatch hot path; no performance regression benchmark specific to rule installation has yet been recorded.

## Snapshot validation boundary (v0.19)

Save/import validation is a cold-path, bounded iterative traversal with a default cap of 200,000 visited nodes and nesting depth 128, including limits for keys, strings and arrays. It is not executed during character calculations, event processing or browser animation frames. No large-scale import throughput benchmark has been recorded yet.

## Party and round performance (v0.20)

A party stores only character IDs and overview configuration. A GM overview field read goes directly to the owned character Engine, while an initiative round transition touches only its participating actor Engines. Sorting initiative is O(participants log participants), membership lookup uses indexes, and condition expiry ticks use event-indexed condition sets. Browser GUI and multiplayer benchmarks are **not** yet measured; do not infer throughput from test counts.

## Encapsulation performance (v0.21)

Internal property, modifier and handler lookups keep direct access to private indexed Maps. Public `require()` and inspection collections now return **detached copies**, so obtaining every property snapshot costs O(character property count) in both allocations and traversal; this is an explicit *external inspection* boundary, not a calculation hot path. Encounter uses targeted `getHandler()` and membership lookup methods rather than cloning whole registries for each operation. Library instantiation reads its private definition catalog directly.

A v0.21 implementation-branch Node 22 CI run measured about **29.5 ms** to construct the 5,000-item aggregate cache and **20.3 µs per move** for 1,000 shallow-tree transfers; results vary with runner load and were measured after targeted accessors eliminated an accidental 1,624 µs/move full-snapshot regression. This result does **not** establish large/deep-container scaling or a production p99 latency.

**To validate for production:** benchmark memory and p95/p99 under realistic repeated external API reads, large character imports, GM party overview updates and concurrent Encounter turns. Synthetically fast prior workloads are not production guarantees.

## Character Studio local service (v0.22)

The localhost development API serializes writes to a JSON file and reconstructs an Engine from its saved snapshot for each edit. This is intentionally **not** the future scale architecture. Production must use a per-character state manager with active caching, transactional revisions and measured idle eviction, plus dedicated network and account-store latency benchmarks. No current test measures 100 concurrent authenticated browser clients.

## Character UI refresh indexing (v0.23)

The Character Studio now maintains a property-ID → displayed UI element index. When an Engine change batch arrives, it discards non-value changes and redundant value notifications; for each changed property it looks up only relevant visible cards and replaces those DOM nodes. A UI element's linked properties do not become Engine formula dependencies. The index is rebuilt on sheet edits/tab changes, not on every calculation tick.

This is an architectural optimization, not a measured browser render speed claim. Benchmark card counts, DOM allocation, p95/p99 update times and expansion under realistic characters before asserting production capacity.

## Composable card updates (v0.24)

The existing property-ID → card reverse display index also handles independently composed parts. Changing a linked value can refresh the owning card, but a formula evaluation that leaves its value unchanged does not. Conditional parts are evaluated only during that card's DOM render. Expanded and focused hidden sections are not rendered when their condition is false. UI layout and popup behavior remain outside the Engine dependency graph.

A three-column sheet and multi-part card increase possible DOM allocation per update; p95/p99 update times and browser accessibility need measurement with large real character sheets. No synthetic timing is treated as a production SLA.

## Profiling priorities

Compare consistent real character data, dense/branching formulas, dynamic selectors, many conditions, blocked queues, repeated editor interactions, and renderer DOM/GPU performance. Include both normal gameplay and pathological failure/retry/save cases. Browser E2E and accessibility audits are not complete.

---

## Historical measurements and engineering notes

Numbers below are retained for provenance. They describe the version named in each subsection, **not v0.14 benchmarks or current missing features**.

## Historical v0.6 measurements

## New synthetic end-to-end benchmark

`npm run benchmark:scenario` creates 6 ability scores (each with a calculated modifier), 900 inventory items (ordinary `equipped`, `container`, `damage`, `weight` fields), 200 formula-driven abilities, several other properties, one selector-based ongoing weapon modifier, a periodic damage event, a small UI presentation, and **400 named operations**. It executes part of the queue, saves the game, restores it into another Engine and resolves the remainder. It asserts the expected final health and event counts. All synthetic data are original test fixtures, not copied character sheets.

Measured on this container with Node.js 22.16.0 (three separate process invocations, not statistical guarantees):

| Phase | Three observations (ms) | Notes |
| --- | --- | --- |
| 1,109-property construction | 94.96, 83.42, 74.15 | Includes graph/index registration |
| 100 changed equipment values + indexed selections | 4.63, 5.25, 4.21 | Shared field index and dynamic selector membership |
| Submit 400 operations to the heap | 2.53, 2.82, 2.38 | No character calculation in queue insertion |
| Partial resolve + JSON snapshot + restore + final resolve | 104.98, 128.48, 103.14 | **Not a pure scheduler latency benchmark** |

All three runs ended at Health **600**, and the every-10-hits event fired **40** times. The saved snapshot was ~373 KiB as JSON (not compressed). These are single-device measurements and may vary considerably. The snapshot stores detailed property instances rather than definition-plus-delta compression; shrinking that remains a future optimization.

## Expression evaluation allocation experiment

v0.6's arithmetic interpreter evaluates each operand directly rather than allocating `args.map(...)` temporary arrays. In an informal warmed 150,000-iteration compound-expression comparison, v0.5 runs measured 44–64 ms and v0.6 measured 40–46 ms. This is a limited microbenchmark, **not conclusive evidence of general speed improvements**. The 2,000-node dependency-chain benchmark still has O(reachable) invalidation traversal; compiler and graph-pruning studies remain unfinished.

---

## Historical v0.5 measurements

## New v0.5 microbenchmarks (Node.js 22.16.0, this container)

Comparisons used identical standalone workloads against each version's compiled sources. Each result is one run rather than a statistically controlled distribution; JIT, GC, CPU load and timing overhead can change results significantly. These numbers do **not** establish general engine speed.

| Targeted workload | v0.4 | v0.5 | Explanation |
| --- | ---: | ---: | --- |
| 2,500 changes to `weight`, each followed by an indexed `equipped` query | 306.17 ms | 54.75 ms | Per-field dirty buckets avoid scanning unrelated pending dirty field keys |
| Insert 4,000 reverse-ordered parent-linked properties | 570.23 ms | 58.33 ms | Linear topological hierarchy ordering avoids repeated full scans |

A separate invocation of v0.5's packaged index benchmark measured **38.95 ms** and its hierarchy benchmark **41.39 ms**, illustrating normal run-to-run variation. All results were run in this same container; not cross-hardware comparisons. The older v0.4 version used the original `addMany` and monolithic dirty index set. Both cases were checked for correct results.

Reproduce current release workloads:

```bash
npm run benchmark:index -- 2500
npm run benchmark:hierarchy -- 4000
npm run benchmark:math -- 2000
npm run benchmark
```

Operation cancellation now searches the heap to remove an existing operation in **O(R)**, then repairs the heap in **O(log R)**. This is intentionally optimized for low-overhead normal scheduling rather than the rare cancellation path. Existing push/pop costs remain O(log R). Snapshot/transaction rollback work remains proportional to the changes made and their dependencies.

The randomized math DAG regression test checks 250 sequences of updates against independent numeric evaluation to detect stale cached results. It is a correctness test, not a performance benchmark.

---

## Historical v0.4 measurements

## v0.4 measured comparison (Node.js 22.16.0, this container)

Both versions use 4,000 independent properties and 500 observed UI elements, with identical benchmark scripts. Numbers are individual runs and can vary by JIT, CPU load, GC and environment; they are **not** a statistical confidence interval.

| Task | v0.3 | v0.4 | Interpretation |
|---|---:|---:|---|
| Construct 4,000 independent properties | 35.26 ms | 33.50 ms | Roughly comparable |
| 1,000 indexed metadata queries | 42.01 ms | 48.89 ms | Slightly slower on this run |
| 1,000 isolated field updates | 6.16 ms | 8.87 ms | Undo journaling adds overhead |
| UI initialization + 500 observed updates | 14.38 ms | 15.23 ms | Roughly comparable |
| End-of-run used heap | 14.89 MiB | 18.95 MiB | Additional generation and field-index structures |

**Red-green math test:** a chain of 2,000 formulas after `floor(source / 100)`. Changing `source` from 1 to 2 leaves the intermediate result unchanged. With the same source instrumentation, **v0.3 evaluated 6,004 expression nodes** in 17.82 ms and **v0.4 evaluated 4 nodes** in 10.22 ms. When the intermediate result changes (`source=201`), both evaluate 6,004 expression nodes; v0.4 may be marginally slower because of extra bookkeeping. This shows an important reduction in unnecessary math, but it is not a 1,501× end-to-end speed-up.

The invalidation walk in v0.4 is still O(reachable graph), and the transaction journal costs CPU and memory for direct writes. The next gains will come from reducing invalidation/observer work, optimized numeric storage, and incremental event/subscription indexes.

Run `npm run benchmark` and `npm run benchmark:math` for local measurements.

---

## Historical v0.3 baseline

This is a **microbenchmark**, not proof of production readiness or a comparison to all alternative implementations. Measurements vary with CPU, operating system, Node version, JIT warm-up, property graph shape, event density, and memory pressure.

## Measured in this tool container

Environment: Node.js v22.16.0 (TypeScript compiled to ES2022 JavaScript), single Node process. The benchmark builds independent properties, performs indexed queries, changes one field repeatedly, subscribes 500 UI elements, and changes one observed value repeatedly. Outputs from actual runs:

| Size | Build independent properties | 1,000 indexed queries | 1,000 isolated field updates | UI initialize + 500 updates | Heap used after run |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3,000 | 74.23 ms | 33.00 ms | 4.83 ms | 10.14 ms | 11.07 MiB |
| 4,000 | 33.78 ms | 41.66 ms | 5.92 ms | 11.79 ms | 15.24 MiB |
| 10,000 | 620.24 ms | 192.97 ms | 8.81 ms | 16.23 ms | 31.98 MiB |

Runs were performed during the implementation process with minor code changes and are **not a controlled apples-to-apples scaling study**. Values should be reproduced with the current version using `npm run benchmark -- 4000` or `node --expose-gc dist/examples/benchmark.js 10000`.

The benchmark is bounded to **1,000–12,000 properties**, with only 500 mounted element subscriptions and a maximum of 1,000 repeated field changes per phase, to avoid uncontrolled memory usage in this environment.

## Deep dependency chain test

After replacing recursive formula evaluation with explicit stack frames, a 6,000-element linear dependency chain was built, read and updated without recursion overflow:

```text
n0.value → n1.value → ... → n5999.value
read(last) = 6000
set(n0.value, 4)
read(last) = 6003
```

This is intentionally a worst-case *depth* test rather than an average RPG character graph. It does not establish acceptable behavior for large dense graphs with many modifiers, UI selectors, or cascaded events.

## Expected computational complexity

| Operation | Expected cost |
| --- | --- |
| `read` clean cached field | O(1) hashmap lookup |
| `set` field | O(reachable downstream nodes) to invalidate, plus observed recalculation |
| Indexed metadata select | O(minimum candidate set size × predicates) |
| Add/remove operation in priority queue | O(log R), R runnable operations |
| Handler lookup on target/group | O(1) map lookup; then ordered handlers processed sequentially |
| Handler registration | O(H log H) to replace sorted immutable list; rare structural operation |
| UI notification for one field | O(number of UI elements bound to that field), plus condition dependencies |
| Theme switch | O(mounted UI subscribers), no engine formula recalculation |
| Modify formula/metadata | Structural graph/index maintenance; cost depends on affected edges and selectors |

The **operation map is not the scheduling queue**. Finished operations are removed by default. Ready and resumed operations live in a binary heap. Each operation keeps only a plan reference and two cursor indices, not a copy of all registered target handlers.

## Optimization trade-offs

1. The current engine uses strings and `Map`/`Set`, not numeric field handles. Numeric indices and typed-array slots may cut memory but complicate dynamic property creation and schema evolution. Benchmark before switching.
2. Cached formulas are dirtied through a reverse graph and are recomputed only when needed or previously observed. This avoids a full character recalculation, but it is not yet a fully optimal **red-green change propagation** algorithm; if a near-root value changes but an intermediate derived field remains the same, descendants may still be invalidated.
3. The UI adapter is fine-grained but `Presentation.updateElement()` rebuilds all its indexes. This is acceptable for occasional layout editing, not optimal for continuous drag movement. A layout-editor-specific incremental diff index is appropriate later.
4. Group lists are immutable arrays replaced on registration changes. This optimizes active operation snapshots but has an O(H log H) edit cost for groups with H handlers; H is expected to be modest.
5. `select` with no metadata predicates must enumerate active properties. This is inherent to selecting all items, not an index bug.
6. Export serializes character instance fields for portability. A compact, definition-ID-plus-delta save representation is a future storage optimization.
7. No browser DOM virtualization is implemented. The demonstration mounts a small number of elements. For very large sheets, use windowed rendering.

## Reproduce safely

```bash
npm test
npm run benchmark
node --expose-gc dist/examples/benchmark.js 3000
node --expose-gc dist/examples/benchmark.js 10000
```

Run one large benchmark at a time. Do not treat a single JIT-warmed runtime or one device's heap usage as a general efficiency guarantee. For comparison to an alternative engine, use identical character shapes, dependency graphs, events, selectors and UI subscriptions, and measure median plus p95 latency after warm-up.

## Benchmark matrix recommended before production

- Character sizes: 100, 1k, 10k, 50k properties.
- Graph shapes: independent, deep chain, wide fanout, diamond fanout, cyclic attempted graph.
- Modifier intensity: none, 1k direct modifiers, 1k selector modifiers, dynamic source activation.
- Events: manual, field delta, accumulation, recursive guarded chains, thousands of watchers.
- Operations: sparse vs dense target groups, nested higher/lower/equal-Speed operations, sustained queue load, player decisions.
- UI: 100/1k/10k mounted elements, indirect bindings, hidden conditional fields, large dynamic collections, theme switches.
- Storage: canonical JSON load/export, indexed handles vs strings, gzip compression, heap allocation and GC frequency.


## Historical v0.7 Encounter benchmark (2026-11-18)

Synthetic, deterministic workload: 200 independent character Engines (100 allies and 100 enemies), two-role transfer action, 1,600 queued operations, each selected one enemy and one ally. The benchmark verifies exact total resource transfer, no retained pending operations, and the serialized encounter-only snapshot size. Run `npm run benchmark:encounter` on the target device; timings are environment dependent.

First run in this container: construction ~7.51 ms, 1,600 submissions ~15.25 ms, resolution ~60.64 ms, session JSON ~381,658 bytes (~239 bytes per pending operation plus roster/definitions signatures). This serialization does not include the 200 characters' fields, properties, calculations, or UI layouts. Snapshot size depends on payloads, decision branches, and target list lengths.

No claims are made that a separate Engine per character is globally optimal for thousands of actors. Future benchmarks should compare actor-per-engine overhead with a densely packed world property store, object allocations, and UI subscriptions under real load.
