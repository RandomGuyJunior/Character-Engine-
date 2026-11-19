# Parties, GM overview and Encounter rounds (v0.20)

This is a **game-agnostic** party/turn subsystem on top of the existing
one-Engine-per-character model and Encounter operation scheduler.

**No real-world clock exists in this subsystem.** There are no offline timers,
wall-clock-based condition expirations, or polling. Conditions tick only when an
explicit game event occurs.

## Ajourney rule alignment

The current *Ajourney Core Rules* define initiative at the beginning of combat as
a d20 Test + Initiative, highest first, with Deftness Score used to break ties.
They also define **Group Initiative**: characters roll normally, but their turn
positions belong to their group, which chooses who occupies each position every
round.

This module preserves those semantics without hardcoding Ajourney into the
reusable Engine:

- **Party-owned initiative:** each member contributes a score (its initial
  roll); that slot belongs to the party, and any not-yet-used party member
  can occupy it each round. Roll order remains stable unless a new encounter
  starts. Previous assignments are cleared each round.
- **Individual initiative:** every position is permanently assigned to the
  character who created it, which supports ordinary initiative.
- **Mixed encounters:** independent characters and party-owned positions
  coexist; multiple parties can be attached simultaneously.
- **Custom rule data:** the score comes from supplied numeric results or a
  configurable character field; order is highest or lowest first; optional
  numeric tie-break fields have independent ordering.
- **Turn initiative and action Speed are separate:** the initiative system
  decides whose turn is available; Encounter's existing Speed queue resolves
  named actions, reactions, counterattacks, decisions, and multi-actor effects.

The Engine does not roll dice automatically; the GM/dice system supplies the
result, which makes random sources and initiative calculations game-configurable.

## PartyRegistry: persistent identity and overview

`PartyRegistry` holds stable party IDs, display names, direct lists of
**character IDs**, initiative ownership mode (`party` or `individual`) and
GM-configured overview fields:

```ts
const parties=new PartyRegistry();
parties.create({
  id:'heroes',name:'The Party',initiative:'party',
  members:['theodore','mira'],
  overview:[
    {id:'health',label:'HP',path:'stats.hp',maximumPath:'stats.maxHp'},
    {id:'init',label:'Initiative',path:'stats.initiative'}
  ]
});
const views=parties.overview('heroes',id=>characterEngines.get(id)!);
```

The optional maximum makes it possible for a GM UI to render a progress bar.
The registry stores **only references to characters and UI configuration**,
never copied HP, formula values, conditions or inventory. Changing a property
updates its own Engine; overview reads that Engine's cached result on demand.

Mutation APIs: `create`, `get`, `list`, `require`, `addMember`,
`removeMember`, `rename`, `setOverview`, `setInitiative`, `remove`.
`export()` and `PartyRegistry.restore()` save/reconstruct party settings
separately from character snapshots.

A character may belong to several persistent PartyRegistry entries, but it
**cannot** belong to multiple attached encounter parties simultaneously.

## EncounterRounds: initiative and explicit rounds

```ts
const encounter=new Encounter('cave');
const rounds=new EncounterRounds(encounter);
rounds.attachParty(parties.require('heroes'),id=>characterEngines.get(id)!);
rounds.attachCharacter('solo-goblin',goblinEngine);

rounds.start({
  source:{kind:'provided'},
  order:'highest',
  ties:[{path:'stats.deftness',order:'highest'}],
  roundEvent:'round'
},{
  theodore:19,mira:12,'solo-goblin':16
});

// Party's 19-point slot is now current.
// The GM can choose Mira to take that position this round:
rounds.assign('mira');
rounds.completeTurn();
// The solo Goblin's turn is fixed to that character.
rounds.completeTurn();
// Another unspent party member takes the party's remaining slot:
rounds.assign('theodore');
rounds.completeTurn();
rounds.nextRound(); // expires one 'round' tick from each participant
```

Actual ordered slot data is available with `turns()` and
`currentTurn()`, and it identifies `rolledBy`, `owner`,
`assigned`, `score`, `completed`, and `order`.

`attachParty()` registers each party member in the Encounter, without
creating or copying character Engines. It also registers an Encounter targeting
group called `party:<partyId>`. A member already attached under the **same**
character ID and Engine can be reused; a conflicting character is rejected.

All choices are explicit:
- `assign(actorId)` assigns a current party-owned slot; a character may
  occupy at most one position per round.
- `completeTurn()` marks the current slot finished, only after any pending
  Encounter operations resolve.
- `nextRound()` requires all slots complete and no pending operations,
  advances a named event on every participant **exactly once**, clears the
  current party assignments, and increments the round number.
- `snapshot()` and `restore()` preserve current round, position, scoring
  rule, slot ownership and assignments. Restoration validates the same
  attached party membership and actor roster.

The condition tick uses `Engine.coordinate()` across participating Engines.
If any character's round event fails, the coordinated state transition rolls
back: the round number and initiative slots remain unchanged.

A 3-round condition is implemented by a condition definition with
`duration:{event:'round',ticks:3}` and explicit calls to
`nextRound()`. That describes **end-of-round** expiry, not elapsed real time.
Other game events, such as `turn_start`, may be triggered by a game-specific
controller separately. Turn-start condition timing, skipped turns, player
permissions and complex scheduling effects need further design.

## Browser GM workspace

Run `npm run web` and open `/web/parties.html`. The prototype allows:
- creating parties, assigning characters and choosing party/individual slots;
- configuring any numeric or scalar property for the GM overview, with an
  optional maximum field for progress bars;
- attaching multiple parties, entering roll totals or using an existing
  field, selecting high/low order and an optional tie-breaker;
- assigning a party member to its initiative position each round;
- completing turns and advancing the single explicit round clock.

It is a functional browser demonstration, **not** an authenticated
multiplayer GM application. The demo uses in-memory example characters. It
does not yet persist edits to a backend service, synchronize several browsers,
or provide drag-and-drop visual sheet property authoring.

## Scope and future hardening

- Partially addressed: first-class party identity and overview configuration;
  normal and party-owned initiative; multiple parties per Encounter;
  deterministic explicit condition round ticks.
- Not yet addressed: persistent cross-session character identity and access
  control, concurrent GM decisions, full server-side party authorization,
  schema migrations, browser E2E, robust round resume when an Encounter
  operation is running, alternate initiative reroll/reorder policies, and
  per-character turn-start/end condition clocks.
- Current party/round documents are **separate snapshots** alongside
  Engine and Encounter session snapshots. The application is responsible
  for persisting them as one coherent save unit.

See [Operations](OPERATIONS.md), [Production Readiness](PRODUCTION_READINESS.md),
and [Design Alignment](DESIGN_ALIGNMENT.md).

**Save input safety (v0.21):** Party and round snapshot restore now applies the shared bounded preflight for cycles, invalid prototypes, oversized nesting and unsafe object keys before applying any state. This does not replace backend authorization or coordinated persistence.
