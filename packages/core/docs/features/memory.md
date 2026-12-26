# Memory (task 0114, redesigned in 0219)

Memorization with a ladder of activities (put in order, match the reference, fill in the blanks, first letters, name
the reference, recite aloud), spaced-repetition scheduling, lists, hands-free recitation and reminders. It began as
the `bible-memory` extension and is now a built-in feature module and app named **Memory**. The code is in
`packages/memory` (`@bible/memory`); the desktop wires it in, the web registers it hidden.

**1.0: recite and hands-free are hidden.** "Recite aloud" and hands-free mode stay in the code and its tests, but
the `recite` feature flag (`FEATURE_FLAGS` in `packages/core/src/Settings/FeatureFlags.ts`) defaults to off, so the
Custom activity list, verse actions, settings block and the start/command entry points leave them out.
Turning it on brings them back; the recite engine itself is planned for the next release.

## What the user sees

Words: a **verse** is one memorized item (a range such as John 3:16-18 is still one verse; "passage" appears only
where a range must be told apart from a single verse), verses live in **lists**, each exercise type is an
**activity**, doing one is to **practice**, and coming back to a verse later is a **review**.

There are no tabs. Memory is one **Home** screen, a **list page** opened from a list card, and a **Settings** dialog.
The title row has the app name, **Settings** and the host's Back action.

Counts shown to the user are **verses**, not items: Psalm 23:1-6 counts as six. The daily limit on new verses still
counts passages (items).

### Home

Top to bottom:

- the "just added" and "reminders waiting" rows, when they apply;
- the **Start practicing card** (below);
- **Active lists**: one card per list, even a single one. A card has a progress ring (the share of verses learned,
  rounded down, 100% only when every verse is learned), the name, "{learned} of {total} verses learned" and "{n} due"
  when something is due. Clicking the card opens the list page. **Options** at the card's end corner: Add verse,
  Change verse order (a dialog holding the reorder UI), Rename, Pause or Resume, Delete. A dashed **Add list** card
  creates a list or browses starter sets;
- **Paused lists**, only when there are any. A paused list is left out of Auto practice, the Home counts, the app
  badge, the Custom list choice (until checked by hand) and reminders; it can still be opened and practiced from its
  own page;
- **All verses**: a filter, a list picker, **Add verse** and the verse table.

With no verses at all, Home is the first-open screen: add a verse by typing a reference, or start from a set of
starter verses.

### List page

Opened from a card (the card grows into the page when the browser supports view transitions and motion is allowed).
A **Back to all lists** button, then the breadcrumb "Memory > {list}" with **Options** and **Settings**; the host's
own Back is hidden meanwhile (`onSubpage`). The page has that list's Start practicing card, a large ring with the
learned, learning and not-started counts, and "Verses in this list" (the same table without the List column; **Add
verse** adds to this list). Escape, the Back button and the "Memory" link return Home, focus goes back to the list's
card, and deleting or losing the list returns Home too. System Back (browser or device history) is not wired.

### Start practicing card

"{n} verses to review, {m} new" (Auto adds "today" to the new count, because Auto caps new verses at three passages a
day over all lists). When nothing is due and the day's new verses are used up but verses still being learned or not
started remain, the card reads "{n} verses to practice" and Start (and Practice more) stay enabled; "Nothing to
practice right now" and "That is everything for now" appear only when only learned, not-due verses are left. The
card's counts and the run queue come from the same code, so they cannot disagree. **Start** runs a timed practice; two indicators beside it open menus:

- **How long**: 5, 10, 15, 20 or 30 minutes (default 10). The clock counts time with a practice screen open and
  pauses while the window is hidden. When it runs out the verse in progress is finished. Afterwards the card shows
  "{n} minutes done" with **Practice more** and **Done for today**; the minutes add up for the session and are not
  stored. When the material runs out early the card says so and shows the next review date.
- **What to practice**: **Auto** (due reviews, new verses up to three a day, then verses still being learned, then more
  new ones; learned verses that are not due are left alone) or **Custom**: Verses (Review and new, Review only, New
  verses only), Activities (any of the five, plus Recite aloud when recite is on and speech is ready) and Lists
  (Home only). Review and new has no daily cap. The label names only what is narrowed ("Custom: Review only, First
  letters"); with nothing checked Start is disabled. A verse comes up once per chunk in Auto and once per checked
  activity in Custom. When recite is on and due, a separate button starts hands-free.

Both choices are saved in `memory_setting` (`practiceSettings`, lists by name) and shared by Home and list pages.
"Due" has one meaning everywhere (Start card, list cards, table, badge): a started verse with a review due now and
nothing practiced yet today; `readMemoryStatus` and `MemoryStore.todayReviewCount` use the same SQL.

### One status per verse

Every verse is **New**, **Learning** or **Known** (every activity that applies to it is learned, the reference
activities included), shown as text plus a chip, never by colour alone. The review date reads "Due today", "Later
today", "Tomorrow", "In 3 days", a date, or "Not started". Scheduling, intervals and thresholds underneath are unchanged.

### Verse table

One row per verse: a **star** (starred verses come first; stars never affect practice), the reference (opens the verse
page), the list, one **activity square** per activity (not started, in progress with stages passed, finished, or not
needed; clicking one practices that activity even when finished) and the next review. The filter works on every
keystroke through the core reference filter (`createReferenceFilter`: `1co 12`, `ro 3:23`, `jo`, in any supported
language) and combines with the list picker. With no match and a complete reference typed, a button adds it. Column
heads show the activity's word on wide screens and a short tag on narrow ones; a Recite column that cannot be used and
the List column drop first. Row menu: Practice, move to another list, remove (restorable for seven days). The **verse
page** shows its activities (only those that apply), answer mode, move, remove and reset progress, and goes back to
where it was opened (Home or that list page).

### Adding a verse

The **Add verse** dialog uses one reusable verse selector: a typed reference with
Book/Chapter/Verse/To dropdowns and a live verse-text preview. The selector is `VerseSelector` in `@bible/ui`,
also shipped to extensions as `<kth-verse-selector>`. Memory's UI is framework-free and imports no `@bible/*`, so
each host injects the selector (`verseSelectorPort.ts`) and the reference filter (`MemoryUiOptions.referenceFilter`);
where none is injected a plain reference field and a text match are the fallback. The dialog also has a list choice
(including "New list..."), "Add several at once" for a pasted list of references, and **Add and start**.

### Settings dialog

Answering, Reminders (a toggle with a one-sentence summary; the rest under Advanced), Recite aloud (while its feature
flag is on) and the old-extension import. Lists are managed on the cards. Reminder cards skip paused lists.

### Practice screen

Close button, title "{reference} · {activity}", a "step of total" bar, the time left (instead of verses left), and a
"More" menu: Switch activity, Skip this verse, Show in Bible, and Harder or Easier version when the activity has
levels. Escape closes. After a verse the result screen shows "{correct} of {total} right first time", when the verse
is next due and its status; **Continue**, **Again** and **Stop for today**.

### Reference activities

Match the reference and Name the reference apply to every verse, even the only one. The wrong answers come from the
whole Bible, not from the user's other verses. Both are needed before a verse counts as learned; knowing the words does
not cover them. A verse of fewer than three verses starts with Match the reference.

### Reminders

The Settings dialog has a Reminders block: a toggle ("Send me verses to recall") with a one-sentence summary and Change to
open the schedule fields; the rest sits under Advanced. A reminder is a short prompt for one verse, delivered as a
notification or, when notifications are unavailable, held in the app and shown on Home and as a stack to review.

### Memorize becomes Practice now

The Bible's verse action (right-click, "Add to Memory") opens a small dialog to **pick the list** (or make a new
one); the verse is added to it and, on desktop, a toast "Added {reference} to {list}" with a **Practice now**
button opens Memory and starts that verse. On the web the app opens with the same offer on Home. A verse already in
the list says so ("{reference} is already in {list}"); a soft-deleted one is restored ("Restored ... to {list}").

## Where things are

| Layer | Where |
|---|---|
| Domain, store, scheduler, recite, reminders, `MemoryService` | `packages/memory/src/core/` (platform-free; talks to a `MemorySql` and a `MemoryHostApi`) |
| Storage | host user-database tables `memory_*` (Backup Registry classes, `USER_SCHEMA_VERSION` 5: v4 added `memory_passage.position`, the per-list verse order; v5 adds `memory_passage.starred_at` and `memory_collection.paused_at`, both nullable; a version 5 database does not open in older builds); `packages/memory/src/core/schema.ts` |
| UI | `packages/memory/src/ui/` (framework-free DOM, scoped `memory.css` mapped to KTH tokens); `mountMemoryUi(container, { api, subscribe, t, locale })` |
| Manifest | `packages/memory/src/manifest.ts`: app `memory` (`#/@memory`), verse action `memory.memorize`, `platforms: ['desktop']`, activation `onStartupFinished`, namespace `memory` |
| Desktop main | `apps/desktop/electron/modules/memory/`: IPC `module:memory:*` over `MemoryService`, the `app:memory` reminder source, restore hooks, retirement of the old extension |
| Desktop renderer | `apps/desktop/src/ui/modules/memory/`: `memoryModule.ts` (entry chunk, loaders), `module.ts` (activation), `MemoryAppView.tsx` (lazy app view), `memorize.ts` (verse action) |
| Web | `apps/web/src/modules/memory/binding.ts`: registered, off for the platform |
| Strings | `apps/desktop/locales/<lng>/memory.json` (all locales); manifest labels (`apps.memory.title`, `verseActions.memorize`) stay in `ui.json` |

## Speed and layout

- **Data cache.** `ui/dataCache.ts` keeps the plan, passage views and analytics at module level (the app unmounts
  when left), keyed by an `epoch`/`version` the service stamps on each plan, so screens paint at once from the cache
  and refresh in the background. Replies to list and verse changes are built with scope `all` so the cache applies
  them as they are.
- **Nothing blocks on speech.** Reads use `ReciteService.availabilityNow()` (the cached probe, never awaited); the
  probe runs in the background and a push updates Settings when it arrives. Reads are batched (`listCardsFor`,
  `listResumes`) and the streak is one query.
- **Layout.** Content sits in one column aligned to the start edge, at most 60rem wide, so list cards fit three across.

## How it runs on desktop

The main module registers its IPC handlers at startup and nothing else heavy: the core, the one-time import and the
speech port load on the first call. `getStatus` (the badge) and `takeNotices` are answered straight from the user
database with no core. Users with reminders on get the core started shortly after launch so it keeps planning them.

The renderer module is an ordinary `DesktopFeatureModule`: its app binding, verse-action handler and the pieces in
`module.ts` (badge and its refresh, push subscription, notice pickup, notification-click routing) all register when
the module is enabled and unregister when it is switched off, with no reload. `kthModules.disable('memory')` in a dev
build shows it.

### Notification clicks

Main sends the click on the Notifications event channel. When the Notifications module is listening it routes
`app:memory/cards` to the app's link handler (`bindAppLinkHandler`). When it is not, Memory listens itself. "Listening"
is asked when the click arrives (`featureModules.isActive('notifications')`), not at activation.

### Moving from the old extension

- The first start imports the old extension database (schema v4 to v7) once, keeping list ids, then disables a
  still-enabled copy of the extension (after a catch-up merge, within two days of the import) and queues a notice.
- If Memory already had verses, the import is skipped and a notice points at the manual "Import data from the old
  Scripture Memory extension" in Memory's settings, which merges instead of overwriting.
- A merge matches lists by the id recorded at import (so a rename does not duplicate a list), then by name; a matched
  verse takes the old schedule when the old database was practiced more recently than anything here.
- Notices are queued in `memory_import` and handed over by `takeNotices` only while a window is visible, so a
  hidden or tray launch does not use them up.

## Strings

Every user-visible string is `tr('memory.ui.<area>.<name>', 'English', params)` in the UI and
`tc('memory.core.<name>', 'English', params)` in the core. The English beside the key is the fallback when no catalog
is wired; `packages/memory/test/catalog.test.ts` keeps it equal to `apps/desktop/locales/en/memory.json`, checks that every key
is used and that every locale has the same keys and placeholders. UI messages may use ICU plurals; core messages
(shown by the main process) use plain `{name}` placeholders only. Constants holding text are getters or functions, so
a language change applies at the next render; the app view remounts when the language changes.

## Web

Hidden until accounts exist (task 0063): the web saves no user content in the browser. To enable it, add `'web'`
to `platforms` on the manifest and the app descriptor, and give the web binding an app and a verse-action handler
over a browser `MemoryApi` (`MemoryService` over a `MemorySql` plus `mountMemoryUi`).

## Related

- [App host](app-host.md), [Migrating a feature onto the feature-module contract](feature-modules-migration.md)
- [Backup format](backup-format.md) (Registry classes), [Notifications](notifications.md)
