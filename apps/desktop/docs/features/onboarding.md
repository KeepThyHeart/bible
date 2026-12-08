# Onboarding

**Last verified:** 2026-11-09

First-run guidance for two audiences at once: seminary students who want the power features found fast, and laypeople who have never used Bible software and would otherwise bounce off a multi-pane workspace with no explanation.

The design constraint that shapes everything here: **nothing blocks the app and nothing gates functionality.** There is no launch wizard. The layers are ordered from least to most intrusive, and the least intrusive one carries most of the weight.

There is exactly one exception, documented as layer 0 below: the first-run language question. A user who cannot read the UI cannot interact with the app at all, so that one question is asked before anything else.

## Layer 0 - first-run language question (the one modal)

`src/ui/components/onboarding/LanguageFirstRun.tsx`, rendered by `App.tsx` after the tour so it sits above everything on a genuinely fresh install. It renders `null` once answered, so it costs nothing on every later launch.

**Why this one is modal** when the welcome bar deliberately is not: the welcome bar's argument - "a new user's first interaction should be with the app, not a wizard" - does not transfer to language. It is one click, asked once per install, and everything else is unreadable until it is settled.

**Three steps, two of which can be skipped.**

1. **Language.** The OS's preferred languages (`navigator.languages`, most preferred first) are matched against the offered locales by `utils/systemLocale.ts#matchSystemLocale`: exact tag, then same language + script + region, then same language + script (`pt-PT` -> `pt-BR`, `zh-CN` -> `zh-Hans`; `zh-TW` never gets `zh-Hans`). A locale already saved in `bible.ui.locale` wins over the OS. When there is a match, the dialog switches the UI to it on open and shows only that language, with a prominent **Continue in <language>** (focused, so Enter accepts) and a quieter 🌐 **Choose a different language** link, also labelled in English when the UI is not. That link opens the full list below, with the detected row marked "System language". With no match, the full list is shown straight away.

   In the full list, the `SUPPORTED_CONTENT_LANGUAGES` (`en`, `es`, `hi`, `pt`, `ru`, `zh-Hans`, from `@bible/core`) are listed first (a content language matches a UI locale exactly or by primary subtag, so `pt` headlines the `pt-BR` UI; a scripted tag like `zh-Hans` matches only itself) - those are the languages we intend to have study *content* for. Every other loaded locale stays reachable behind a "More languages" disclosure; hiding a working translation to keep the list short would be a regression. Draft catalogs are badged so we never imply a review that did not happen.
2. **Network.** Skipped unless the shared `useNetworkStore` has definitely finished loading AND definitely reports the master "Allow web requests" switch off (`electron/services/NetworkConfig.ts` - off by default on a fresh install). An unresolved read skips the step rather than stalling on it. **Go online** goes through `requestAllow(true)` - the same native confirmation dialog as the Privacy menu item and Preferences → Privacy - then refreshes the catalog before moving on; a cancelled dialog leaves the step exactly as it was. **Stay offline** moves on without asking again.
3. **Suggested content.** Starter packs for the chosen language, fetched via `module:get-starter-packs` as `OfferedStarterPack[]` (`@bible/core`'s `StarterPackTypes.ts`) - **only from the official catalog, verified against the pinned key** (see `docs/features/module-management.md`'s "Starter packs and first-run fallback" section). Every offered pack shows a "Verified: signed by Keep Thy Heart" badge.

**When starter packs are not available**, the step falls back to offering recommended catalog modules (`module:search` with `{ languageCode, recommended: true }`, Bible first). When both packs and modules are empty, it renders an honest empty state: offline, a **Go online** / **Install from a file…** pair; online, a shortcut to the Module Manager. **Currently, only `en` is published**, so non-English users will legitimately see no content until the language catalogs (one per language, each with a `starter-<lang>` pack, listed in the signed `index.json`) are published. With several official catalogs, a `ru` UI is offered the Russian pack from the `ru` catalog (`pt-BR` matches the `pt` pack and a `zh-CN` system locale the `zh-Hans` pack, by primary subtag); English stays one click away in the language list and in the Module Manager.

Every module in a suggested list has a checkbox, all ticked to begin with, so the one-click path installs the whole recommended set and unticking trims it (**Select none / Select all** flips the lot). **Install selected** installs only the ticked modules, and the summary line shows how many are ticked and their total size. Every module's name, licence and size is listed, unconditionally, before that button can be clicked, at least as much disclosure as the Module Manager's details panel provides. A partial failure lists which modules did not install and points at the Module Manager rather than leaving the dialog stuck.

Every `getStarterPackModules` / `installModule` call this step makes carries the pack's own `source.catalogId`, so a module id is only ever resolved against the catalog the pack itself came from - never any other enabled catalog. See `ModuleCatalogService.getStarterPackModules`'s doc comment for why cross-catalog resolution would let a third-party catalog "shadow" an official module id.

**Two implementation points worth knowing:**

* The dialog waits for `whenLocaleCatalogsReady()` (`src/ui/services/localeCatalogsReady.ts`) before appearing. Locale catalogs load asynchronously and `loadCatalog()` fires no event, so a picker rendered at first paint would list only the statically-bundled `en` and never learn about the rest.
* `languageChosen` is read **once at mount**, not subscribed to. Committing the language marks it chosen while the dialog is still on screen, and a live subscription would unmount the dialog mid-flow so the user would never see step 2.

`languageChosen` is stored separately from the locale itself (`bible.ui.locale`, owned by `src/ui/utils/documentDirection.ts`): "the UI is in English" and "the user was asked and said English" are different facts, and only the second should suppress the question.

Detached pane windows render `detached.tsx`, not `App.tsx`, so they never mount this dialog.

## The three remaining layers

### 1. Empty-state coaching (always on)

When a pane holds nothing, it explains what it is for and offers the single action that fills it. This is the highest-value layer: it teaches at the exact moment of confusion, costs an experienced user nothing, and never has to be dismissed.

`src/ui/components/onboarding/PaneEmptyState.tsx` is the shared presentation: optional decorative icon (`aria-hidden`), title, one or two explanatory sentences, an optional quieter hint, and zero or more actions.

| Empty state | Rendered by | `data-testid` |
|---|---|---|
| No Bible installed | `BibleVerseList.tsx` | - |
| No dictionary chosen | `DictionaryPane.tsx` | `dictionary-empty-state` |
| Dictionary open, nothing looked up | `DictionaryPane.tsx` | `dictionary-no-entry-state` |
| Dictionary lookup failed | `DictionaryPane.tsx` | `dictionary-error-state` |
| No commentary available | `CommentaryPane.tsx` | `commentary-empty-state` |
| No tabs open in a Books **or** Dictionary pane (two variants of one state - bookshelf vs. dictionary shelf) | `BookPane.tsx` | `book-dict-empty-state` |
| Single-module dictionary panel: nothing looked up / lookup failed | `src/ui/components/dictionary/DictionarySinglePanel.tsx` | `dictionary-single-no-entry-state`, `dictionary-single-error-state` |
| Notes folder empty | `src/ui/components/notes/NotesFolderBrowser.tsx` | `notes-empty-state` |
| Verse Notes folder empty | `src/ui/components/notes/NotesFolderBrowser.tsx` | `verse-notes-empty-state` |
| No topical index installed | `src/ui/components/TopicsPane/BrowseView.tsx` | `topics-no-modules-state` |
| Topics filtered to nothing | `src/ui/components/TopicsPane/BrowseView.tsx` | `topics-empty-state` |
| All panels closed | `DockviewWatermark.tsx` | - |
| New tab | `NewTabPage.tsx` | - |

Two notes on the pane wiring:

* `NotesFolderBrowser` takes an optional `onCreateNote`, passed only when creating is actually permitted - the action itself lives in `UserNotesPane`. Inside the **Verse Notes** folder it is deliberately omitted: that folder is filled by annotating verses from the Bible pane, so a "New note" button there would be wrong.
* `BookPane` renders **one** empty state, shown only when the pane has no tabs at all (`allTabs.length === 0`). It branches on `isDictionaryPane` for its copy and its action ("Get a dictionary"/"Choose a dictionary" vs. the book equivalents) but both branches carry the same `book-dict-empty-state` testid. There is no separate "book open, no section loaded" state.

### 2. Welcome bar (first run only)

`src/ui/components/onboarding/WelcomeBar.tsx`, rendered by `App.tsx` directly beneath the header. One sentence of orientation, a "Take a tour" button and a dismiss control. It is a `role="region"`, not a dialog - it blocks nothing and steals no focus.

It retires permanently on dismissal **or** on completing the tour, since finishing the tour already answers the question the bar was asking.

### 3. Guided tour (on demand, re-runnable)

`src/ui/components/onboarding/GuidedTour.tsx` - five steps over the Bible pane, study tools, search, adding a pane, and a close. Reachable from the header's `?` -> **Take a tour** (see "The Help panel" below), from **Help -> Take a Tour** in the native menu bar, and from the command palette, forever, not just on first run.

* **Escapable at every step.** Escape is handled at the document in the capture phase and stopped, so it closes the tour without also closing what is behind it. Skip and Done do the same thing.
* **No orphaned overlay is possible by construction.** The whole tour is one conditionally-mounted React subtree (`{isTourActive && <GuidedTour />}`), so leaving it removes the scrim, the spotlight and the card together. If a future step needs to mark an element, mark it with React state - never with `classList.add`.
* **Anchors** are resolved from the DOM by `tourSteps.ts`. Each step carries an ordered list of selectors and the first one that matches wins. A step whose anchors all miss (pane closed, control hidden at a narrow width) still renders, centred and without a spotlight, rather than silently dropping out.

| Step | Anchors, in order |
|---|---|
| Bible pane | `[data-tour-pane="bible"]`, `[data-testid="bible-pane"]` |
| Study tools | `[data-tour-pane="study"]`, `[data-tour-pane="commentary"]`, `[data-testid="commentary-pane"]` |
| Search | `[data-testid="search-input"]` |
| Add a pane | `[data-tour-anchor="add-pane"]` |
| Finish | none - centred |

`data-tour-pane` is set by `PanelContentRenderer.tsx` on every panel wrapper; `data-tour-anchor="add-pane"` is on the "+" button in `DockviewHeaderActions.tsx`. Both are identification hooks only.

## The Help panel (the header's `?`)

`src/ui/components/HelpPanel.tsx`, opened by the `?` button in `src/ui/components/HeaderActions.tsx` (which owns the open/closed state; the panel is anchored under the button). It lists every way into help - the in-app documentation, the tour, the keyboard shortcuts, and the two build-configured external rows.

**Every row dispatches the same `command:*` DOM event** the native menu (`src/ui/menu/buildMenuSpec.ts`) and the command palette (`src/ui/commands/appCommands.ts`) dispatch - one code path per action, nothing to keep in sync. That is the rule `HeaderActions` follows for Preferences and the Module Manager too.

| Row | Event / action | Present when |
|---|---|---|
| Documentation | `command:app:openDocumentation` - the in-app `DocumentationDialog` | always |
| Take a tour | `command:app:startTour` | always |
| Keyboard shortcuts | `command:app:openKeyboardShortcuts` | always |
| Give feedback | `command:help:giveFeedback` - the in-app feedback form (`ReportIssueDialog`, feedback mode) | always |
| Documentation website | `app:open-external` IPC with the configured URL | `getDocsUrl()` is set |
| Report an issue | `command:app:reportIssue` | `getIssueReportUrl()` resolves |

**Two entries are build-configured, and are simply *absent* when unset** - a row that opens nothing is worse than no row, the same rule the "Report an Issue" command follows:

* `BIBLE_DOCS_URL` -> `docsUrl` on `AppConfig`, read through `config/appConfig.ts#getDocsUrl`. The row is external: it goes to the OS browser via the `app:open-external` IPC rather than through a `command:*` event.
* `BIBLE_ABOUT_TEXT` -> `aboutText`, a maintainer-written blurb shown at the top of the panel. It is passed through **untranslated** on purpose: it arrives as one already-authored string, not as a message with placeholders.

Both rows that leave the app (the docs site and Report an Issue) carry the external-link glyph, which is `aria-hidden`.

Both fields live on `electron/config/appConfig.ts` (with `isDocsSiteConfigured` alongside `isIssueReportingConfigured` / `isModuleCatalogConfigured`), have defines in `electron.vite.config.ts`, and are rows in the Build Configuration table in `apps/desktop/README.md`. See `electron-shell.md` for the config plumbing.

The footer prints the product name and version (`helpPanel.versionLine`), or the product name alone when no version was baked in - the same "no dangling Version" rule the documentation dialog's footer follows.

**Accessibility.** The panel is a `role="menu"` with an `aria-label`; the button carries `aria-haspopup="menu"` and `aria-expanded`. The first item is focused on open, Arrow Up/Down wrap, Home/End jump to the ends, and Escape or a click outside closes it. Selecting a row closes the panel *before* dispatching, so the dialog or overlay the row opens receives focus rather than fighting the menu for it.

All `helpPanel.*` keys are in `locales/en/ui.json`, resolved with plain `t()`.

## Persistence

`src/ui/stores/useOnboardingStore.ts`, backed by `localStorage` - the same mechanism as `useSearchStore`'s semantic-mode flag and `src/ui/utils/documentDirection.ts`, and shared across every window of the renderer origin so a detached pane sees the same flags with no IPC round trip.

| Key | Meaning |
|---|---|
| `bible.onboarding.languageChosen` | The first-run language question has been answered. Never asked again. |
| `bible.onboarding.welcomeDismissed` | The welcome bar has been dismissed. Never shown again. |
| `bible.onboarding.tourCompleted` | The tour has been finished or skipped at least once. |

`isTourActive` and `tourStepIndex` are **not** persisted, on purpose: a tour that resumed itself after a restart would be exactly the launch-blocking modal this feature must not be. Reads and writes are wrapped in try/catch, because `localStorage` throws in hardened contexts and onboarding must never be able to break launch.

`createOnboardingStore()` is exported so tests can simulate a restart: mutate one instance, build a second, and assert the second came up with the persisted value.

## Accessibility

* The tour card is `role="dialog" aria-modal="true"` with `aria-labelledby` and `aria-describedby`, and traps focus via `hooks/useFocusTrap` (which restores focus to the previously-focused element on release).
* The welcome bar's dismiss control has an `aria-label`; its glyph is `aria-hidden`.
* Arrow-key navigation in the tour follows the **reading** direction - ArrowLeft advances in RTL.
* `useReducedMotion()` disables the spotlight and card transitions when the OS asks for reduced motion.
* Every decorative icon is `aria-hidden`; none carries meaning on its own.

## RTL and theming

Logical properties only (`ps`/`pe`/`ms`/`me`/`text-start`), and semantic theme tokens only (`bg-surface-elevated`, `text-text-secondary`, `border-border`, `bg-accent` + `text-text-on-accent`) so light, dark and sepia all work.

The tour is the one place that computes physical offsets in JS, because it anchors to `getBoundingClientRect()` coordinates. The card's leading edge is placed with `utils/overlayPosition.ts#anchorAtPointerX`, which resolves to `left` in LTR and `right` in RTL. The spotlight rect itself stays physical - it is tracing a real element's box.

## Module installation and the reading pane

When a Bible module is installed, `notifyLibraryChanged` (via `crossStoreBridge.ts`) triggers `loadAvailableBibles` and re-seeds the Bible pane, so the newly installed translation appears immediately without restart. The reading pane's empty state (no Bibles installed) says so - "No Bibles installed yet" - and offers an **Install a Bible** button that opens the Module Manager filtered to Bible modules.

The same signal reaches every other store that caches an installed list: commentaries (which also rebuilds the Commentary overview for the verse it is on), dictionaries and books. The Study pane re-reads its sections when the installed list changes. A pane whose module kind has none installed at all says that ("No commentaries installed yet", "No cross-reference module is installed. Install one") rather than "nothing for this verse", and links to the Module Manager.

Restoring a saved session drops tabs for modules that are not installed (`src/ui/services/pruneSessionTabs.ts`), so a session carried onto a machine without a module cannot ask for content that is not there.

Catalog modules of type `topical` and `xref` are registered as `topical_index` and `cross_reference` (`normalizeModuleType` in `@bible/core`); registered under the short spelling they installed but never appeared in the Study pane or as a Module Manager tab.

## Files

| File | Purpose |
|---|---|
| `src/ui/stores/useOnboardingStore.ts` | Persisted flags + ephemeral tour position |
| `src/ui/components/onboarding/PaneEmptyState.tsx` | Shared empty-state presentation |
| `src/ui/components/onboarding/WelcomeBar.tsx` | First-run orientation strip |
| `src/ui/components/onboarding/GuidedTour.tsx` | Spotlight overlay + step card |
| `src/ui/components/onboarding/tourSteps.ts` | Step copy stems and anchor selectors |
| `src/ui/components/onboarding/useReducedMotion.ts` | Reactive `prefers-reduced-motion` |
| `src/ui/components/onboarding/index.ts` | Barrel export |
| `src/ui/components/onboarding/LanguageFirstRun.tsx` | Layer 0 - the first-run language + starter-pack dialog |
| `src/ui/services/localeCatalogsReady.ts` | `whenLocaleCatalogsReady()`, awaited before the language dialog paints |
| `src/ui/stores/useNetworkStore.ts` | Renderer-wide mirror of the master "Allow web requests" switch, shared with the Privacy menu, Preferences → Privacy and the Module Manager's offline banner |
| `src/ui/components/HelpPanel.tsx` | The `?` menu: documentation, tour, shortcuts, plus the configured docs site and issue-report rows |
| `src/ui/components/HeaderActions.tsx` | Header buttons for Module Manager, Preferences and `?`; owns the Help panel's open state |
| `src/ui/config/appConfig.ts` | `getDocsUrl()` / `getAboutText()` / `getIssueReportUrl()` / `getProductName()` for the panel |
| `src/ui/App.tsx` | Mounts the bar, the tour and the language dialog; listens for `command:app:startTour`, `command:app:openDocumentation`, `command:app:openKeyboardShortcuts` and `command:app:reportIssue` |
| `src/ui/commands/appCommands.ts` | Registers `app.startTour` (and the documentation / shortcuts / issue commands the panel reuses) |
| `src/ui/menu/buildMenuSpec.ts` | Adds **Help -> Take a Tour** |
| `src/ui/components/PanelContentRenderer.tsx` | Sets `data-tour-pane` |
| `src/ui/components/DockviewHeaderActions.tsx` | Sets `data-tour-anchor="add-pane"` |
| `src/ui/hooks/useFocusTrap.ts` | Focus trap used by the tour card |
| `src/ui/utils/overlayPosition.ts` | `anchorAtPointerX` - the tour card's direction-aware leading edge |
| `electron/config/appConfig.ts` | `docsUrl` / `aboutText` and the `isDocsSiteConfigured` flag in the main process |

Tests: `src/ui/stores/__tests__/useOnboardingStore.test.ts` (persistence across a simulated reload), `src/ui/components/onboarding/GuidedTour.test.tsx` (escape from every step, no orphaned overlay), `src/ui/components/onboarding/WelcomeBar.test.tsx`, and `src/ui/components/HelpPanel.test.tsx` (the always-available rows, that "Take a tour" fires the same command the menu bar does, that the docs-site and issue rows are omitted when unconfigured and that a configured docs site opens through `app:open-external`, the build blurb, and Escape).

## Translation status

Every user-visible string here is a catalog key resolved with `t()`; the `onboarding.*`, `newTabPage.*` and `helpPanel.*` entries all live in `locales/en/ui.json`. Source carries no English literals - see `localization.md`, "No English literals in source".

Each string is one complete ICU message with placeholders for variable parts - never a sentence assembled from several `t()` calls with markup between them. See `i18n-source-fixes.md` for why that pattern breaks Hindi and Arabic.
