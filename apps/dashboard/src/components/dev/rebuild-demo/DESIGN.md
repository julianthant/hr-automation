# Rebuild demo — historical design brief

Use the [frontend map](../../../../../../docs/engineering/frontend-map.md#editor-and-synthetic-pages) for current owners, design decisions and checks. The original demo notes below document the synthetic prototype only. Their instructions and proposed follow-ups are historical.

> **The principle:** this is a dense, keyboard-first console for one operator who
> files real HR transactions all day — every pixel either helps them see what
> needs them or gets out of the way.

Consequences of that one line, in order of authority:

1. **Attention is the scarce resource.** Exactly two things may shout —
   `Waiting on you` and `Failed`. Everything else recedes on a ladder.
2. **Density beats decoration.** More true rows on screen wins over more
   whitespace. No hero spacing, no illustrations, no marketing gloss.
3. **Nothing may lie.** No fake progress, no "probably fine" empty state, no
   success styling on an unverified write. This mirrors the codebase's
   fail-loud rule at the pixel level.
4. **Parity is ratified.** The rebuilt dashboard must still read as the same
   product to the operator who uses it daily (`docs/rebuild/reviews/second-look-2026-07-22.md`
   §6.6). Raise quality *within* the existing language; never introduce a new one.
5. **A surface renders what the descriptor SERVES.** Grouping comes from a
   workflow's own `category`; what a start accepts, offers and flags comes from
   its own `start` capability. A surface that branches on a workflow id to
   decide what to draw is a surface that cannot serve the next workflow — and a
   workflow that declares nothing of a kind draws nothing of it.
6. **A professional dashboard does not explain itself.** Explanatory prose is a
   defect unless it lives inside an **ⓘ**. See the next section — it is binding.

## Run launcher

The launcher is workflow-first. Its compact numbered wizard is an honest projection of the current
task: **Input** always leads, followed only by the opt-in `Steps`, consequence-driven `Values`, and
opt-in `Options` stages that are actually present, with **Confirm** always last. The ordinary task path
is **Input -> Confirm**. The desktop workflow rail stays visible because it is the fastest way to change
work; at narrow widths it becomes a single select so the form keeps the full viewport. There is no old
verbose Review surface and no example-value row.

The working area is one compact column beside the workflow rail. One gear beside the workflow title
opens the shared keyboard-aware dropdown, anchored below the trigger and over the form without shifting
it; the menu holds `Default steps` and `Default options`, both checked initially. Unchecking `Default
steps` adds a `Steps` stage where every declared step starts selected. Turning a step off adds a `Values`
stage containing the values that step would have resolved; Next stays disabled until they are supplied.
Unchecking `Default options` adds the `Options` stage. Every pre-confirmation stage ends in Next. Only
Confirm carries Start, and it summarizes the scope, deviations, destination, and safety facts needed to
commit without recreating the old Review page. Safety gates remain visible and locked.

---

## The product does not explain itself

> **A professional dashboard does not explain itself. Explanatory prose is a
> defect unless it lives inside an ⓘ.**

The operator, verbatim: *"i feel like the dashboard right now is bloated with
extra information like explanations and descriptions that we dont need… explaining
what a button do with a description or things like that will bloat the frontend."*

**A sentence on a surface must be a fact about the RUN in front of you.** A
sentence that would be equally true of every run in the product is a rule of the
product, and a rule of the product is not information — it is teaching, and it
costs the same pixels every time it is drawn whether or not anyone needed it.

Deleted on sight, wherever they appear:

- a description under or beside a control saying what pressing it does
  (`member rows appear when you approve`, `Save records these values as a
  correction`) — the control's own label says it, and its `title` carries the
  descriptor's `detail`;
- a caption beside an icon that repeats the icon (`✕ Cancel group`);
- the UI describing its own mechanics to the operator standing in it
  (`13+ members · opened in place`, `a panel that vanishes when idle is a panel
  you stop trusting`);
- the product asserting its own correctness (`badges and pills all go through one
  counting path — they cannot disagree`). If it is true, hold it with a test; if
  it is not, the sentence is a lie in the UI.

**Where it goes instead: the ⓘ.** The `Popover` behind an `IconButton size="xs"`
(wave 4, on every queue row) is the sanctioned home for anything the demo needs
to teach — reachable by pointer, touch and keyboard, quiet at rest, and costing
the surface nothing until it is asked for. Put the rule there, in full.

**Two exemptions, and only two.** Neither is explanation:

- a **`Refusal`** — it must say what was *not* done and why, or the operator
  cannot act on it;
- a genuine **hazard** about this run — a stale checkpoint, a staged write, an
  unresolved park. These are outcomes, not teaching.

An **empty state** still owes three things and no more: what would be here, why
it is not, and what to do. It does not owe a defence of the design.

---

## How to build a surface

```tsx
import { Panel, PanelHeader, Button, StatusPill, dsText } from "../demo-ui";
```

- **One import**: `demo-ui.tsx`. Never import from `ds/*` directly.
- **Compose primitives.** If a primitive is missing a variant you need, add it
  *in the primitive*, so every surface inherits it. Never fork one locally.
- **Never write a literal value** for colour, size, radius, shadow or duration.
  If a token is missing, add it to `ds/tokens.css` — that file is the only place
  a raw value may appear.
- The specimen page `DemoUiKit.tsx` shows every primitive in every state. Skim
  it before choosing a component.

---

## Tokens — what to reach for

All tokens are CSS custom properties in `ds/tokens.css`; `ds/tokens.ts` exports
the class names you type. Use `bg-[var(--ds-…)]` / `text-[color:var(--ds-…)]` /
`border-[color:var(--ds-…)]` when you need one directly.

### Surface (depth = surface + hairline, never shadow)

| Token | Use |
|---|---|
| `--ds-surface-page` | the app background, behind everything |
| `--ds-surface-1` | the default plane: panels, cards, bars |
| `--ds-surface-2` | inset wells, table headers, code blocks |
| `--ds-surface-3` | hover / pressed / selected fill |
| `--ds-surface-overlay` | dialogs, drawers, menus, tooltips |
| `--ds-surface-scrim` | behind a modal |

A `Panel` sits on the page, a `Card` sits in a Panel, a `Well` sits in a Card.
**Anything with a shadow is floating.** If it does not float, it has no shadow.

### Text

`--ds-fg` (values, names) → `--ds-fg-secondary` (supporting) →
`--ds-fg-muted` (labels, meta, units) → `--ds-fg-faint` (disabled, placeholder).
Four steps. If you want a fifth, the surface is saying too much.

### Type — seven sizes, and only these

| Class | Size | Use |
|---|---|---|
| `dsText.display` | 20px | the one big number on a summary |
| `dsText.section` | 16px | dialog titles, page section heads |
| `dsText.title` | 14px | panel and card titles |
| `dsText.ui` | 13px | control labels, row titles, nav — **the default** |
| `dsText.body` | 12px | table cells, log lines, descriptions |
| `dsText.meta` | 11px | timestamps, trace ids, chips, footers |
| `dsText.micro` | 10px | count badges, kbd |
| `dsText.caps` | 10px upper | group headers, column heads — never sentences |
| `dsText.nums` | — | **every** id, count, duration, rate, amount |

### Colour — one accent, four semantic hues, and nothing else

The live palette is capped: **one accent** plus **info / success / warning /
danger**. There is no categorical hue. `--log-cyan|teal|violet|slate` are
retired — the first three resolve to steps on a neutral ink ramp and
`--log-violet` resolves to the warning amber, so a log stream that used to
paint four categorical hues on top of four status hues now paints one.
Differentiate a category by **icon, label, type weight or a single subtle
tint** — never by giving it a hue.

#### The one exception: direction

`--ds-read-*` (blue) and `--ds-write-*` (purple) colour **which way a value
moved**, and nothing else. This is one semantic axis with two tones, not a
category palette, and it is justified because direction is *information*: both
the log stream and the Data ledger interleave what a run read with what it
wrote, and the write is the line that changed the world.

The rules that keep it narrow:

- Used for a value's direction **only** — never a heading, a chip, a status or
  a section label.
- Both surfaces use the same pair, so blue means the same thing in the Data
  ledger as in the log stream.
- The **arrow icons stay**. Colour is never the only encoding.
- Text and meaningful icons read `-fg` (4.5:1); rails and fills read `-mark`.

Teal was rejected for writes: at 4.5:1 on Paper Ink it collapses toward the
success green, and a write must never borrow the colour of *verified*. Amber
was rejected: it is reserved for "a human is involved", so every write would
shout at gate volume.

**The accent is not automatically the action.** `--ds-accent` is the primary
button's fill and `--ds-accent-mark` is the identity note. On Paper Ink they are
the same indigo. On Graphite Warm they are NOT: its accent is amber, the same
family as `warning`, so filling every primary button with it would make the
primary action shout at exactly the volume reserved for `Waiting on you` — a
rule-1 violation. There, the primary action is the highest-contrast neutral fill
and the amber survives on marks. The **queue toolbar's `Start a run` is the one
exception**: it uses the **`brand` button variant** (`--ds-info-solid-*`) so the
product launch CTA reads as info blue on Graphite Warm rather than the same
near-white chip as every dialog primary.

### Themes — a togglable pair

Two compositions of one product, selected by a `data-demo-theme` attribute:
**`dark` — Graphite Warm** (warm near-black, depth from surface + hairline) and
**`light` — Paper Ink** (tinted page, white cards, depth from a shadow). Each is
authored as its own block in `ds/tokens.css`; neither is a lightening of the
other, and four of the five hues are re-picked between them.

`useDemoTheme()` (exported from `demo-ui`) owns the selection, persists it, and
stamps the attribute on **`<html>`, `<body>` and the demo's root container**.
All three matter: the shipped dashboard hardcodes `class="dark"` on `<html>`
*and* `<body>`, and a `.dark` ancestor re-scopes every token — so the theme
selectors are written to outrank it on the element that carries it. Every
overlay portals to `<body>`, which is why the body stamp is not optional.

### Space — 8px rhythm

`hair 2 · tight 4 · snug 6 · base 8 · cozy 12 · loose 16 · section 24 · page 32`
Inside a control: hair/tight. Between controls: snug/base. Between groups:
cozy/loose. Between page sections: section/page.

### Size, radius, elevation, focus, motion

- Heights: `--ds-h-xs 20 · sm 24 · md 28 (default) · lg 32`; `--ds-h-row 32`,
  `--ds-h-bar 36`, `--ds-h-topbar 44`.
- Radius: `xs 3 · sm 4 (chips) · md 6 (controls, rows) · lg 8 (cards, panels) ·
  xl 12 (dialogs) · pill`.
- Elevation: **0 is the default.** `ds-elev-1` raised card, `2` menu/popover,
  `3` dialog/drawer.
- Focus: one ring, `dsFocus` on every interactive element. Never remove it.
- Motion: `--ds-dur-1 90ms` press · `2 140ms` default · `3 200ms` entering ·
  `4 260ms` drawer. Easings `--ds-ease-out / -in / -standard`.
- Layering (`dsLayer`): `sticky z-10 · menu z-20 · drawer z-30 · modal z-40 ·
  toast z-50`. Arbitrary z-index is banned by the architecture guard.
  **A `Popover` cannot be opened from inside a `Dialog`** — it portals at
  `menu` (z-20) and the dialog is z-40, so it opens *behind* it: the
  accessibility tree says it opened and the screen says nothing happened.
  Anything disclosed from inside a dialog is disclosed **inside** the dialog.

---

## The eight statuses — the load-bearing decision

Render a status **only** via `<StatusPill>` / `<StatusDot>` from `demo-ui`.
Never hand-roll a coloured span, never change an icon, never abbreviate a label.

Each status is separated on **four independent channels** — hue, emphasis tier,
icon and label — so colour is never doing the work alone.

| Status | Hue | Tier (the non-colour cue) | Icon | Loudness |
|---|---|---|---|---|
| **Review** (was Waiting on you) | info blue `--ds-info-solid-*` | **solid fill**, dark ink, semibold, **no age**, word only | `UserRoundSearch` (solo/filters) | **1 — loudest** |
| **Failed** | red `--destructive` | **solid fill**, dark ink, semibold | `TriangleAlert` | **2 — loudest** |
| **Write parked** | amber, dashed | tint + **dashed** hairline (nothing else dashes), **no age** | `PauseCircle` | 3 |
| **Done** (with warnings) | amber, faint tint | **word only** (`Done`) + muted grey — FYI; △ count chip beside it names the warnings | `CircleAlert` (solo/filters) | 4 |
| **Running** | **none — neutral** | tint + **the only spinning icon** | `Loader2` | 5 |
| **Queued** | neutral | **outline only, no fill** — nothing has happened yet | `Clock` | 6 |
| **Cancelled** | neutral muted gray | **solid fill**, dark/light ink, semibold, **no icon, no strikethrough** — same shape as Done | `Ban` (solo only) | 7 |
| **Done** | green `--success` | **solid fill**, dark ink, semibold, **no icon, no age** | `CheckCircle2` (solo only) | 8 — quietest of the solids |

Three decisions worth knowing:

- **Waiting, Write parked and Done-with-warnings all share amber on purpose.**
  Amber means "a human is involved". Solid fill = act now; dashed = a write is
  in doubt; faint tint = look when you can. The fill weight, not the hue, is
  the priority signal. The warnings Done pill says the same short word as
  verified Done; the amber tint and the △ count chip carry the qualifier.
- **Running has no hue.** It is the most common status on screen, so a hue
  spent there is a hue spent everywhere. Its spinner is the only moving icon in
  the product, which is a stronger signal than a colour ever was.
- **Cancelled is neutral, not amber and not red.** A deliberate stop is neither
  a warning nor a failure; the solid gray pill (same shape as Done) carries it.
- **Done is a green solid pill — word only.** Same shape as Waiting on you /
  Failed, quieter hue. No icon on the pill (the row already leads with the
  check), and never an age suffix. The receipt proof lives on the Receipt tab,
  not as a second shield glyph beside the status.

Every status carries two colour tokens, and they are not interchangeable:
`--ds-status-<s>-fg` is what it is rendered as **text** (held to 4.5:1 on every
surface), `--ds-status-<s>-mark` is the raw swatch for the **dot, rail and bar**.
On the light theme they differ — the swatch that reads as a 6px dot fails as
11px body text.

`StatusDot` shapes by tier: filled **disc** (solid) · **ring** (dashed/tinted/
outline) · hollow ring (ghost). Always pair a bare dot with the label somewhere
in the row — the dot carries an accessible name, but the eye needs the word too.

Always pass `age` when you have it — `StatusPill` suppresses it on Review,
Write parked, and Done. *"Waiting on you · 10m"* used to be a priority signal;
the timer now lives on the detail outcome bar / footer where triage needs it.

---

## The three shapes every surface repeats

These exist because twenty surfaces each invented their own version. Reach for
the component; do not re-draw the pattern.

| Shape | Component | The rule |
|---|---|---|
| **A refusal** — the product declined, on purpose | `Refusal` | Always carries a `code`, and says what was **not** done (`outcome`). Uses `ShieldAlert`, never `TriangleAlert`: the triangle means something broke, the shield means something was refused. A `Banner tone="danger"` is for a *failure*; a refusal is a different sentence. |
| **A provenance line** — where this came from | `MetaLine` | ids, codes, clocks, actors, hashes — `dsText.meta` + `dsText.nums`, segments joined with ` · `, empty segments dropped. **Never `font-mono`**: that loses the tabular figures that stop a clock from jittering. |
| **A group heading** | `SectionLabel` | Never hand-roll `cn(dsText.caps, dsFg.muted)`. |
| **A card's bottom edge** — what must land on ONE line across a row of cards | `CardBody grow` + `CardBase` | Sibling cards in a grid stretch to the tallest, so a card whose description wraps one line further pushes its trailing control a line below its neighbour's. `CardBody grow` makes the body claim the row's slack; `CardBase` (`mt-auto`) is what actually sits on the bottom edge. Never fix this with a fixed `mt-*` on the trailing element — that is the bug, not the fix. The slack lands ABOVE the base and is left empty on purpose: a card with less to say has less to say. |
| **Cards read ACROSS, not down** — two readings of the SAME thing | `CompareGrid` + `CompareCard` | `CardBase` pins the bottom edge and nothing above it, which is right for cards each describing their own thing. It is not enough for two identity candidates or a pair of compared readings, because the operator reads HORIZONTALLY — name against name, EID against EID, reason against reason. These share the ROW tracks (`grid-template-rows: subgrid`), so a track is as tall as the tallest cell across the band. **Every card renders the same number of children in the same order**, one per track; a card with nothing for a track renders it EMPTY, because that empty cell holds the space its neighbour needs. Columns are `auto-fit`, so N is never two — three candidates wrap into a second band with its own tracks. |
| **A sub-selection** — a choice that shapes a run before it starts | `StartChoiceControl` | Rendered from what the workflow's descriptor DECLARES (`DemoWorkflowRef.start`), never from what a component knows about that workflow. A choice the target fixes is a `LockedValue` with its reason, not a one-option select. An option that exists in the target system but is not wired is offered **disabled with its reason** — hiding it teaches the operator the product has never heard of it. A workflow that declares none shows none: no empty scaffolding. |
| **A wrapping row of peer facts** | `ChipRow` | Chips are of wildly unequal width, so a `flex-wrap` row ends each line wherever its last chip stopped and orphans one on line two — four facts then read as three-plus-one. `ChipRow` lays them on a `--ds-w-chip-cell` track, so every line ends on the SAME edge and the wrap reads as a second row of a table. A row mixing a chip with a sentence or a button is not this. |
| **An object's own commands** | `ContextMenu` | Right-click the object; never a `⋯`, which is a control whose only job is to admit there are more controls and which costs a slot on every row. The items come from the object's served `actions[]` at the `menu` placement, so a command the surface did not send is unreachable rather than hidden. **Keyboard parity is not optional**: the platform's Menu / Shift+F10 key opens it (the browser dispatches `contextmenu` on the focused element), and a shell binds one shortcut through `openContextMenuFor()` — in this demo that is `m`, registered in `DEMO_SHORTCUTS`. |
| **A recorded value** — something the run OBSERVED | `ValueField` / `LockedValue` | A value the operator may correct is drawn as a **field at rest** (control border, inset surface, pencil) — never a bare `<input>` with a transparent border, which is invisible until hovered or already edited. One the operator may **not** correct is flat text with a lock and no box: the pair is told apart by SHAPE, not by a badge and never by colour. Do not make everything look like a field to be consistent — "you may change this" against "you may not" is load-bearing. Dirty is a fill and a border, never ink, and is always paired with a word. |

A dialog's quiet left-hand note goes in `DialogFooter`'s `meta` slot, not a
hand-rolled `mr-auto` span — see the footer rule below.

### A command's answer is mounted where the command is reachable from

> **If a control can be pressed from anywhere on a surface, its result has to be
> visible from anywhere on that surface — and it is keyed to the object it is
> about.**

Two ways this breaks, both of them found by pressing the button rather than by
reading the code:

- **Scoped too narrowly.** A `Relaunch` in a panel FOOTER is reachable from every
  tab; mounting its result inside one tab panel means pressing it from any other
  tab looks like nothing happened. The answer goes above the tab set.
- **Not keyed to its subject.** Clearing a result when the operator CLICKS
  another row is not enough — a search, a filter or a re-anchored selection
  moves the subject without a click, and a stale result then sits over a
  different object claiming to be about it. Store the result WITH the id it came
  from and render it only on a match.

The same reasoning covers a **hazard**: it belongs on the control that can cause
it, and it escalates on the value the operator has actually typed — not on the
value the server currently holds.

### Where a thing goes: the top states, the stream explains

> **The panel top carries a one-line state and its action. The substance lives
> in the log stream, at the point where it happened.**

The Log Panel is opened to read the stream. Every band stacked above it is
subtracted from the one thing the panel is for, and a band that restates what
the band above it already said teaches the operator to skim past both. So a
state that needs explaining gets **one line and one control** at the top, and
its full surface is rendered inline in the stream, at the line that produced it,
where the lines above it are the argument for it.

Two surfaces are built this way and nothing may regress them:

- **A decision** (`Waiting on you` / `Write parked`) — the header's status pill,
  the outcome line's `Review` / `Resolve`, and a dismissable floating notice
  while the decision is out of reach. The decision itself is `InlineDecision`.
- **A failure** — the outcome line's one sentence and its remediation verb. The
  record itself is `InlineFailureRecord`, and a failed run **opens on the logs**
  so it is never behind a tab.

Two things this rule does **not** license:

- **It is not "collapse it".** The write-state sentence (*"Nothing was written
  to UCPath, Kronos or Kuali…"*) is the difference between a safe retry and a
  duplicate termination. It moved into the stream because the stream is
  **visible**; putting it behind a disclosure would not have been the same move.
  What may sit behind a disclosure is diagnosis — the progress ledger, the cause
  chain, the fingerprint — never what is half-done and never what is safe to do.
- **It is not "hide it".** Whatever moves into the stream keeps a persistent,
  undismissable route from every tab, and that route must actually travel there.

## Layout rules

- A screen is **Panels**. A Panel has one `PanelHeader`, an optional
  `PanelToolbar`, exactly one scrolling `PanelBody`, and an optional
  `PanelFooter`. Only the body scrolls.
- **A panel has ONE scrolling region and its track runs the panel's full
  height.** Operator: *"the scroll wheel on the side of the log panel should be
  one piece and not separated by dividers."* A header, an outcome line and a tab
  bar stacked OUTSIDE the scroller, with each tab body owning a scroller of its
  own, produce a track that starts a third of the way down and stops short of
  the floor — a segment, not a rail. Everything that must stay put goes INSIDE
  the one region as a **sticky** block (`top-0` for the head, `bottom-0` for a
  search bar or an action bar), not above or below it. Two consequences that
  bite: a sticky child of that region needs the head's height to sit below it
  (`--ds-panel-head-h`, published by the panel that owns the head), and a
  sticky element must NOT carry the head's `z` — the head is earlier in the DOM,
  so an equal z makes every step heading paint straight over the tab bar.
- **Anything anchored to a panel's box, not to its content, lives OUTSIDE the
  scroller.** An `absolute` child of a scrolling element is positioned against
  the scrolled content and slides away with it.
- Tables get `THead` (sticky) and a `label` — a header must survive scrolling a
  long queue, and an unnamed table is a mystery to a screen reader.
- **One primary and at most one danger action per surface.** Actions go
  right-aligned in a footer, primary last, so the eye ends on the verb.
- **Every dialog footer is the same footer**, in this order:
  `meta (quiet, left) · Back? · Cancel · [primary]`. Put the quiet note in
  `DialogFooter`'s `meta` prop. The dismiss verb is **`Cancel`** when the
  surface was building something that will not now exist, and **`Close`** when
  it was only showing you something. Never both words in one flow.
- **Cards in a grid end on one line.** Give every one `CardBody grow` and put
  the trailing control, caveat or compared pair in `CardBase`. A trailing
  element held down by a fixed `mt-*` will sit a line low the moment a sibling
  wraps.
- Rows are `--ds-h-row` (32px). Do not invent a row height.
- **The shell has ONE left/right edge: `--ds-shell-inset`.** Top Bar, Queue
  Toolbar (and its select-mode band), the panel region, and the Sessions bar
  all hang off it. Do not reintroduce `px-base` / bare `p-3` on those bands —
  three different insets was the jagged edge the operator called out.
- **A queue row's rhythm is ONE grid and ONE gap.** Its body is
  `grid-cols-[var(--ds-w-row-indent)_minmax(0,1fr)]` with a single `gap-y`: the
  status tick sits in the leading track and every line under the title hangs off
  the same edge because the edge is a column, not an `ml-5` retyped on each of
  the six things that can appear there. Never add a `mt-*` to space one of them.
  Every run, group and member uses the same wrapping header: subject text wraps
  with `overflow-wrap:anywhere`, while the right-side status cluster moves to a
  second line before it can clip or ellipsize the subject. The status glyph
  remains aligned to the first title line.
- **A row footer's facts WRAP; they never truncate.** `time · #run · trace ·
  timing` is a wrapping provenance line with the controls as a sibling pinned
  top-right — so a run with a queue note takes a second line instead of cutting
  its trace id to `1…`. A row with little to say stays one line high.
- **Member status changes order and ink, never row shape.** Failed, waiting,
  parked and warning members sort ahead of routine members but keep the same
  one-line `status · name · detail · EID` tracks. The mini-table's summary strip
  aligns to the status-glyph edge and pins its cross-panel route at the far
  right. Its `Name` column heading starts at that same far-left edge and spans
  the status + name tracks; person names themselves remain aligned after their
  status glyphs. Tallies are icon + number only; Done, Running and Queued keep
  their slots at zero while attention counts appear only when present. The two
  local disclosures below the table persist together and split one row 50/50:
  inline `Expand` and the dedicated roster route (`View all signers` for oath
  packets).
- **The member roster drill-in is search-first.** Its list is already complete
  and attention-first, so it does not repeat `Attention` / `All` summary chips
  that look like filters but change nothing. Back, the wrapping group title and
  search share the first header row; the title yields before search moves down.
- **Toolbars group by what a control DOES**, and the groups are separated by a
  hairline, not by uniform gaps: where you are and what you start, then what you
  are looking at, then how you are looking at it (right-aligned). A MODE (bulk
  select) earns its own band while it is on rather than six more controls in the
  bar. A filter at zero keeps its slot and its click target and gives up its
  border, its fill and its label — an empty bucket must not look like a full one.
- **Every control in a toolbar is `--ds-h-toolbar` tall.** It is a named token
  rather than `--ds-h-sm` retyped per control, because a repeated literal is
  exactly how one of thirteen came to be 30px in a row of 24. A control that
  WRAPS others (a segmented composite) takes the height itself and its segments
  fill it with `h-full` — a segment carrying its own height makes the box grow
  by its padding and its border.
- Truncate with `truncate` + `min-w-0` on the flex child; never wrap a person's
  name onto two lines in a dense list.
- Empty is a **state**: say what would be here, why it is not, and what to do —
  `EmptyState`, in that order.
- A count that hits zero **dims, it does not disappear** (`CountBadge`), so the
  eye does not have to re-scan the rail.

---

## Motion rules

Motion is functional only. It answers *where did this come from*, *did my press
register*, or *this just became your problem* — nothing moves for delight.

### The token set — five classes, and there is no sixth

`ds/tokens.ts` exports the names; `ds/tokens.css` owns the values. **Never type
a duration or an easing.** Every one of these is a TRANSITION, never a
key-frame, and that is what makes the language *interruptible*: a transition
re-targets from wherever it currently is the moment its end value changes, so
grabbing something mid-flight answers at once instead of finishing the move it
was making.

| Class | Duration | Easing | What it is for |
|---|---|---|---|
| `dsMotion.base` | `--ds-dur-2` 140ms | `--ds-ease-out` | colour / fill / edge, in place — hover tints, a status settling |
| `dsMotion.fast` | `--ds-dur-1` 90ms | `--ds-ease-out` | press + hover on a **command**. A press must feel like a press |
| `dsMotion.enter` | `--ds-dur-enter` 150ms | `--ds-ease-out` | something **arriving** — an overlay, a toast, a record just read |
| `dsMotion.exit` | `--ds-dur-exit` 90ms | `--ds-ease-in` | something **leaving**. It goes; it does not drift |
| `dsMotion.move` | `--ds-dur-move` 220ms | `--ds-ease-standard` | a **spatial** change — a panel reshaping, a rail collapsing |

Easings: `--ds-ease-out` `cubic-bezier(0.16, 1, 0.3, 1)` · `--ds-ease-in`
`cubic-bezier(0.4, 0, 1, 1)` · `--ds-ease-standard`
`cubic-bezier(0.45, 0, 0.55, 1)`. **`ease-in` is only ever for leaving** —
starting slow at the moment the eye is watching hardest is what makes an
interface feel sluggish.

`enter` and `exit` are the house pair and they are deliberately **asymmetric**
(150 / 90): arriving has to be *read*, leaving only has to be *acknowledged*.

Travel is a language too, and it **names a direction — it is never a journey**:
`dsTravel.sm` (`--ds-travel-sm` 4px) for a popover leaving its trigger,
`dsTravel.md` (`--ds-travel-md` 8px) for a dialog, a toast or a record arriving.

### Where it earns its place

- **Overlays** — dialog, drawer, popover, context menu, lightbox. They come
  from somewhere, and **origin-aware**: a popover scales out of its resolved
  trigger (`--radix-popover-content-transform-origin`, never `center` and never
  the `side` *prop* — a collision-flipped popover must not animate away from
  itself); a drawer comes from its edge; a modal stays centred, because it is
  anchored to nothing.
- **Panels** — the Workflow Panel's three modes, the context rail collapsing,
  the queue narrowing on drill-in. A spatial change should read as movement.
- **New work arriving** — the progressive member list. Records appearing one at
  a time *because they were read one at a time* is motion carrying meaning, not
  decorating a list. Gate it on the wire's own arrival instant (`readAt`), not
  on render bookkeeping, so nothing animates on first paint.
- **Press feedback on commands** — `active:translate-y-px`, `dsMotion.fast`.
- **The attention transition** — see the amendment below.

**Mounting is the one case a transition cannot express on its own** (there is no
previous value to move away from). `useDsEnterTransition()` manufactures one:
spread it on the element, describe where it comes from with
`data-[demo-enter=from]:` classes, and everything after the first frame behaves
like every other transition in the system.

### What must stay STILL

This is the discipline that separates professional from busy, and it matters
more than any of the above. **Ambient churn does not move.** Elapsed timers
ticking, counts incrementing, background status settling, a self-initiated
re-sort. This dashboard updates constantly; if everything that updates also
moves, it is unreadable exactly when it is busiest.

Also still: anything on first page load, list reordering, numbers counting up,
and tooltips (a delayed fade after a delayed open feels broken — tooltips
appear instantly, on purpose).

### AMENDMENT (wave 14): *never animate status changes* narrows

> **Was:** never animate status changes.
> **Now:** never animate ambient status *churn* — but a run that starts needing
> you may announce itself, once, on the edge.

**Why the original was written, and why it still holds for almost everything.**
A queue of forty rows re-renders continuously: steps advance, timers tick,
counts settle, members finish. If every one of those changes moved, the panel
would shimmer permanently and the operator would learn to ignore movement
altogether — which is the worst outcome, because movement is then unavailable
for the one thing that needs it.

**Why the exception is narrow and not a loophole.** Two states are allowed to
shout in this product, `Waiting on you` and `Failed`. A run *crossing into* one
has stopped being background and become work, and the moment that happens is
precisely the moment the operator is looking somewhere else. A row that turns
amber silently between glances is a row that gets found late.

**The four constraints that keep it from becoming a licence:**

1. **Edge, never state.** It fires on the *transition into* an attention
   status. A row that was already waiting when you scrolled to it does nothing.
2. **Never on mount.** First sight of a row is not a change; otherwise every
   row on a busy panel announces itself on paint, which is the churn this rule
   exists to prevent.
3. **Once, then still.** One settle (`ATTENTION_ANNOUNCE_MS`), and it is over.
   Nothing pulses, nothing repeats, nothing waits to be acknowledged.
4. **Only the two loud statuses.** `Running`, `Queued`, `Done`, `Cancelled`,
   `Done with warnings` and every count beside them stay exactly as still as
   they were. Reaching for this on a third status is the drift, and the answer
   is no.

Implemented once, in `useAttentionAnnounce` (`DemoQueue.tsx`). Do not re-derive
it at a second call site.

### Mechanics

- **Transform and opacity only.** Never animate `width`, `height`, `top`,
  `left` or a margin.
- Durations and travel come from tokens. `prefers-reduced-motion` zeroes
  **both** — the clock *and* the distance — which removes every transition in
  the system at once. **Do not add a separate reduced-motion branch for a
  transition**; zeroing only the clock would still slide a drawer 8px in one
  frame, which is a jump, which is what the preference is asking not to see.
- Tailwind `animate-*` utilities **must** carry `motion-reduce:animate-none` on
  the same line (the architecture guard enforces this).
- Key-frames and bare `animation` properties are banned anywhere under
  `apps/dashboard/src/**` — guard-enforced, and it is also why the language is
  interruptible.

---

## Accessibility floor — not optional

This demo is asserted through the accessibility tree, so a missing label is a
**broken build**, not a polish item.

- Every interactive element is reachable by keyboard and shows `dsFocus`.
- `IconButton` cannot be built without a `label`; `Table`, `PanelToolbar`,
  `TabList` and `ProgressBar` all require an accessible name.
- Form controls go inside `Field`, which wires `aria-describedby` /
  `aria-invalid` and announces the error via `role="alert"`. Never hand-roll it.
- Dialog and Drawer are Radix: focus enters on open, **returns to the trigger on
  close**, Escape dismisses, the rest of the page is hidden from assistive tech.
- Toasts: `role="status"`, except `danger` which is `role="alert"` and **never
  auto-dismisses** — a failed write is acknowledged by a human. Because it never
  dismisses, a `danger` toast **recedes to a one-line chip** after a few seconds
  rather than sitting on top of the panel underneath it forever: same tint, same
  icon, still naming the failure, still dismissible, and back to the full card on
  hover or a press (the timer never fires while the pointer is over it or focus
  is inside it, and an operator who expands it keeps it expanded). The alert
  persists; only its footprint recedes. **While a Dialog
  or Drawer is open the toast viewport steps aside** (bottom-right → bottom-left,
  away from the footer's action gutter) **and goes inert** (cards
  `pointer-events: none`, their controls disabled), so a persistent toast can
  never swallow a click meant for the decision the operator is making. It stays
  fully visible and becomes live again when the modal closes.
  **A dialog built on any OTHER primitive must call `useDsModalPresence()`** from
  a component that mounts only while it is open — the registry is what makes the
  step-aside happen, and a dialog that skips it is one a persistent `danger`
  toast can still click-block. A **Popover** or **ContextMenu** registers as a
  `layer` instead: it makes the cards inert and moves NOTHING (see the rule
  below).

### The decision notice and the toast stack are in DIFFERENT coordinate spaces

> **Neither element's position may be a function of the other's presence.** Not
> horizontally, not vertically, not conditionally.

Operator, on a frame where one had been pushed to the far edge while the other
sat in the corner: *"these 2 should not be affecting each other."*

Three answers were tried and all three were the same mistake — one surface
reading the other's state to decide where to go. The toast stepped aside for the
notice; the notice stepped aside for the toast; the notice was LIFTED by the
toast stack's measured height. The third was quieter than the first two and was
still the bug, because the notice's y was a function of how many toasts existed.

**What replaces it is geometry, not arbitration.** The **decision notice** is
about the run you are looking at, so it is `absolute` inside the run-detail
panel, clipped by it, never portalled — its x and y are constants of that
panel's box. The **toast stack** is app-level, so it stays at the VIEWPORT's
bottom-right. With the context rail open, the rail already separates the two
right edges. The one case where the anchors converge (a collapsed rail) is
cleared by a CONSTANT, `--ds-toast-inset-bottom`, built from the bars and bands
the shell has parked at the bottom. A gap that is always there is predictable;
one that appears when some other element does is the defect.

**The toast viewport moves for exactly one thing: an open Dialog or Drawer**,
whose footer's right-hand gutter holds the primary action. A Popover moves
nothing — it is the most frequently opened surface in the product, and a stack
that teleports on every ⓘ is the same defect wearing a different trigger.
- Contrast is WCAG AA minimum, including text on a solid status fill (which is
  why the loud statuses use dark ink on a bright fill).
- Colour is never the only differentiator, anywhere.

---

## Never do this

- ❌ Hardcode a colour, px size, radius, shadow or duration in a component.
- ❌ Use a Tailwind palette class (`text-amber-400`) or a raw hex — the
  architecture guard fails the build.
- ❌ Render a status as anything other than `StatusPill` / `StatusDot`; recolour
  one; abbreviate a label; drop the icon in a place where it fits.
- ❌ Put an age on `Done`, or a second shield glyph beside it — the solid green
  pill is the whole status. Never make Done louder than `Waiting on you` /
  `Failed` (different hue, same shape is fine).
- ❌ Put two primary buttons, or two danger buttons, on one surface.
- ❌ Use a shadow on something that is not floating.
- ❌ Write a key-frame animation or a bare `animation` property anywhere under
  `apps/dashboard/src/**` — guard-enforced, and motion belongs in the tokens.
- ❌ Use an arbitrary `z-[…]`; use `dsLayer`.
- ❌ Put load-bearing information in a tooltip only. If it has to be reachable,
  it goes in the UI or in a **`Popover`** (click-to-open, keyboard- and
  touch-reachable) — never in a hover-only surface.
- ❌ Introduce a fifth hue, or give a *category* a colour of its own.
- ❌ Show a determinate progress bar for something whose denominator you do not
  know — use the indeterminate form.
- ❌ Fork a primitive to add a variant. Add the variant to the primitive.
- ❌ Introduce a new font, a brand colour, an illustration, or an emoji as an
  icon. Icons are lucide, and only lucide.
- ❌ Print a sentence that explains a control, restates a rule of the product, or
  defends the design. It goes in the ⓘ or it goes.
- ❌ Caption an icon with the word the icon already means.
- ❌ Hang a `⋯` off a row. The object's commands go on the object, by
  right-click, with a keyboard route registered in `DEMO_SHORTCUTS`.
- ❌ Wrap a set of peer chips on a bare `flex-wrap`. Use `ChipRow`.

---

## Files

| File | What it is |
|---|---|
| `ds/tokens.css` | every value in the system — the only place a literal may live |
| `ds/tokens.ts` | the class names builders type (`dsText`, `dsLayer`, `dsFocus`, …) |
| `ds/theme.ts` | `useDemoTheme()` — the dark/light pair and where it is stamped |
| `ds/primitives-core.tsx` | Button, IconButton, Badge, CountBadge, Chip, Kbd, Spinner, Skeleton, Separator |
| `ds/primitives-status.tsx` | the eight statuses + StatusPill / StatusDot / StatusIcon |
| `ds/primitives-layout.tsx` | Panel, Card, **CardBody `grow`**, **CardBase**, **CompareGrid / CompareCard**, Banner, **Refusal**, **MetaLine**, **BulletList**, **ChipRow**, EmptyState, Tabs, Well, FloatingSurface |
| `ds/primitives-form.tsx` | Field, Input, Textarea, Select, Checkbox, RadioGroup, Switch, SearchInput, **ValueField**, **LockedValue** |
| `ds/primitives-overlay.tsx` | Dialog, Drawer, **Popover**, **ContextMenu** (+ `openContextMenuFor`), Tooltip, Toast |
| `ds/primitives-data.tsx` | Table, ProgressBar, TimelineSteps, KeyValueList |
| `demo-ui.tsx` | **the barrel — import from here** |
| `DemoUiKit.tsx` | the specimen page: every primitive, every state |
| `kit.html` + `kit-entry.tsx` | standalone mount for the specimen page |

### Seeing the specimen page

```bash
npm run dev:dashboard -- --port 3943
# → http://localhost:3943/components/dev/rebuild-demo/kit.html
```

See the [kit entry and demo view](../../../../../../docs/engineering/frontend-map.md#editor-and-synthetic-pages) for current mounting details.
