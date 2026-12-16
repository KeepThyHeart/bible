# Presenter

**Last verified:** feature/presenter (2026-11-28)

Drives a projected screen (or several) from the browser. The **Presenter** is a full page at `#/@present`, opened from the app switcher (rail on wide screens, the apps sheet or home-screen apps row on phones; a live dot shows while a session runs); the screen itself is the **viewer** at `/present/v/<code>`. A stripped-down **simple viewer** lives at `/present/solo`.

## First run: what is this device?

Opening the Presenter the first time asks what the device is (`app/setup/RoleChooser.tsx`, remembered in `present-device-role`; change it under **Settings**):

- **Controller**: "I want to use this device to control the presentation (e.g., my laptop)." The controller always has a session (`app/session/ensureSession.ts`): there is no Go live step, and whatever is shown goes to the screens at once. Without a connection the preview keeps working on a local session; **Displays** offers Try again.
- **Viewer**: "This is the screen for viewing the content, like a projector or display screen." Opens `/present/screen`.

## Layout

Desktop: notes on the left, the session on the right, with draggable splitters (sizes persist in `layoutPrefs.ts`). The right column is tabs over the Preview, split 50/50 by default; widening it never changes the split, only dragging the row splitter does.

| Pane | What it does |
|---|---|
| **Plan / Raw notes** (left) | A switch between **Plan** (the default: the items as cards; drag to reorder, click a card to edit it, ▶ to show it) and **Raw notes** (the rich-text editor; recognised items get a ▶ **Show** button, a click on a link opens its item dialog). **+ Add** opens the item dialog to add to the plan. |
| **Control** tab | The command box, "Showing: ..." with a Screen hidden badge, transport (Back, Hide screen / Show screen, Next), **+ Display** (the same item dialog, showing at once), highlight chips, and **History** (everything shown, newest first; click to show again). |
| **Displays** tab | Screens connected, a short how-to, **Open a screen window** (this computer), the join QR / code / typed address for other devices, **Link a screen** (type a waiting screen's 6-character code), follow-along link, hand-off link, Leave, End presentation. |
| **Settings** tab | Screen text size, theme and clicker keys, Open simple viewer, Reset layout, this device's role. |
| **Preview** (bottom right) | The real viewer in an iframe. Interactive and presenter-only: double-click a word to highlight it. |

The header has a screens chip (opens Displays) and a **Help** button (task-oriented help: Get started, Prepare, Present, Screens).

**Item dialog** (`app/items/`): one dialog for adding to the plan (**+ Add**), showing now (**+ Display**), editing a plan card or a notes link, and making a selection an item. Tabs Bible passage | Hymn | Quote. Hymn: search by title, first line or number; each verse has a checkbox, its first line and a View toggle for the full text; Refrain after each verse; the resulting order is previewed. Passage: a reference box ("John 3:16-18"), translation, and the chapter's verses (click = start, Shift+click = end). The primary button follows the destination (Add to plan / Display now / Save); the other action is the secondary button.

**Phone (<760px)** is a different layout: a frozen top (an **On screen** card, a compact row with the screens count and Displays / Settings sheets, transport, Verse / Hymn / Quote buttons), a drag-reorderable **Plan** list, and the command bar pinned at the bottom. There is no rich-text editor on phones.

## Notes smart parsing

Nothing is written back into the notes; items are decorations over the text (`src/modules/present/app/notes/detect.ts`).

- **References**: `John 3:16`, `Rom 8:28-30`, `Ps 23`, `Phil 4:6`, `Jn 3.16`, optional trailing translation, plain or in round or square brackets (`John 3:16 ESV`, `John 3:16 (ESV)`). Comma verse lists (`Isaiah 26:3,4`, `Psalm 23:1-3, 6`) are one item; `John 14:1–3; 14:27` gives two.
- **Continuations**: `v. 18`, `vv. 18-20` attach to the nearest passage above (current or previous section only).
- **Hymns**: a line starting `Hymn` / `Song` / `Opening hymn` / `Closing hymn` / `Closing song` (`Hymn 23`, `Hymn: Amazing Grace (verses 1, 2, 5)`, `Song - It Is Well v1-3`); `Opening:`, `Closing:` and `Sing` also work when the library title matches well, and a line that is exactly a hymn title links. A number matches a hymnal number (`Hymn 460` is labelled with the hymn title); otherwise fuzzy title match. **Refrain rule**: if the hymn has a refrain it is sung after each listed verse, unless the list names `R` itself, in which case the order is exactly as written.
- **Quotes**: a `Quote:` line (rest of the block is the body; a last line starting with a dash is the attribution), or blockquote paragraphs.
- **Bold = highlight**: bold words that match text in the current passage become word highlights on that verse (shown as a subtle yellow underline, yellow on hover). Bold inside a quote is part of the quote.
- **Amber items** need a choice (no match, several close matches, a verse the hymn lacks); hover for the reason, click to choose. Pin or unlink a detection to override it.
- **Paste review**: after a paste, a bar above the notes reads "N items found. M lines to check." and lists lines that look like a hymn title or a quotation but were not linked, each with an accept button and Skip.
- **Selection popup**: selecting text offers a small popup to make the selection a verse, hymn or quote item.

## Command box (Control pane; `/` or Ctrl+K focuses it)

Exact commands win; anything else is a search. Placeholder: "Show a verse, hymn or words". Grammar in `src/modules/present/lib/command/command.ts`.

| Type | Does |
|---|---|
| `John 3:16`, `jn 3 16-18`, `ps 23 esv` | Show a passage (optional translation) |
| `18`, `v18`, `:18`, `18-20` | Verse(s) in the current chapter |
| `3:16` | Chapter and verse in the current book |
| `gen 1-2`, `psalm 23:1-3, 6` | Chapter ranges and lists show the first part |
| `next`, `back`, `prev`, `previous` | Step like the transport buttons |
| `h 23`, `hymn amazing grace 1-3,R` | Show a hymn by number or title, optional verse list |
| `.` or `blank` | Toggle blank |
| `clear` / `x` | Clear highlights |
| `?` | Help |
| `"next"`, `?back` | A quoted word or a leading `?` forces a search |
| anything else | Search (results in the Control pane; not available in solo) |

A translation that is not installed falls back to the default with a note. Alt+Enter on a typed verse or hymn adds it to the notes instead of showing it.

## Keyboard

| Key | Action |
|---|---|
| `/`, Ctrl+K | Focus the command box |
| Right / Down / PageDown, Left / Up / PageUp | Next / previous (clicker keys, if enabled) |
| `.`, `B` | Hide / show the screen |
| Ctrl+Enter | Toggle hide / show (in notes: show the item at the cursor) |
| Alt+Enter | In the command box: add the typed verse or hymn to the notes |
| Alt+Left / Alt+Right | Previous / next, always on |
| `N` / Shift+`N` | Next / previous plan item |
| `H`, `X` | Reveal next note highlight, clear highlights |
| `?` | Help |

Long-press next/previous on a passage steps by section (`usePresenterShortcuts`).

## Simple viewer (`/present/solo`)

A single-device viewer with no session: the screen plus a subtle translucent command prompt. `/` (or the small always-visible `/` box at the bottom) opens it; it hides itself after a moment. Passage, hymn, verse, blank and clear commands work; search does not. Offered from the Presenter's Settings tab.

## Linking screens

- **Controller first, another device**: the Displays tab shows a QR, the 8-character join code and a typed address; the screen opens `/present/v/<code>`. Phones can follow along at `/present/f/<code>`.
- **Controller first, same computer**: **Open a screen window** opens `/present/screen?join=<code>` (drag it to the projector and press F for fullscreen).
- **Screen first, controller on a phone**: `/present/screen` with nothing linked shows "Connect a controller" with a one-time 6-character code and a QR of `/present/p/<code>`. Scanning it opens the Presenter as a controller, which links the screen; or type the code under Displays > **Link a screen**. Server: `POST /api/present/screens` (a code, 30 min), `GET /api/present/screens/:code` (the screen polls it), `POST /api/present/s/:sessionId/screens` (the controller links it, control token required). The screen never holds a control token. Anyone who can see a waiting screen's code could link it, as with any QR on a projector; the screen shows a linked notice and can be unlinked.
- **Same browser**: a waiting screen and a controller in the same browser find each other over a `BroadcastChannel` lobby (`lib/transport/lobbyChannel.ts`) and link automatically, with a notice on both ("Linked to the presenter in this browser", Unlink).
- **Remembered**: a screen remembers what it follows (`present-screen-link`) and goes back to setup when that session ends; **Unlink this screen** is in its menu. The controller keeps its session (`present-controller-session`).
- **Screen menu**: moving the mouse shows the screen's own options (style, size, margin, fullscreen). **Hide settings** keeps it hidden on that device (`present-viewer-menu-hidden`); mouse movement then shows only a small Settings button, and `S` toggles it.

The plan and notes are stored on the session, so a reload or another device resumes them. The **handoff** link gives another device control of the same session (it is a secret: copy with care); **Leave** drops this device without ending the session, **End presentation** closes it for everyone.

## Files

The Presenter is a feature module (task 0123): turning it off (`localStorage['kth.modules'] = '-present'` in a dev build, `BIBLE_MODULES=-present` for a dev server) removes the app, tile, verse action, Study strip, strings and routes; present links then answer "not available". See `packages/core/docs/features/feature-modules-migration.md`.


| File | Description |
|---|---|
| `src/modules/present/app/PresenterApp.tsx` | The page: app bar, three-pane grid, splitters |
| `src/modules/present/app/PhoneLayout.tsx` | Phone layout; rows in `src/modules/present/app/phone/` |
| `src/modules/present/app/control/` | Control tab: transport, `HistoryList.tsx`, highlight chips, `sections.tsx` (join, hand-off, screen settings) |
| `src/modules/present/app/setup/`, `src/modules/present/app/session/` | Device role and role chooser; session start (`ensureSession.ts`), same-browser lobby (`sameBrowser.ts`), Displays and Settings tabs |
| `src/modules/present/app/items/` | The item dialog (hymn, passage, quote panels), `AddSplitButton`, `itemDialogStore` |
| `src/modules/present/lib/ScreenApp.tsx`, `lib/screenLink.ts` | `/present/screen`: pairing, same-browser link, remembered link; the pairing API client |
| `src/modules/present/app/notes/` | Notes pane, editor (`editor/`), detection (`detect.ts`, `hymnMatch.ts`), `notesStore.ts`, services (`services/`); `SuggestionBar.tsx` (paste review), `SelectionPopup.tsx` (selection popup) |
| `src/modules/present/lib/command/` | Command grammar, `CommandBox`, search results, hotkey |
| `src/modules/present/lib/solo/` | Simple viewer entry (`SoloApp.tsx`, `localSession.ts`) |
| `src/modules/present/lib/ViewerApp.tsx` | The projection viewer |
| `src/modules/present/lib/protocol.ts`, `src/modules/present/lib/reducer.ts` | Session state, intents (including highlight intents) |
| `src/modules/present/stores/shownStore.ts` | History: everything shown, newest first |
| `src/modules/present/lib/notesApi.ts` | Notes sync with the session |
| `src/modules/present/study/` | Shared pieces: preview, hymn/quote pickers, help, Study companion strip (`PresentBar`, `PresentHighlightBar`) |
| `src/modules/present/present.scss` | Strip, panel and picker styles (loaded with the module code) |
| `src/modules/present/manifest.ts`, `binding.ts`, `module.ts` | The feature module: contributions, lazy loaders + boot probe, activation (Study integration through host slots) |
| `server/modules/present/` | Server half: session, hymn and page routes (a server feature module) |
| `e2e/tests/presenter-controller-e2e.spec.ts` | E2E for the Presenter, phone layout and `/present/solo` |
