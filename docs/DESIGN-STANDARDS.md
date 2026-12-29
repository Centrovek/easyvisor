# Easyvisor design standards

This is the one place that says how Easyvisor looks and behaves on screen. It has two parts:

- **Tokens** (the block below): colours, shapes, type and sizes. The client's build reads this block
  and writes `client/src/app/tokens.gen.css` and `client/src/lib/tokens.gen.ts` from it, so a change
  here reaches every page, the dock, the sign-in box and the extension popup on the next build
  (or at once, while the web watcher runs). Never edit the generated files.
- **Rules** (further down): how things are laid out and how they behave. These can't be generated.
  When a rule changes, change every place it covers.

**Themes** ([THEMES.md](THEMES.md)) let each person override the colour, shape and type tokens
(everything above **Sizes**) without touching this file; the sizes and rules stay the same for everyone.

`npm run check:design` (in `client/`) lists colours written straight into the code instead of
coming from a token. Each one is either a token waiting to be made or a mistake.

## Tokens

Each line is `name: value`. The name becomes the CSS variable `--name` and, in TypeScript,
`T.camelName` (numbers stay numbers). Text after `#` with a space before it is a note.
Add a token by adding a line; remove one only once nothing uses it.

```tokens
# Base palette
bg: #0f1318                 # page background
panel: #171c23              # cards, the top bar
panel2: #1e252e             # inputs, menus, raised areas
line: #2a323d               # borders and dividers
text: #e6ebf1
mute: #8b96a5               # secondary text
on-acc: #ffffff              # text on the accent colour (buttons, what is chosen)
on-fill: #ffffff             # text on red buttons and on coloured icons
acc: #4f9cf9                # accent: links, the active item, progress
acc2: #8b5cf6               # second accent: memory in charts, gradients

# Lines in graphs: told apart by hue, and never status colours. Given out in this order.
chart-1: #338ced
chart-2: #e76624
chart-3: #00a888
chart-4: #9887ef

# Status
ok: #3ecf8e
warn: #f5b13d
bad: #ef5b5b
ok-text: #8fd8b5            # status colours for text on dark backgrounds
warn-text: #f0d9a8
bad-text: #ffb4ab
bad-bg: #3a1d1d

# Status dots (the dot before every hypervisor, VM and container; see Rules, "Status dots")
dot-ok: #3ecf8e             # green: no issues
dot-warn: #f5b13d           # yellow: an error that needs attention
dot-bad: #ef5b5b            # red: a critical problem
dot-off: #ffffff            # off: white on dark themes, black on light ones (Light theme)
dot-lost: #000000           # disconnected or unavailable: this dot... (dark themes: black dot, red outline)
dot-lost-ring: #ef5b5b      # ...inside this outline (light themes swap them: red dot, black outline)
dot-maint: #4f8ff7          # blue: maintenance mode, or another odd but normal state
dot-lock: #a371f7           # purple: locked or migrating
dot-size: 8px
dot-ring: 2px               # outline width of the disconnected dot

# Surfaces and overlays
term-bg: #0a0d11            # terminals, the dock, code
scrim: #0b0e13b3            # behind dialogs
shadow: #000a
row-line: #ffffff08         # dividers between list rows
row-hover: #ffffff08        # list row under the pointer
hover: #ffffff12            # buttons and menu items under the pointer

# State tags (a guest's tag: green running, blue moving, grey stopped)
run-bg: #16382a
run-fg: #a7f3d0
move-bg: #1b2a3f
move-fg: #9cc8ff
stop-bg: #2a323d
stop-fg: #8b96a5

# Type tags (the small tag inside a guest's tag)
vm-bg: #1e3a5f
vm-fg: #93c5fd
ct-bg: #4a1d55
ct-fg: #f0abfc

# What the tag of a node or guest says besides its dot and name, and its shape (see Rules, "Tags")
tag-guest: type             # none, or any of: icon type id node cpu tags
tag-node: none              # none, or any of: icon count cpu mem
tag-r: 6px                  # corners of these tags

# Shape
r: 10px                     # cards, menus, dialogs
r-sm: 6px                   # buttons, inputs, tags
r-pill: 99px

# Type
font: system-ui, -apple-system, Segoe UI, sans-serif
font-mono: ui-monospace, SFMono-Regular, Menlo, monospace
fs: 14px
fs-sm: 12px

# Tiles: density and shape of every tile; themes may change these
tile-pad: 14px              # inside a tile
tile-gap: 14px              # between tiles
tile-title: 13px            # tile title size
row-pad: 7px                # above and below each list row; smaller is denser
cell-r: 6px                 # matrix cells, meter bars, stat boxes

# Sizes
header-h: 52px              # the top bar
page-min-rows: 10           # a full page's list never shows fewer rows than this
tile-min-rows: 3            # a list beside other tiles never shows fewer rows than this
per-page-min: 3             # the smallest number a person can type into "per page"
dlg-s-w: 440px              # dialog widths (see Rules, "Dialogs"): questions
dlg-m-w: 600px              # forms and short lists
dlg-l-w: 860px              # logs, tables, long lists
```

## Rules

### Colour
- Colours come from tokens only. A colour that isn't a token yet becomes one before it's used twice.
- Status always reads the same way: green is fine, amber needs a look, red is broken. Bars turn amber
  at 80% and red at 90%.
- A guest shown as a tag uses the state colours for the tag and a type tag inside it:
  **VM** (`vm-*`) or **CT** (`ct-*`), before the name.

### Status dots
- Every hypervisor, VM and container shown on screen has a status dot right before its name:
  in lists, cards, tags, menus, headings, crumbs, sentences and drop-downs. The only exception is
  the browser's tab title. Text that can't hold a dot (tooltips, screen-reader labels, the name
  typed to confirm a delete) says the status in words where it matters.
- One set of states, everywhere. Colours and size are tokens (above), so themes can change them.
  Black is reversed to white on dark themes, so it stays visible; a light theme sets it back to black:

  | Dot | Token | Means | Hypervisor | VM or container |
  |---|---|---|---|---|
  | green | `dot-ok` | no issues | online | running |
  | yellow | `dot-warn` | an error that needs attention | online, with a problem to look at, or its state is unknown | HA can't keep it where it should be (fence, recovery) |
  | red | `dot-bad` | a critical problem | — | HA error |
  | black (white on dark themes) | `dot-off` | the device is off | — | stopped, or a template |
  | dark themes: black dot, red outline · light themes: red dot, black outline | `dot-lost`, `dot-lost-ring` | disconnected, unavailable | offline | its hypervisor is offline or reports nothing, so its state is unknown |
  | blue | `dot-maint` | maintenance mode, or another odd but normal state | in maintenance mode | paused, hibernated, HA frozen |
  | purple | `dot-lock` | locked or migrating; a task still running | — | migrating, backing up, snapshot, clone, or another lock |

- The dot comes from `lib/status.ts` and is drawn by `<Obj>` (a name with its dot, looked up live by
  node name or VM ID), so the states and colours are defined in one place. Hovering a dot says its
  state in words.

- **One dot per row in Needs attention:** it says how bad the problem is, so the names in the row go without their own. The problem is on the left, its details line up under the words, and the node is at the right edge.

### Tags
- A hypervisor, VM or container is always shown as a tag: its dot, its name, and what the theme adds
  (`tag-guest`, `tag-node`). In lists, titles, sentences, menus and dialogs alike. Drop-down lists of
  the browser and tooltips can only hold text; they use the dot character or say the state in words.
- A guest's tag has the color of its state (`run-*`, `move-*`, `stop-*`), a node's is neutral.
- `<Obj>` draws it; a cell says `{ obj: … }`. A name that a sentence is given as a value becomes a tag
  by itself where the sentence is shown with `<Named>` (cells, dialogs and forms do).
- A tag leaves out what stands beside it: a column says so with `says`, other places with `tagsHere()`.
  Where there is little room, `<ShortTags>` keeps tags to their name and kind.

### Pages are made of tiles
- Every page is a `Page` with tiles from `client/src/app/tiles/`. A page has no
  tables or cards of its own; `npm run check:design` lists any that do and a test fails.
- Something no tile fits goes in a **custom** tile, with a comment that says why.

### Tile widths
- Tiles always go across the whole page. Each has a smallest width in pixels, never a share of columns;
  a line takes as many as fit and shares the rest in proportion to those widths. A tile alone is full width.
- A table's smallest width comes from its text, so it doesn't have to be scrolled sideways.
- Set `width` on a tile only when its kind's own width (`client/src/app/tiles/widths.ts`) doesn't suit.

### Sizing lists
- One rule for every page and dashboard: each tile gets its smallest size first, then the height left
  down to the dock is shared out a row at a time to every tile that still has rows to show.
- A list alone on its page never shows fewer than `page-min-rows`; beside other tiles, never fewer than
  `tile-min-rows`. When the smallest sizes don't fit, the page scrolls.
- A person can set the number of rows of any list (click the range in the pager), never below
  `per-page-min`. It stays until the box is emptied, which gives the list back its share.
- Room is always left under a page for the dock's real height, so nothing hides behind it. The dock's
  own lists follow their pane.

### Pagers
- One row: the range ("1–10 of 25") on the left; « ‹ [1 of 3] › » on the right.
- The page box shows "1 of 3"; clicking it leaves just the number, selected, to type over.
  Enter or clicking away goes there; Escape cancels.
- Boxes size to their text but keep their width while being typed in.
- Clicking the range turns it into a box for the number per page; emptying it fits the screen again.

### Lists and rows
- A row is one line: status dot, name, then the figures, each in a fixed-width column so rows line up.
- Hovering a row tints it (`row-hover`); clicking opens the thing it shows.
- Numbers that change every refresh never reorder a list on their own: sorting by CPU happens once,
  when picked; clicking the heading again sorts again, the other way round.
- Small buttons for a row (edit, delete and others) show under the pointer or with the keyboard; touch
  screens always show them. One that a person may not use stays, faded, and says why.
- Search shows once a list runs past a page. It filters as you type and goes back to page 1.
- What a person chose for a list (list or cards, filter, sorting, rows) is kept in the browser, once per
  page and title: every node's Disks page shares it, and so does every VM's.

### Several rows
- A list whose rows can be deleted, or that has another action worth doing for several, has a box on
  each row and one in the heading for the rows on this page. Shift and a click ticks a range.
- With rows ticked, the tile's header shows how many, what can be done with them, "All 24" when the
  list has more pages, and Clear. Ticked rows on another page count as "not shown". The tile's own buttons come back once nothing is ticked.
- An action is only for the rows it fits. A button says "Delete (3)" when some ticked rows are left out,
  and why under the pointer.
- One question for all of them, naming every row, with the strictest confirmation any of them asks for.
  Where one row would ask to type its name, several ask to type how many there are.
- They run one after another, with **Stop after this one**. What failed is listed with its reason, and
  stays ticked.
- Forms never open for several rows, and what needs a check of its own (Ceph pools and disks, node
  disks, certificates accounts) is deleted one at a time.

### Dialogs
Every dialog is the same frame, `client/src/app/Modal.svelte`, with its styles in
`client/src/app/dialog.css`. A dialog never brings its own backdrop, box, title, buttons or field
styles; what it needs inside comes from the `d-` classes there.

- **Frame.** The title and × on top, an optional small line under the title, then the content, then
  the buttons. Only the content scrolls, so the title and buttons are always in view. An error
  appears right above the buttons, in Proxmox's words or plainer ones, and stays until the next try.
- **Three widths.** A dialog picks one; it never sets its own.

  | Size | Token | For |
  |---|---|---|
  | `s` | `dlg-s-w` | questions, warnings, signing in |
  | `m` | `dlg-m-w` | forms and steps |
  | `l` | `dlg-l-w` | logs, tables, long lists of choices |

  On a phone each one fills the width and fields go in one column.
- **Kinds.** Use the ready-made one; build on `Modal` only when none fits.

  | Kind | Made with | Title | Buttons |
  |---|---|---|---|
  | Question | `ask()` | asks it: "Restart web?" | Cancel, then the verb |
  | "Can't be done now", "That failed" | `ask()` with `block` | says it: "web is still running" | Close |
  | Form | `openForm()` | what it does: "Add a pool", "Edit pool x" | Cancel, then Add…, Save or the verb |
  | Log or text | `openTaskLog()`, `openLog()` | what it is of | Download and Stop on the left, then Close |
  | Steps | `Modal` with `step` | what this step does | Cancel, Back, then Next or the verb |

- **Buttons** stand at the bottom right: Cancel or Close first, the main one last. There is one main
  button; it says what it does, never "OK" or "Yes", and it is red when something is deleted or can
  be lost. Notes and actions that don't end the dialog stand at the left.
- **While it works**, the height of the dialog doesn't change. What it is doing now has a line of its own
  above the buttons (`status` in `Modal`): one line, cut off when it is too long, and with its room kept while it is empty.
  Forms for long tasks have that room from the start. **Close, keep it running** or **Stop** stands at the left, away from
  the main button; Cancel is gone until the work has ended. The log of a running task keeps one height too.
- **Closing.** ×, Escape and a click outside do the same as Cancel or Close. If something was typed or
  ticked in a form, they ask first; Cancel doesn't. They do nothing while the dialog is working, or
  while it shows something that is shown only once (a token's secret, recovery keys), which has a
  Copy button (`Secret.svelte`).
- **Keyboard.** The first field has the focus, or else the main button. Enter does what the main button
  does, unless another button has the focus. Tab stays inside. Closing gives the focus back. "Close without saving?" starts on
  Keep editing, so a second key press never throws anything away.
- **On top of each other.** A question may open over any dialog. The newest is on top, and only that
  one answers the keyboard.
- **Fields** have their label above, a red \* when needed, and one small line below for help, replaced
  by what is wrong with the value. Things to know before going on are a yellow note above the fields.

### Dashboards
- Hypervisors, VMs and Containers are the same page with different tiles; each keeps its own layout,
  edited with the pencil (drag, size, remove, add, reset).
- Tiles show only data for their dashboard's kind, except the Nodes tile, which is always every node.

### Phones

- One layout for the app, a phone's browser and very narrow windows: `phone.on` in `lib/phone.svelte.ts`, and `.ev-root.phone` in styles. Up to 760px wide, or a phone on its side.
- The main links are at the bottom. **Menu** slides in the side menu with every page of the current datacenter, node or guest.
- No page scrolls sideways, down to 360px. A wide table scrolls inside its tile.
- A console takes the whole screen, with a row of the keys a phone doesn't have. Minimized, only its tab shows.
- Nothing may need a right-click or a pointer resting on it: a long press opens the same menu, and row buttons always show.
- Back closes what lies over the page first (`lib/back.ts`).

### Easyvisor's icon
- Two versions, in `client/src/app/icons/`: only the E (`plain.svg`), and the P turning into it (`first-look.svg`, and a picture of it).
- The E is the icon everywhere. The other one is for first looks: signing in, the risk notice, the Android app's first screen and the README. In the header and the browser tab, people can pick it under Appearance (`lib/appicon.svelte.ts`).

### Usage bars
- A bar and its number share one line. The number is inside the bar, or beside it for who picks that under Appearance (`lib/barstyle.svelte.ts`). In a cell, write the number and then the bar: `['35%', { bar: … }]`.

### Advanced details
- Fields and columns few people need are marked `adv` and hidden until "Show advanced details" is on in
  the user menu. The choice is kept in the browser.

- Live graphs move by themselves, over a time picked once for the whole page. A line keeps its colour
  (`chart-1` to `chart-4`) when others come or go. More than four nodes are shown as their average and
  the busiest one.

### Wording
- Plain words over Proxmox terms where they differ ("Hypervisors", "Containers"), with the Proxmox
  term in advanced views.
- Counts agree with their noun: "1 guest", "2 guests".
