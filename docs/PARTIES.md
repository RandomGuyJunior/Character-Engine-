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

## Account-backed Parties & Groups dashboard (local development)

The authenticated [Parties page](../web/parties.html) replaces the retired
hard-coded sample party and encounter browser UI. Run `npm run web`, sign in
at the **Character Studio** main screen, and click **Parties & Groups**.
The dashboard uses Character Studio's dark/light themes, responsive panels,
warm bronze palette, serif headings and themed confirmations.

### Friends, invitations and character rosters

Under **Friends** in Character Studio, a player can find their shareable
contact code (e.g. `AJ-1A2B-3C4D-5E6F`) and send requests by code or
username. The Friends panel also supports bounded **username search** with
matching account names, so players need not know the exact spelling. A code
is a contact lookup identifier, **not** an authentication token; the
recipient must accept the request.

The **Parties** page lets a player create a named party with a description,
invite accepted friends, and accept or decline party invitations. Party
owners (GMs) can invite or remove members and delete a party; members can
leave. Each participant may attach **their own characters** to the party,
while a GM can remove roster entries. A roster entry references the existing
account character ID rather than copying its Engine state. Deleting a
character also clears its party references.

Friend characters appear in a dedicated Character Studio sidebar section,
grouped under each owner's username, subject to the owner's character-sharing
settings. Friendship and party invitation are separate approvals. Joining a
party **does not** grant implicit character Look/Play permission.
The server includes a viewer-specific `access` on each roster character
(`owner`, `look`, `play`, or `none`). The Parties page offers
**Open sheet** only for accessible entries. Private entries still appear in
the roster, but explain that the viewer must ask the character owner for
permission. A party GM does not automatically gain access to all private
member sheets; character ownership and sharing are independent from
party management.

The existing PartyRegistry, Encounter and EncounterRounds APIs above are
unchanged; the authenticated dashboard currently manages group membership and
character rosters. A multiplayer, account-persistent *Encounter rounds*
controller remains separate future work; there are no more fake characters
on the account parties page.

### Server-owned party API

Every party mutation uses a current `revision` and server-side membership
checks. All endpoints require authentication and the local account service
continues to bind to loopback.

| Method and route | Permission | Function |
| --- | --- | --- |
| `GET /api/friends` | Signed-in | Contacts, requests, and own friend code |
| `POST /api/friends/requests` | Signed-in | Request by username or code |
| `GET /api/friends/search?q=...` | Signed-in | Up to 15 username matches, no account secrets |
| `GET /api/parties` | Signed-in | Owned/joined party and invitation summaries |
| `POST /api/parties` | Signed-in | Create party |
| `GET /api/parties/:id` | Party member | Read roster and membership |
| `PATCH /api/parties/:id` | Owner | Rename/update description |
| `DELETE /api/parties/:id` | Owner | Delete party |
| `POST /api/parties/:id/invitations` | Owner | Invite accepted friend |
| `POST /api/parties/:id/invitations/accept` | Invited user | Join party |
| `POST /api/parties/:id/invitations/decline` | Invited user | Decline |
| `DELETE /api/parties/:id/members/:userId` | Owner or self | Remove member and their roster entries |
| `POST /api/parties/:id/characters` | Party member | Add one's own character |
| `DELETE /api/parties/:id/characters/:characterId` | GM or character owner | Remove roster entry |

Input and character ownership are verified against the current account
database, not client-provided owner IDs. An outsider cannot list private party
rosters or join without an accepted invitation. The integration suite covers
friend-code requests, invitation approval, stale revisions, roster
permissions, member removal and deletion cleanup.

### Drag-and-drop and card appearance

**Edit Mode** always allows visual UI cards to be dragged for ordering and
nesting, regardless of the item's gameplay configuration. **Play Mode** uses
opt-in draggable item and destination components, each linked to exactly one
character property. A permitted gameplay drop moves the authoritative Engine
property and nests the visual card; the server verifies component flags,
UI admission rules and optional ContainerRuntime hierarchy restrictions.

Progress-bar captions can be positioned **above, below, left, right or
inside** a bar independently of current/maximum numeric values. A
**transparent card shell** removes the parent border, background and shadow,
leaving only individually styled child components.

## Scope and future hardening

- Partially addressed: first-class party identity and overview configuration;
  normal and party-owned initiative; multiple parties per Encounter;
  deterministic explicit condition round ticks.
- Implemented in the local account prototype: persistent user/character
  records, server-checked party membership and friend permissions, invitation
  acceptance, party roster ownership and UI visibility controls.
- Not yet addressed: publicly hosted scalable accounts, a transactional
  multi-process database, concurrent cross-browser GM Encounter decisions,
  schema migrations, browser E2E accessibility testing, robust round resume
  during running operations, alternate initiative reroll policies, and
  per-character turn-start/end condition clocks.
- Current party/round documents are **separate snapshots** alongside
  Engine and Encounter session snapshots. The application is responsible
  for persisting them as one coherent save unit.

See [Operations](OPERATIONS.md), [Production Readiness](PRODUCTION_READINESS.md),
and [Design Alignment](DESIGN_ALIGNMENT.md).

**Save input safety (v0.21):** Party and round snapshot restore now applies the shared bounded preflight for cycles, invalid prototypes, oversized nesting and unsafe object keys before applying any state. This does not replace backend authorization or coordinated persistence.
