## Separate designer and player drag-and-drop

**Designer dragging is always available in Edit Mode**, independently of
the draggable/drop-container components. Select a card to find **Designer
layout & ordering**, where you can move it to a tab, nest it in an accepting
visual container, or move it earlier/later without using a mouse.

**Player drag-and-drop is optional.** Add the **Draggable item** component
to a card and the **Drop container** component to a destination. Both
cards must link exactly one property. During play, dropping the item
performs a server-checked Engine property move (respecting ContainerRuntime
if configured) and nests the visual card. This is different from simply
changing layout while authoring.

## Independent captions and transparent card shells

A progress bar offers two distinct placements:

- **Caption position**: above, below, left, right, or inside the bar.
- **Exact numeric values**: inside, left, right or below, with separate
  switches to show the current value and/or its maximum.

The **Transparent — show only the contained components** outer-shell option
removes the parent card background, border and shadow. Each child text,
icon, bar or button component retains its own colors, border and background.
This lets individual components blend into the sheet without a large
rectangular outer card.

## Friends, characters and parties

The main URL opens Character Studio sign-in. After signing in, use
**Parties & Groups** to manage party invitations and own-character rosters.
From **Friends**, share your `AJ-...` contact code or enter another player's
username/code. Accepted friends' shared characters are grouped beneath
your own characters by the owner's account. Look and Play permissions remain
individually enforced on the server.

The retired standalone combat, visual and editor demo pages have been
removed; the underlying Engine and visual-composition modules remain.
See [Party and GM rules](PARTIES.md) and [Game Libraries and Sharing](COMMUNITY.md).

## Game libraries, reusable content and sharing (local prototype)

Character Studio now separates a game library's **starting template** from its
indexed reusable **content**. Use **Browse games** to explore public summary
cards, or choose **+ Create game library** to save your own starting character
sheet as a template. You can save a selected property subtree and linked UI
cards into a searchable content collection, configure one-of-N level-up
choices, condition-triggered grants, or actions that offer/apply game content.

Friends' characters are shown in a dedicated sidebar section. **Look** allows
viewing; **Play** permits character manipulation. Only the owner can manage
grants or character visibility. Link-only character viewers do not need to
sign in, but cannot edit.

Details, endpoints, and deployment caveats are in [COMMUNITY.md](COMMUNITY.md).

## Component editor fixes — November 2026

The composable card editor now provides a single **Add component** button.
It opens a chooser describing every available component. Text, icon, button and
HP bar parts are independent; tooltip, drag/drop, and click behavior are
optional components rather than mandatory settings scattered across the
inspector.

**Drag and drop is opt-in.** A card can be a draggable item, a drop container,
both, or neither; existing saved flags continue to use the same
`draggable`/`dropTargetEnabled` fields. Keyboard-accessible move controls
remain available independently of dragging. The container admission rule and
accepted UI type filters are unchanged.

**Click behavior** can be inline expansion or a focused foreground popup.
A focused popup can reuse the card's visible content with no separate focused
textbox. In the sheet grid, expanding one card no longer visually stretches
the neighboring card; each card maintains its own independent expansion state.
An entirely empty, headerless card stays hidden.

**Card appearance** supports border thickness from 0 to 12 pixels. An HP bar
can show the current value, the maximum value, both, or neither, with text
inside, to the left or right, or below the bar. The existing
`barTextInside` boolean remains supported for older saved cards. Values are
still screen-reader accessible when the visual label is disabled.

**Property authoring** explicitly offers List and Dictionary. These are JSON
arrays and objects under the same underlying typed `json` Engine field, not
new runtime data types or a change to existing persistence. Authoring validates
their JSON shape.

User-owned game libraries, public/link-only visibility, reusable tagged
content, player choices, and friend Look/Play access are now available in the
**local development account prototype**. See [Game Libraries and Character
Sharing](COMMUNITY.md) for the implemented workflow and security limitations.
A production-hosted community remains out of scope.

## Authoring improvements — safe formula language, bar overlays, and drag/drop

These additions extend the existing v0.25 Character Studio without changing the
authoritative Engine, its canonical dependency paths, or old saved character files.

### Native-looking typed property values

The property inspector separates **Primary value** from optional **Subvalues**.
A newly created property has a selected datatype and a primary value by default;
older properties without one can add it explicitly. Internally, the primary
value is still the existing `fields.value` field, preserving old saves and
formula dependencies. An author need not create or manage a separate "value"
subvalue. The underlying Engine schema has **not** been replaced.

### Direct value and formula authoring

The same value input accepts a typed literal or a safe formula. Examples:

- `21` — stored number.
- `endurance + level * 4` — calculated number.
- `mana.current` — another property's subvalue.
- `` `Hit Points` + 5 `` — property names containing spaces (backticks).
- `max(0, mana.current - 3)` — supported functions.
- `=21` — force a constant expression rather than a stored value.

Autocomplete suggests uniquely named existing properties and their subvalues.
Names are resolved at authoring time to stable property IDs and the existing
declarative expression AST; no JavaScript execution or separate recalculation
engine is introduced. Duplicate display names produce an ambiguity error,
requiring use of the stable ID. Functions: `min`, `max`, `floor`, `ceil`,
`abs`, `if`, `coalesce`, `concat`. Operators include arithmetic, comparisons,
logical AND/OR, unary minus and NOT. Expression size and depth are bounded.
Formulas are parsed when saved; the evaluator continues to use its incremental
dependency graph, cached reads and cycle handling.

### Incremental formula reference autocomplete

The FormulaSuggestionIndex stores property IDs, readable names and subvalue
names once when a character is selected. The authoring editor updates the
index **only** when the confirmed mutation creates/removes/renames a property
or adds/removes/renames a field. Updating a value or formula does not rebuild
the catalog. Each keystroke performs a bounded binary prefix lookup on
sorted cached strings (O(log N + matches returned), up to 10 suggestions),
with **zero Engine reads** or per-keystroke property/subvalue enumeration.

When multiple properties share a display name, suggestions insert the stable
property ID instead of a name that would be ambiguous. Switching characters
or resynchronizing from an external revision rebuilds the catalog once.


### Review fixes — reaction preemption and stable formula names

When an Encounter reaction is queued at higher Speed but initially blocked,
the scheduler remembers that blocked candidate. If a later handler changes
eligibility, it rechecks at the handler boundary and preempts when appropriate.
Unrelated handler boundaries still avoid heap scans. Regression tests cover
both blocked/unblocked and normal faster/slower reactions.

The formula inspector now uses collision-aware aliases from the cached index:
it renders ambiguous references as stable IDs rather than mutable display names.
Formula parsing always prefers an exact stable ID when one exists. This keeps
existing formulas editable after property renames, duplicate names, or alias
collisions. The index uses O(1) cached name and ID checks when rebuilt.

### Styled progress bars

Composable progress bar parts support configurable fill, empty-track and text
colors, height (8–96px), and a centered current/max text overlay. New bars use
the overlay by default; older bars continue to show the text below unless
converted explicitly. The number label remains centered across the whole track,
even at zero HP. Appearance is presentation-only, and progressbar ARIA values
are kept up to date.

### UI drag/drop and conditional containers

In Edit Mode, drag UI cards to reorder them, drop them onto a configured UI
container to nest, or onto a tab to change tabs. Per-card options control
draggability, whether it accepts children, and accepted UI element types.
The server validates nesting; self-nesting, cycles, disallowed types, and
optional declarative `dropWhen` conditions fail before committing layout.
For example, `container.nextCount <= 3 && drag.type == "text"` limits a
UI container to three text elements. Supported references are
`drag.id`, `drag.type`, `drag.props.<name>`, `container.id`,
`container.type`, `container.childCount`, `container.nextCount`,
and `container.props.<name>`. UI rules cannot read character state and
cannot execute JavaScript. UI moves do **not** move property or inventory data.
The inspector also provides select menus for keyboard or touch navigation.

Drag a property onto another property in the property tree to change the
authoritative hierarchy. Optional saved `containerConfig` definitions are
attached to a `ContainerRuntime` during server mutations and enforce the
existing insert/remove/state constraints. The property inspector can add
numeric sum aggregates and admission expressions such as
`item.metadata.category == "weapon"` or
`proposed.load <= container.maxLoad`. Rejected operations do not mutate
the hierarchy or its revision. Existing contents are never automatically
ejected. The rule editor accepts declarative expressions only.

### Compact configuration help

Configuration dialogs use responsive two-column fields on larger screens,
single-column fields on mobile, contextual helper icons (focus/hover/tap),
in-place data editing, and expandable sections for advanced configuration.
Tooltips are attached to each generated configuration field, with explanatory
text for common controls and useful fallback descriptions. The older Visual
Composition Editor is still a separate authoring tool and is not restyled by
these Character Studio changes.

### Verification

`npm test` checks the browser module syntax, typed formula parsing, named
reference resolution, rejected expression inputs, saved admission rules,
UI nesting, and existing Engine/regression tests. Browser pixel-level,
touch gesture, screen-reader, and cross-browser end-to-end verification still
remain release work. The development account server remains localhost-only
and is not production authentication.

---

# Character Studio and local account prototype (v0.25)

## Property values and streamlined editor (v0.25)

When creating a **property**, enter its name (e.g. Mana), choose Number, Text, True/False, or Structured JSON, and optionally enter a starting value. An opaque property ID is generated automatically. The name identifies its own primary value in templates: `{{Mana}}`. Optional named subvalues use `{{Mana.current}}`. Internal Engine expressions still reference property IDs and fields, not names. If two linked properties are both named Mana, use the unambiguous ID; duplicate-name aliases are not resolved.

UI elements also receive generated IDs. Instead of scrolling through a property checkbox list, search for a property, click a result to link it, or remove a selected property by clicking its chip. Text auto-completion supports typing `Mana` directly or using `{{` syntax. Inspector fields now save on blur/change, reducing repetitive buttons.

New UI cards use **warm bronze**, not green. Empty cards with expanded information do not display a fake body placeholder. Progress bar components display a visible bar, with selected Current and Maximum linked numeric subvalues, optional caption and fill color.

Select **Delete character** to open a themed confirmation dialog. You must type **DELETE**; the server also verifies account ownership, explicit confirmation and the latest revision. Deleted local character records have **no recovery feature**, so export important data first. The local account service must not be deployed publicly.


## What starts now

Run `npm.cmd install`, then `npm.cmd run web` in Windows PowerShell.
Open **http://localhost:4173/** to sign in to the account-first
**Character Studio**. After signing in, use **Parties & Groups** to open
`/web/parties.html`. The standalone combat, composition, and visual editor
demo pages have been retired; the reusable engine code remains.

The workspace deliberately uses the Visual Composer's charcoal, warm amber,
subtle bronze borders, serif headlines, and restrained typography. The
toolbar switches between complete light and dark palettes. No account
passwords are stored in browser storage; only the non-sensitive theme choice
is remembered locally.

## User workflow

1. Register a **local development** account and sign in.
2. View character cards belonging to that account.
3. Create or select a character. Every character has a stable random ID,
   distinct display name, revision, separate Engine save and a presentation.
4. Click **Edit Mode**. The interface exposes a property tree, `+ Add`
   property and `+ UI Element`, plus add/rename/remove tab actions.
5. Select a **property** to rename/reparent/remove it; edit arbitrary
   typed field values, formulas (expression AST JSON), metadata, and add/remove
   subfields. Parent/child structure uses the Engine's own hierarchy.
6. Select a **sheet element**, on-screen or via the inspector, to edit type,
   label, main field binding, maximum field, description, tooltip, display
   ordering, click-to-expand behavior, icon, text template, grid span, and
   position. The advanced JSON inspector exposes additional supported
   `ElementSpec` options like selector collections, visibility, children
   and game commands.
7. In view mode, card tooltips are available by hover/focus and cards with
   expansion enabled can show property fields, dependent child element values,
   and collection member names. The sheet uses values calculated by that
   character's Engine.

The Editor updates one character at a time. A command is submitted with the
character's last-known revision. The service validates ownership and
rejects outdated revisions with HTTP 409 instead of overwriting another edit.
A failed batch is never written to disk. Sheets are persisted separately
from a character's game data.

## Simplified Edit Mode in v0.23

**A property has no required subvalues.** New properties start with an empty `fields` dictionary; the Subvalues inspector shows `+ Add subvalue` if you want to add typed data. Formula editing, metadata and deletion remain optional.

**A UI element can link several properties.** Select the UI element, check the character properties to expose, then click **Save linked properties**. All of their subvalues are listed below as usable tokens. In text, tooltip, expanded-info or bar caption input, type `{{` to see an autocomplete menu; selecting `{{health.current}}` inserts the reference. The linked property name is not a mandatory “main” property, and an element can exist with no linked property.

**Display features must be added explicitly.** New UI elements have no HP bar, tooltip, extra description or comparison field. Use **+ Add feature** to add a Text block, Progress bar, Tooltip, Expandable information or Button. Each feature reveals only its own fields. Reorder features with arrows or remove them with ×. A progress bar asks for *Current value* and *Maximum value* only because it needs both for a ratio. Linked properties may be reused in different features.

**No calculation dependencies are created by UI links.** The UI keeps a property-ID → displayed-cards reverse index, and only refreshes cards when linked property values actually change. Merely evaluating, invalidating or reading values does not cause a UI redraw. Sheet layout editing continues to be separate from Engine state mutations.

Property creation, UI-element creation, tab creation/renaming, subvalue creation, metadata, deletion confirmation and character renaming now use styled forms/dialogs rather than browser prompts. Inspector labels have contextual help via hover/focus ? icons. Legacy elements saved in earlier versions still render, while new elements use the modular feature interface.

## Composable cards, styled headers and focus (v0.24)

The UI element is now a **container**, not a single textbox. Create an element, link the character properties it needs, and configure a separate header (title, icon, background/text color) and optional whole-card border/background. Click **+ Add component** to add any number of **Text**, **Progress bar**, **Icon**, or **Button** parts; every part can have its own label, color, border, alignment, grid column, width and order.

**Four textbox modes:**

1. **Display textbox:** appears directly in the tab.
2. **Expanded textbox:** appears under the visible content when clicking an expandable card.
3. **Focused rich textbox:** appears when clicking a card configured to open a larger focused dialog; the dialog includes regular display parts followed by focused content. Rich text supports `**bold**`, `*italic*`, and simple bullet lines; `{{property.field}}` variables still work.
4. **Hidden textbox:** a conditional textbox that can occupy the display, expanded, or focused slot. Choose a linked subvalue and comparison. If false, it occupies no space at all.

A card's **Click behavior** offers *None*, *Expand inside card*, or *Focused popup*. You cannot simultaneously select expansion and focus. If all expansion or focus content is hidden by conditions, the card has no expansion/focus indicator or click action. When content exists, the entire card is clickable, signaled by a small chevron for expansion or a focus symbol, not a fixed “More information” button.

**Layout:** Each sheet tab can use 1, 2, or 3 columns. Within a three-column tab, choose card width 2 and start **Left** for left+middle, or start **Middle** for middle+right. Within the card, every part also has independent three-column width and position—such as Quantity on the left and Weight in the middle, followed by a full-width Description.

**HP bar:** Link the HP property, add a **Progress bar** component, then select the **Current / HP value** and **Maximum / Max HP** fields. The bar uses their numeric ratio. Set the bar caption, colors, and position as desired. No unused “comparison” field is shown until the bar is actually created.

Legacy feature-based cards still render. In the inspector, **Convert to composable card** upgrades older flat features into repeatable parts without deleting the original configuration. Review the converted layout afterward. The app remains a localhost development prototype; it is not certified for public deployment.

## Local account and password storage — not public production auth

The development HTTP service listens on `127.0.0.1:4173`. Users live in the
gitignored `.ajourney-dev-data/accounts.json`. Passwords are individually
salted, hashed with Node's asynchronous scrypt (N=32768, r=8, p=1), and
compared using timing-safe equality. Browser cookies contain only a
random 256-bit opaque session token: sessions are held in server memory,
and cookies are `HttpOnly`, `SameSite=Strict`, with a maximum age of
seven days. The HTTP development cookie does not use `Secure` because this
local server is not TLS. Login has a limited in-memory brute-force throttle,
and write requests are checked for same-origin browser context. JSON requests
are size/shape bounded. The service uses a serialized in-process mutation
queue and a temporary-file rename for storage writes.

**This is a functional, security-conscious LOCAL DEVELOPMENT demonstration,
not an internet-deployable account service.** It deliberately does not
provide public networking, TLS termination, vetted framework session
management, database transactions, distributed locking, persistent
rate-limit enforcement, account recovery, email verification, multi-device
session management, admin audit logs, backup/restore, penetration testing,
or production threat modeling.

Never expose this port publicly. Never enter a real reused password.
For production, place the same account/character ownership contract behind
a maintained authentication provider or security-reviewed identity service,
a transactional database (for example PostgreSQL), encrypted transport with
secure cookies, authenticated GM permissions, idempotency controls, and
operational security monitoring. Do not replace this disclaimer with a
production-ready badge until those controls are tested.

**Game time is entirely separate.** Account session expiration uses server
time; game conditions and actions still only advance through explicit
Encounter game events and rounds. There are no offline character effects.

## Design constraints and known gaps

- Engine state stays one-per-character. An account owns a collection of
  independent character records, not Engine copies for every UI tab.
- Sheets are configurable presentations of that character; no character
  value is stored in a sheet layout. The initial app supports one associated
  sheet per character; multiple independent sheet views remain future work.
- The account JSON file is only a small single-process development store;
  its full-record rewrite and rehydration of a complete Engine on every
  editing request are **not** the intended production performance model.
  A production Character Manager should keep active character Engines
  loaded, persist revisions transactionally, and unload inactive ones.
- UI fields and layouts are editable today; general-purpose authoring of
  every RuleDefinition, Modifier, Event, Handler, and complex Encounter
  action still needs a dedicated rules editor.
- An advanced element JSON editor is available, but arbitrary untrusted
  visual HTML/CSS/SVG must be separately sanitized and approved. The
  character editor uses text-based rendering, not user-generated raw HTML.
- Authentication, concurrency and data integrity need deployment-scale
  verification; actual browser E2E and accessibility tests remain open.

See [Production Readiness](PRODUCTION_READINESS.md),
[Design Alignment](DESIGN_ALIGNMENT.md), and [Developer API](API.md).
