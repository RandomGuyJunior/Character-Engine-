# Ajourney Character Engine — completion and verification plan

Status: **in progress; not production-certified**. This is a living delivery plan,
not a declaration that a requirement is complete. The architecture and terminology
are inherited from [DESIGN](../DESIGN.md), [requirements](REQUIREMENTS.md),
[roadmap](../ROADMAP.md), [performance](../PERFORMANCE.md), and
[production-readiness gates](PRODUCTION_READINESS.md). Those documents remain
the definitions of intended behavior; code and executable tests establish current
implementation. Do not treat a green CI check as a substitute for a release gate.

## Scope and sequence

Finishing a **trusted local rules kernel** and shipping a **public multi-user service**
are different deliverables. The kernel has no Ajourney-specific hardcoded classes,
Origins, inventory categories, fixed Potency caps, or visual effects.

| Stage | Outcome | Completion evidence | Current classification |
| --- | --- | --- | --- |
| K0: correctness baseline | Guard formulas, selectors, source ownership, transactions, reactions and save/restore against independent behavior models | Seeded randomized oracles; reproducible failure-injection cases; snapshot and notification parity | In progress |
| K1: kernel semantics | Specify and implement condition precedence/expiry, stronger source lifetimes and merge strategies without changing existing default semantics | Rule-driven acceptance examples, oracle comparisons, migration tests | Partial |
| K2: scheduling and scalability | Bound blocked-queue, nested-reaction, long-graph and hierarchy costs while preserving sequence/eligibility behavior | Independent queue oracle; p50/p95/p99, heap/GC and adversarial blocked-workload results | Partial |
| K3: persistence | Versioned migrations and reproducible pause/save/restore of allowed execution states | Cross-version fixtures, semantic migration guarantees, uninterrupted-vs-resumed trace equality | Missing / partial |
| U0: authoring and presentation | Usable typed rule/operation authoring, keyboard-accessible sheet editing, safe assets and native animation | Real browser E2E, screen-reader/keyboard, reduced-motion and low-end rendering budgets | Partial |
| S0: deployment (separate) | Authenticated GM/player authority, transactional cross-entity saves, recovery and observability | Threat review, concurrent-client tests, backup/restore drills, production service benchmarks | Open blocker |

### First delivery (this PR)

- Add an independent, deterministic formula oracle that verifies **300 mixed
  batches** of stored-value updates and formula graph rewiring over 26 properties,
  including **failed savepoints**.
- After every step, compare **all 26 fields** with the independently evaluated
  graph; assert rollback preserves public revision and does not publish changes.
- Keep formula operators and data general-purpose; no client/game-specific logic.
- Leave production classification unchanged. This is **one K0 acceptance slice**,
  not closure of all K0 requirements.

## Gate-by-gate outstanding work

**Calculation:** random property creation/deletion, inactive source semantics,
selector membership, cycle recovery and modifier ordering need their own
independent reference models. Red/green invalidation must be assessed for both
correctness and actual wasted work. Fuzz seeds should be printable and replayable.

**Transactions:** inject failures before and after every mutation, at event
commit, handler execution, condition cleanup, queued-reaction preemption and
multi-actor effects. Verify state, revision, pending operations, derived caches,
event counters and observer publications at the explicitly documented atomicity
boundary. Sequential operations intentionally commit per effect step; do not
silently promise atomicity across player decisions.

**Operations:** compare heap order with an independent stable-sort oracle,
including revisions, blocked queueWhen/filter eligibility, event-originated
submissions, setup barriers, and suspended cursor restore. Benchmark blocked
queues separately from all-eligible queues.

**Conditions/merging/containers:** preserve source identity and independent
contributions. Specify precedence and expiry policies before implementing
new strategies. Add reference tests for nested container moves, dynamic
numeric values, excluded child contributions and rejection rollback.

**Persistence/security:** define schema migrations and trusted-rule threat
boundaries before accepting arbitrary remote rule packages. The current
localhost JSON account API is **not** a production identity or storage layer.
Do not conflate UI element hierarchy with game property hierarchy.

**Browser:** verify actual drag/drop, touch alternatives, focus management,
keyboard menus, reduced motion, safe HTML/SVG/CSS/URLs and low-end GPU costs.
Node syntax tests do not close this gate.

## Performance measurement contract

For each benchmark, capture commit SHA, Node/browser version, platform, sample
character size, seed, warm-up, iteration count and baseline comparison. Report
p50/p95/p99 latency, allocations, retained heap, GC and throughput, not just a
single elapsed wall-clock duration. Include both realistic and pathological
cases: deep dependencies, broad selectors, many active conditions, blocked
reactions, large nested containers, many editor/UI cards, and save/restore
under load. A faster implementation must still pass the same independent oracle.

Avoid numeric handles, typed arrays or a new expression interpreter unless
repeatable end-to-end measurements justify increased complexity.

## Release rule

A stage is finished only after its acceptance tests pass, performance regressions
are evaluated and the corresponding requirements/readiness matrices are updated.
Keep each subsystem reviewable in a separate PR. A kernel milestone may be
released as **trusted local engine complete** without claiming the multiplayer
service or browser UI is production-ready.
