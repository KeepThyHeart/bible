import React, { useState, useRef, useEffect, useCallback } from 'react';
import { focusPanelTab } from '../hooks/useDockviewTabA11y';
import { useLayoutStore, type PanelContentType } from '../stores/useLayoutStore';
import { useBibleStore, encodeBibleContentKey, DEFAULT_PANEL_ID } from '../stores/useBibleStore';
import { parseVerseReference, getAllBooks } from '../utils/verseParser';
import { getReferenceNumbering, kjvSpanForNavigation } from '../services/referenceNumbering';
import { paneChapterLabel } from '../utils/paneNumbering';
import { useI18n } from '../contexts/useI18n';
import { useExtensionUiStore } from '../extensions/extensionUiStore';
import { genericEnglishTitle } from '../utils/paneNames';
// Same icon rule the panel tab uses, so a category tile and the tab it creates
// never disagree - separate lists drift.
import { chooserIconFor } from './paneIcons';
import type { DockviewPanelApi } from 'dockview-react';
import { AppTileGrid } from '@bible/ui';
import { hasMultipleApps } from '@bible/core/browser';
import { translateWithDefault } from '../utils/translateWithDefault';
import { NewTabRows } from '../modules/host/slots';
import { openApp, prefetchApp } from '../apps/appHost';
import { useNavItems } from '../apps/navPrefs';
import { toNavEntries } from '../apps/navEntries';
import { useAppServices } from '../contexts/ContextProvider';
import { modulePoints } from '../modules/moduleHost';
import { useRegistryItems } from '../modules/host/useRegistry';

interface NewTabPageProps {
  panelId: string;
  dockviewPanelApi?: DockviewPanelApi;
}

/** Parse "Book Chapter" format (without verse), e.g. "John 3", "Genesis 1" */
function parseBookChapter(input: string): { bookNumber: number; bookName: string; chapter: number } | undefined {
  const normalized = input.trim().toLowerCase();
  const match = normalized.match(/^([123]?\s*[a-z]+(?:\s+of\s+[a-z]+)?)\s+(\d+)$/i);
  if (!match) return undefined;

  const [, bookPart, chapterStr] = match;
  const bookNameLower = bookPart.trim();
  const allBooks = getAllBooks();
  for (const book of allBooks) {
    if (book.name.toLowerCase() === bookNameLower) {
      return { bookNumber: book.number, bookName: book.name, chapter: parseInt(chapterStr, 10) };
    }
  }
  // Try common abbreviations via parseVerseReference by appending ":1"
  const withVerse = parseVerseReference(`${input.trim()}:1`);
  if (withVerse) {
    return { bookNumber: withVerse.bookNumber, bookName: withVerse.bookName, chapter: withVerse.chapter };
  }
  return undefined;
}

/**
 * Keywords for panel types that have no tile (so no `keywords` on a tile
 * contribution): typing them still opens the pane. Tile keywords (`plans` ->
 * `reading-plans`, ...) come from `modulePoints.newTabTiles`.
 */
const TILELESS_KEYWORDS: Record<string, PanelContentType> = {
  'word study': 'wordStudy',
  wordstudy: 'wordStudy',
};

/**
 * "New Tab" page shown when user clicks "+" in a dockview group.
 * Provides a quick-reference input and category buttons.
 *
 * - Type a verse reference (e.g. "John 3:16") and press Enter to open a Bible passage
 * - Type a keyword like "Commentary" or "Books" and press Enter
 * - Or click one of the quick action buttons
 */
const NewTabPage: React.FC<NewTabPageProps> = ({ panelId, dockviewPanelApi }) => {
  const { t, i18n } = useI18n();
  const extensionPanels = useExtensionUiStore((s) => s.panelTypes);
  // Every app (for "is there more than one?") and the ones a tab may offer:
  // Study is the workspace itself, so it is never in the Apps group (`newTab: 'hidden'`).
  const allAppItems = useNavItems('tiles');
  const appItems = useNavItems('newTab');
  const multipleApps = hasMultipleApps(allAppItems);
  const { whenContext, registry } = useAppServices();
  const contributedTiles = useRegistryItems(modulePoints.newTabTiles);
  // A tile's `when` is a cheap data predicate; a failing one hides the tile.
  const tiles = React.useMemo(
    () =>
      contributedTiles.filter((tile) => {
        if (!tile.when) return true;
        try {
          return whenContext.evaluate(tile.when);
        } catch {
          return false;
        }
      }),
    [contributedTiles, whenContext],
  );
  // A tile that only switches to an app does not open a tab, so it does not
  // belong in the tab grid. It goes to the Apps group below instead, or is
  // dropped when the app already has its own entry there.
  // A pane-type tile whose app has its own Apps entry (Study, Quiz, Reading
  // plans) is dropped too: those live under Apps only (task 0200). Their
  // keywords still open the pane from the search box.
  // Only when the Apps section is shown (more than one app); otherwise the tile stays.
  // Study is not in `appItems`, so its pane tile stays in the grid as in 1.0.1.
  const appIdSet = React.useMemo(() => new Set(multipleApps ? appItems.map((a) => a.id) : []), [multipleApps, appItems]);
  const keywordTiles = React.useMemo(() => tiles.filter((tile) => !('appId' in tile.target)), [tiles]);
  const tabTiles = React.useMemo(
    () => keywordTiles.filter((tile) => !('panelType' in tile.target && appIdSet.has(tile.target.panelType))),
    [keywordTiles, appIdSet],
  );
  const registeredPanelTypes = useRegistryItems(modulePoints.panelTypes);
  const keywordMap = React.useMemo(() => {
    // A tile-less keyword works only while the module that owns its panel type is on.
    const map: Record<string, PanelContentType> = {};
    for (const [kw, type] of Object.entries(TILELESS_KEYWORDS)) {
      if (registeredPanelTypes.some((p) => p.id === type)) map[kw] = type;
    }
    for (const tile of keywordTiles) {
      if (!('panelType' in tile.target)) continue;
      for (const kw of tile.keywords ?? []) map[kw.toLowerCase()] = tile.target.panelType as PanelContentType;
    }
    return map;
  }, [keywordTiles, registeredPanelTypes]);
  const appEntries = React.useMemo(() => {
    const entries = toNavEntries(appItems, t, i18n);
    // Every registered app counts as known, so a tile cannot bring back an app kept off this page.
    const known = new Set([...entries.map((e) => e.id), ...allAppItems.map((a) => a.id)]);
    for (const tile of tiles) {
      if (!('appId' in tile.target) || known.has(tile.target.appId)) continue;
      known.add(tile.target.appId);
      const icon = chooserIconFor(tile.id as PanelContentType);
      entries.push({
        id: tile.target.appId,
        title: 'key' in tile.title ? translateWithDefault(t, tile.title.key, tile.title.fallback) : i18n.resolve(tile.title.text),
        icon: icon ? <span aria-hidden="true">{icon}</span> : null,
      } as (typeof entries)[number]);
    }
    return entries;
  }, [appItems, allAppItems, tiles, t, i18n]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-focus the input on mount
  useEffect(() => {
    // Small delay to ensure the panel is fully rendered
    const timer = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, []);

  const replaceWithPanel = useCallback((contentType: PanelContentType, contentKey?: string, displayName?: string, subtitle?: string) => {
    const api = useLayoutStore.getState().dockviewApi; // allow-getstate: event handler - dockview API access outside render
    if (!api || !dockviewPanelApi) return;

    // Get the group of the current newtab panel
    const currentPanel = api.getPanel(panelId);
    if (!currentPanel) return;
    const group = currentPanel.group;

    // Create the replacement BEFORE closing the placeholder.
    //
    // Closing first looks tidier but is a trap: if this New Tab page is the
    // only panel in its group, closing it removes the group, and dockview then
    // accepts the now-dangling group object as a position and opens the
    // replacement into a group that is no longer in the grid. The panel - and
    // with it the whole pane - silently disappears. Creating first keeps the
    // group alive, and if creation fails the user still has the New Tab page
    // rather than an empty workbench.
    const index = group.panels.indexOf(currentPanel);
    const createdId = useLayoutStore.getState().addPanel( // allow-getstate: event handler - imperative panel creation
      contentType,
      contentKey,
      displayName || contentType,
      { referenceGroup: group, direction: 'within', ...(index >= 0 ? { index } : {}) },
      subtitle,
    );

    if (!createdId) {
      setError(t('layout.newTab.createFailed'));
      return;
    }

    currentPanel.api.close();
    // Closing the placeholder drops focus to the page, which the region rescue would send to the
    // Bible pane's heading. Put it on the new pane's tab instead.
    focusPanelTab(api as never, createdId);
  }, [panelId, dockviewPanelApi, t]);

  /**
   * Open a typed passage in the default Bible. Immediate whenever the default
   * is already known - every normal session, since the Bible pane has loaded
   * the installed list long before anyone types here - and waits for that list
   * only when it has not been loaded.
   */
  const openPassage = useCallback((
    book: number,
    chapter: number,
    bookName: string,
    selectedVerseId?: number,
  ) => {
    const open = (abbreviation: string | undefined): void => {
      if (!abbreviation) {
        // No Bible installed: there is nothing to open the passage in.
        setError(t('layout.newTab.createFailed'));
        return;
      }
      // No displayMode: let the seed carry the app default (Standard) rather
      // than pinning Reading, which hides verse numbers.
      const contentKey = encodeBibleContentKey({ abbreviation, book, chapter, selectedVerseId });
      replaceWithPanel('bible', contentKey, paneChapterLabel(bookName, book, chapter, getReferenceNumbering()), abbreviation);
    };

    const bibleStore = useBibleStore.getState(); // allow-getstate: event handler - imperative store access outside render
    const known = bibleStore.getDefaultBible();
    if (known) {
      open(known);
      return;
    }
    void bibleStore.resolveDefaultBible().then(open);
  }, [replaceWithPanel, t]);

  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    setError(null);

    // Check for keyword match first
    const lower = trimmed.toLowerCase();
    const matchedType = Object.prototype.hasOwnProperty.call(keywordMap, lower) ? keywordMap[lower] : undefined;
    if (matchedType) {
      // Title-casing the user's own text applied English casing rules to a
      // string that becomes the panel's persisted title. Since the input has
      // already matched a known content type, use that type's canonical English
      // label instead - `localizePaneLabel` recognizes it and translates it at
      // render time, in whatever locale is active later.
      replaceWithPanel(matchedType, undefined, genericEnglishTitle(matchedType));
      return;
    }

    // Try parsing as a full verse reference (e.g. "John 3:16")
    const parsed = parseVerseReference(trimmed);
    // Typed numbers are in the display numbering; convert to KJV once, here.
    const span = parsed
      ? kjvSpanForNavigation({
          book: parsed.bookNumber, bookName: parsed.bookName,
          startChapter: parsed.chapter, startVerse: parsed.verseStart, endVerse: parsed.verseEnd,
          isWholeBook: false, isWholeChapter: false, originalText: parsed.originalText,
        })
      : null;
    if (parsed && span) {
      const kjvChapter = Math.floor(span.startId / 1000) % 1000;
      // The verse the user typed. Dropping it opened "John 5:5" on John 5
      // with nothing selected and no scroll - the reference was parsed and
      // then thrown away one line later.
      openPassage(parsed.bookNumber, kjvChapter, parsed.bookName, span.startId);
      return;
    }

    // Try parsing as "Book Chapter" (no verse, e.g. "John 3")
    const chapterRef = parseBookChapter(trimmed);
    const chapterSpan = chapterRef
      ? kjvSpanForNavigation({
          book: chapterRef.bookNumber, bookName: chapterRef.bookName,
          startChapter: chapterRef.chapter, isWholeBook: false, isWholeChapter: true, originalText: trimmed,
        })
      : null;
    if (chapterRef && chapterSpan) {
      // A Synodal chapter can start mid-way through a KJV one ("Пс 115" = KJV 116:10-19): select that verse.
      const startVerse = chapterSpan.startId % 1000;
      openPassage(
        chapterRef.bookNumber, Math.floor(chapterSpan.startId / 1000) % 1000, chapterRef.bookName,
        startVerse !== 1 ? chapterSpan.startId : undefined,
      );
      return;
    }

    // One ICU message with the offending input as a placeholder - never a
    // translated prefix glued to an English tail.
    setError(
      t('newTabPage.unrecognizedInput', { input: trimmed }),
    );
  }, [query, keywordMap, replaceWithPanel, openPassage, t]);

  const handleQuickAction = useCallback((type: PanelContentType) => {
    // Deliberately NOT the button's visible label. That text is already
    // localized, and this value becomes the panel's persisted title - so
    // creating a pane in Arabic would write "التفسير" into the saved layout,
    // where `localizePaneLabel` (which matches generic English) can never
    // translate it again, even after switching back to English. Store the
    // canonical English label and let the tab strip localize per render.
    if (type === 'bible') {
      // B-028: a new Bible pane opens where the reader is (so two translations
      // or passages sit side by side), not on the app's blank default.
      const panels = useBibleStore.getState().panels; // allow-getstate: event handler - imperative store access outside render
      // The Bible pane the reader was last on (this New Tab is not one), not the app's first/default pane (B-108).
      const lastBibleId = useLayoutStore.getState().lastActiveBiblePanelId; // allow-getstate: event handler - imperative store access outside render
      const here = (lastBibleId ? panels.get(lastBibleId) : undefined)
        ?? panels.get(DEFAULT_PANEL_ID) ?? panels.values().next().value;
      if (here?.currentBook && here.currentChapter && here.currentBookName) {
        openPassage(here.currentBook, here.currentChapter, here.currentBookName, here.selectedVerseId ?? undefined);
        return;
      }
    }
    replaceWithPanel(type, undefined, genericEnglishTitle(type));
  }, [replaceWithPanel, openPassage]);

  const inputId = `newtab-query-${panelId}`;
  const errorId = `newtab-error-${panelId}`;

  return (
    <div className="h-full flex flex-col items-center justify-center bg-background text-text-primary overflow-auto">
      <div className="w-full max-w-xl px-lg py-lg">
        <h2 className="text-lg font-semibold text-text-heading text-center mb-xs">
          {t('newTabPage.heading')}
        </h2>

        <p className="text-sm text-text-secondary text-center mb-md leading-relaxed">
          {t('newTabPage.intro')}
        </p>

        {/* Quick reference input */}
        <form onSubmit={handleSubmit}>
          <label htmlFor={inputId} className="sr-only">
            {t('newTabPage.inputLabel')}
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setError(null); }}
            placeholder={t('newTabPage.placeholder')}
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            className="w-full px-md py-sm text-base rounded-lg border-2 border-border bg-input text-input-text placeholder:text-input-placeholder focus:outline-none focus:border-accent"
          />
        </form>

        {error && (
          <p id={errorId} role="alert" className="text-xs text-danger-text mt-xs">
            {error}
          </p>
        )}

        {/* A fixed four-column grid, not a wrapping flex row. The tiles are
            deliberately uniform: the pane is a chooser, and ragged rows of
            label-width buttons made the eight kinds read as a sentence rather
            than a menu. Four columns fit the `max-w-xl` body at a comfortable
            tile size, and each tile stacks its icon over its label so a narrow
            pane shrinks the tiles instead of reflowing the grid. */}
        <div className="grid grid-cols-4 gap-sm mt-lg">
          {tabTiles.map((tile) => {
            const type = ('panelType' in tile.target ? tile.target.panelType : tile.id) as PanelContentType;
            const label = 'key' in tile.title ? translateWithDefault(t, tile.title.key, tile.title.fallback) : i18n.resolve(tile.title.text);
            // Every tile carries a glyph. The tab strip's iconless rule is
            // about a crowded horizontal strip, not about a grid of tiles the
            // user is scanning cold - see `chooserIconFor`.
            const icon = chooserIconFor(type);
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => {
                  if ('appId' in tile.target) void openApp(tile.target.appId);
                  else if ('commandId' in tile.target) void registry.execute(tile.target.commandId);
                  else handleQuickAction(type);
                }}
                className="flex flex-col items-center justify-center gap-xs min-w-0 px-xs py-md text-xs rounded border border-border bg-transparent text-text-primary hover:bg-background-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
              >
                {icon && <span aria-hidden="true" className="text-xl leading-none">{icon}</span>}
                <span className="w-full text-center leading-tight break-words">{label}</span>
              </button>
            );
          })}
        </div>

        {/*
          Extension-contributed panels, in their own group beneath the app's
          own kinds. Without this the only way to open one was for the
          extension to call `workspace.openPanel` itself, so a panel an
          extension contributed was invisible to everyone who did not already
          know it existed.

          Kept visually separate rather than mixed into the grid above: the
          eight built-in kinds are a fixed vocabulary a user learns once, and
          silently growing that grid by whatever is installed would make it a
          different shape on every machine.
        */}
        {extensionPanels.length > 0 && (
          <>
            <h3 className="text-xs font-semibold text-text-secondary uppercase tracking-wide mt-lg mb-xs">
              {t('newTabPage.fromExtensions')}
            </h3>
            <div className="grid grid-cols-4 gap-sm">
              {extensionPanels.map((panel) => {
                const label = i18n.resolve(panel.def.title);
                return (
                  <button
                    key={panel.key}
                    type="button"
                    onClick={() => replaceWithPanel(panel.contentType, undefined, label)}
                    className="flex flex-col items-center justify-center gap-xs min-w-0 px-xs py-md text-xs rounded border border-border bg-transparent text-text-primary hover:bg-background-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                  >
                    {/* No icon: `ExtensionPanelTypeDef.icon` is an
                        extension-chosen string, and rendering arbitrary
                        extension markup into the app's own chrome is the
                        injection this platform exists to avoid. */}
                    <span className="w-full text-center leading-tight break-words">{label}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* Rows an active module adds above Apps (task 0222: the reading plan's due reading). */}
        <NewTabRows onDone={() => dockviewPanelApi?.close()} />

        {/* Apps (task 0080, moved below the tabs by task 0200): the pane kinds are
            what a new tab is usually for, so they come first; the apps section follows,
            shown only when there is more than one app to switch to. */}
        {appEntries.length > 0 && (multipleApps || appEntries.length > appItems.length) && (
          <section className="mt-lg" aria-labelledby={`newtab-apps-${panelId}`}>
            <h3
              id={`newtab-apps-${panelId}`}
              className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-xs"
            >
              {translateWithDefault(t, 'apps.newTab.title', 'Apps')}
            </h3>
            <AppTileGrid
              items={appEntries}
              onSelect={(id) => { void openApp(id); }}
              onPrefetch={prefetchApp}
              labels={{ gridLabel: translateWithDefault(t, 'apps.newTab.title', 'Apps') }}
            />
          </section>
        )}

        <p className="text-xs text-text-muted text-center mt-md leading-relaxed">
          {t('newTabPage.hint')}
        </p>
      </div>
    </div>
  );
};

export default NewTabPage;
