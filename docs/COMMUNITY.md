# Game Libraries, Content Choices and Character Sharing

This is the local-development implementation of user-owned Ajourney game
libraries and friend-based character collaboration. **It is not a production
identity, social network or public hosting service.** The current local account
service persists a single-process JSON store and intentionally binds to
localhost. Public discovery and link-only access mean *visibility modes within
this service*, not a publicly deployed website.

## Game library: two distinct parts

Each game library belongs to an account and contains:

- **Template** — a complete, validated starting Engine game snapshot, the
  presentation sheet with tabs and UI elements, and optional container rules.
  A player choosing that game receives a detached *copy* of the template.
  Subsequent changes never mutate the library owner's character.
- **Content** — reusable definition entries (properties and subtrees) with
  optional associated UI cards. Each entry has a stable ID, display name,
  description, icon, metadata, and searchable tags. The content catalog is
  **not** copied into every new character. Only selected entries become
  instantiated properties and UI elements.

A library also contains a set of **choice/action rules** defining how a player
can obtain content.

A library author can create a new game, copy the template from one of their
characters, save a selected property subtree and linked UI cards as reusable
content, edit content metadata and search tags, and configure player choices.

### Indexed content search

The existing Engine `Library` maintains a case-normalized, inverted tag
index and compact search previews. The account service retains a revision-keyed
catalog cache. `GET /api/libraries/:id/content?tags=martial,rare` intersects
tag buckets and returns at most 100 previews (ID, name, description, icon and
tags)—**not** every definition's property subtree. A content add/update/delete
invalidates the cache. Content is loaded when an entry is deliberately chosen.
This does not avoid the local prototype's underlying JSON account-file read;
a production host will require indexed transactional persistence.

### Choice, condition and action rules

A rule specifies:

- `id`, `name`, `description` and `tags` to search,
- `count`: number of entries chosen or granted,
- `offerCount`: number of matching entries displayed (for example, 1 of 3),
- `trigger`: `manual`, `condition` or `action`,
- `automatic`: whether to grant the first matching entries without a choice,
- optional `repeatKey` (such as `level.value`) and `repeatable`.

`condition` triggers compare an Engine field path against a declared value;
their manual choices become available when true. Automatic conditions are
evaluated after permitted property mutations and when a character first
receives a template. Completed non-repeatable choices are recorded, including
the optional repeat key, to prevent accidental duplicate grants.

`action` triggers are activated through a server-side action endpoint,
including by a composable card button configured with `action: 'library'`
and its exact `actionId`. An action can add content automatically
(e.g., a temporary buff modelled as a reusable property), or make a choice
pending for the player. Rules and instantiated effects are declarative;
the client cannot submit arbitrary engine code.

When an entry is selected, only its property subtree and any optional
associated UI elements are added. Instance-relative `$root` references bind
to that particular grant, preserving independence between multiple instances.

## Friends, groups and parties

Each account can share its stable **AJ-...** friend code, or be found by
username. Friend requests still require explicit acceptance; a code is a
contact identifier, not a login or share-link credential. Friends' shared
characters appear in the Character Studio sidebar **grouped by owner**.

After sign-in, the **Parties & Groups** link opens the account-backed,
theme-matched [Party dashboard](PARTIES.md). A GM may create a party, invite
accepted friends and manage its membership. Players may join invitations and
add their own characters. Party participation never grants implicit Look or
Play access to another player's character.

Edit Mode always permits **designer layout dragging**, independently of
player-mode drag and drop. Only components explicitly enabled for gameplay
dragging and containers can move a linked inventory property, checked by the
server against the saved UI and Engine configuration. A card can also have
a completely transparent outer shell, and progress-bar captions have
independent above/below/left/right/inside positions.

## Visibility and collaboration

### Libraries

- **Private:** accessible only to the author.
- **Public:** appears in the community browser, with **summaries only** in
  directory results. Other users can inspect a library and choose its template.
- **Link-only:** omitted from the public directory; an unguessable 32-byte
  token is required to open it. Creating a new link rotates the token and
  immediately invalidates the old one. An authenticated player with the exact
  link can create a character from that game.

### Characters

- **Private:** owner-only, except explicitly granted friends.
- **Friends:** every *accepted mutual friend* can look at the character.
- **Link-only:** anyone with the exact link, logged in or not, can **look**.
  Link-only access never grants the ability to make edits.

A character owner may grant an accepted friend a specific role:

| Role | Permissions |
| --- | --- |
| **Look** | Read the character and its sheet. No writes. |
| **Play** | Operate character values/resources, use explicitly configured inventory drag/drop, choose available library content and invoke actions. Cannot add/remove properties, change formulas, metadata, or redesign the sheet. |
| **Owner** | All Play rights, plus rename/delete, manage sharing and grants, and configure owner-only settings. |

The **server** checks these permissions for every request. A Play account's
character PATCH mutations are limited to `property.value.set` and
`player.element.drop` (which must pass the existing configured drop
admission). All other design mutations are restricted to the owner, and
mixed batches are rejected before any transaction begins. This distinguishes
**operating** a character from **designing** it; playable value updates
remain a broad grant and should eventually be narrowed to explicit
action/resource inputs for a hosted GM-authoritative service.

Sharing UI visibility
is never used as authorization. Friendship requires an explicit request and
acceptance; removing friendship also revokes character access. Grants can be
individually added, changed or revoked. Private access is not silently inferred
from a remembered link. Stored link-token digests and library proofs are never
returned in character or library JSON responses.

## Browser workflow

Sign in, choose **Browse games**, select **My libraries** or **Community**,
and open a game. To author a game, use **+ Create game library** in the sidebar.
Copy the selected character as its starting template. To create a reusable
entry, select a property in character Edit Mode, open the library, and use
**Add from selected property**. Add descriptive, comma-separated tags.

During character creation, choose a configured game library rather than a
blank character. Link-only libraries can be entered with their exact sharing
token. The sheet and Engine game start from the chosen template. Once the game
has rules, **Choices and actions** appears above the sheet, showing eligible
abilities and actions. The author can also configure a UI button to invoke
a matching game-library action.

Use **Friends** to send/accept username or friend-code requests. Your accepted friends'
shared characters appear in the left sidebar. Owners use **Share** on a
character to configure Private, Friends, or Link-only viewing, and to grant
individual Look/Play permissions. The `?share=<token>` link opens the sheet
in read-only mode even without an account.

## Local HTTP API (selected routes)

All write requests require same-origin authentication and validate input.
Revisioned mutations reject stale writes with HTTP 409.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/libraries/public` | Public directory summaries only |
| `GET/POST /api/libraries` | List/create one's own libraries |
| `GET/PATCH /api/libraries/:id` | View an accessible library / edit owned metadata |
| `PUT /api/libraries/:id/template` | Copy one's own character into the starting template |
| `GET/POST /api/libraries/:id/content` | Search compact indexed content / add an entry |
| `GET/PUT/DELETE /api/libraries/:id/content/:entryId` | Inspect/edit/remove reusable content |
| `POST /api/libraries/:id/choices` | Create or replace an owned choice/action rule |
| `DELETE /api/libraries/:id/choices/:ruleId` | Remove an owned rule |
| `POST /api/libraries/:id/link` | Create/rotate a link-only library token |
| `GET /api/shared/libraries/:token` | Read a library with the exact link |
| `GET /api/shared/libraries/:token/content?tags=...` | Indexed search with link-only authorization |
| `GET /api/friends`, `POST /api/friends/requests` | Friend overview / request |
| `POST /api/friends/requests/:id/accept` | Accept a friendship request |
| `GET /api/characters/friends` | Friend characters with effective Look/Play role |
| `POST /api/characters/:id/sharing` | Set visibility or rotate a character link |
| `POST /api/characters/:id/grants` | Grant a specific accepted friend Look or Play |
| `DELETE /api/characters/:id/grants/:friendId` | Revoke a grant |
| `GET /api/shared/characters/:token` | Anonymous, read-only character view |
| `GET /api/characters/:id/choices` | See currently eligible choices and configured actions |
| `POST /api/characters/:id/choices/:ruleId` | Make an authorized content selection |
| `POST /api/characters/:id/actions/:actionId` | Activate a configured library action |

## Current security and deployment limitations

The browser and API implement the requested workflow **for local testing**.
The account service still uses file-backed persistence, in-process sessions,
no TLS, no robust multi-process concurrency, and no audited public identity or
social network. Do not expose its port on the internet. A public deployment
requires a transactional database, persistent secure sessions, CSRF/CORS
review, rate limits for social/share endpoints, abuse controls, data
retention/privacy policies, backups, a migration plan, and end-to-end browser
and accessibility tests. Link-only viewing is intentionally read-only.
