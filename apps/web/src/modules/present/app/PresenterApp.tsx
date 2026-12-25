import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Tabs, tabPanelProps } from '@bible/ui';
import { useStore } from '../../../hooks/useStore';
import { presentStore } from '../stores/presentStore';
import { presenterIsLive, presenterSend, presenterToggleBlank, usePresenterState } from './presenterSink';
import { clearWallHighlights, revealNextHighlight } from './control/HighlightChips';
import { planTarget, resolvePresenterKey } from './control/presenterKeys';
import { PresentHelp } from '../study/PresentHelp';
import { PresentPreview } from '../study/PresentPreview';
import { isTyping } from '../study/usePresenterShortcuts';
import { describeItem, usePresenter } from '../study/usePresenter';
import { useCommandHotkey } from '../lib/command';
import type { PresentItem, PresentState } from '../lib/protocol';
import { ControlPane } from './control/ControlPane';
import {
  controlFractionFromDrag, EMPTY_PREFS, fit16x9, layoutForWidth, loadPrefs, notesFractionFor,
  notesFractionFromDrag, rightRows, savePrefs, type LayoutPrefs,
} from './layoutPrefs';
import { presentBoot } from '../binding';
import { ItemDialog } from './items/ItemDialog';
import { itemDialogStore } from './items/itemDialogStore';
import { NotesPane } from './notes/NotesPane';
import { notesStore } from './notes/notesStore';
import { ServiceMenu } from './notes/services/ServiceMenu';
import { PhoneLayout } from './PhoneLayout';
import { backToStudy, isAppActive } from '../../../host/appHost';
import { AppSwitchSlot } from '../../../host/AppSwitchSlot';
import { useIsActiveApp } from '../../../host/useIsActiveApp';
import { Splitter } from './Splitter';
import { DisplaysTab } from './session/DisplaysTab';
import { SettingsTab } from './session/SettingsTab';
import { ensureControllerSession } from './session/ensureSession';
import { linkOutcomeText } from './session/linkMessages';
import { linkScreenWithRetry } from './session/linkWithRetry';
import { useSameBrowserNotice } from './session/sameBrowser';
import { deviceRoleStore, SCREEN_PATH, setDeviceRole } from './setup/deviceRole';
import { RoleChooser } from './setup/RoleChooser';
import './setup/setup.css';
import './PresenterApp.css';
// Strip, panel and reader styles: with this chunk too, so it never renders before module.ts loads them.
import '../present.scss';

const SPLITTER_PX = 6;
const NUDGE = 0.02;

type RightTab = 'control' | 'displays' | 'settings';
const RIGHT_TAB_KEY = 'present-right-tab';
const TAB_PREFIX = 'present-right';

/** The tab this device had open; the first time on a device it is Displays (where the setup is). */
function loadRightTab(): RightTab {
  try {
    const stored = localStorage.getItem(RIGHT_TAB_KEY);
    if (stored === 'control' || stored === 'displays' || stored === 'settings') return stored;
  } catch { /* not remembered */ }
  return 'displays';
}

/**
 * The Presenter: a full page under a slim app bar, the app host's `present` app
 * (`#/@present`). Notes fill the
 * left column; Control and Preview share the right, with both splitters
 * draggable and remembered per device. It takes no props and reads only its own
 * stores, so moving it into the app host later is a registration.
 *
 * The right column is Control | Displays | Settings tabs over the Preview
 * (50/50 by default). A device first picks its role (`RoleChooser`). There is no "go live" step, but the
 * session is not started just because the Presenter opened: it starts (or a
 * saved one is restored) when the Displays tab opens, a pair code is linked, or
 * a screen in this browser waits. Until then everything runs on the local
 * session and the preview.
 *
 * Plug-in points:
 *  - `NotesPane` (notes/NotesPane.tsx) is the whole Notes column.
 *  - `ControlPane` (control/ControlPane.tsx) is the Control tab.
 *  - `onAddToNotes` below is what the pickers and search results call; it inserts into `notesStore`.
 */
export function PresenterApp() {
  const { t } = useTranslation();
  const view = usePresenter();
  const presenterState = usePresenterState();
  const session = useStore(presentStore, () => presentStore.session);

  const [width, setWidth] = useState(() => window.innerWidth);
  const [prefs, setPrefs] = useState<LayoutPrefs>(loadPrefs);
  const [helpOpen, setHelpOpen] = useState(false);
  const role = useStore(deviceRoleStore, () => deviceRoleStore.role);
  const dialogTarget = useStore(itemDialogStore, () => itemDialogStore.target);
  const [tab, setTab] = useState<RightTab>(loadRightTab);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const sameBrowserLinked = useSameBrowserNotice(role === 'controller');
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const gridRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const [right, setRight] = useState({ w: 0, h: 0 });

  // Re-render when the notes' current service changes (the app bar shows its menu).
  const [, setNotesTick] = useState(0);
  useEffect(() => notesStore.subscribe(() => setNotesTick(n => n + 1)), []);
  // Kept alive behind Study: its global keys (and the `?` help) belong to the active app only.
  const active = useIsActiveApp('present');
  useCommandHotkey({ enabled: active });

  // The pickers and command search results call this to put an item into the notes.
  const onAddToNotes = (item: PresentItem, label?: string): void => {
    notesStore.addItem(item, label ?? describeItem(item, item.kind === 'passage' ? item.verseStart ?? 0 : 0) ?? t('present.untitledItem'));
  };

  const layout = layoutForWidth(width);

  const selectTab = (next: string): void => {
    setTab(next as RightTab);
    try { localStorage.setItem(RIGHT_TAB_KEY, next); } catch { /* not remembered */ }
  };

  // Boot hand-offs, once. A pairing code from a scanned screen QR (`/present/p/<code>`) makes
  // this device a controller, starts the session and links that screen. A control link
  // (`presentBoot.adopted`) also makes it a controller: such a device has no role yet and
  // must not be shown the role chooser. Nothing else starts a session here (see the header).
  useEffect(() => {
    const code = presentBoot.pairCode;
    if (presentBoot.adopted && deviceRoleStore.role !== 'controller') setDeviceRole('controller');
    if (!code) return;
    presentBoot.pairCode = null;
    setDeviceRole('controller');
    void (async () => {
      await ensureControllerSession();
      const outcome = await linkScreenWithRetry(code);
      setNotice({ ok: outcome === 'ok', text: linkOutcomeText(t, outcome) });
    })();
  }, []);

  useEffect(() => {
    const onResize = (): void => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // The Presenter's keys (see `presenterKeys.ts`): `?` help, `H` / `X` note
  // highlights, `N` / `Shift+N` plan items, and before going live the clicker
  // keys against the local session. None fire while typing (the notes editor,
  // the command box, the pickers). Once live, the headless `PresenterKeys`
  // (mounted by the app shell) answers the clicker keys.
  const stateRef = useRef<PresentState | null>(null);
  stateRef.current = presenterState;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!isAppActive('present') || isTyping(event.target) || event.defaultPrevented) return;
      const action = resolvePresenterKey(event, {
        live: presenterIsLive(),
        acceptClickerKeys: presentStore.acceptClickerKeys,
        hasLive: Boolean(stateRef.current?.live),
      });
      if (!action) return;
      event.preventDefault();
      switch (action.type) {
        case 'help': setHelpOpen(true); break;
        case 'revealHighlight': revealNextHighlight(); break;
        case 'clearHighlights': clearWallHighlights(); break;
        case 'planItem': {
          const id = planTarget(notesStore.planItems.filter(p => p.item).map(p => p.id), notesStore.livePlanItemId, action.direction);
          if (id) notesStore.showPlanItem(id);
          break;
        }
        case 'step': presenterSend({ type: action.direction }); break;
        case 'toggleBlank': presenterToggleBlank(); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The right column's size drives the Control / Preview rows.
  useEffect(() => {
    const el = rightRef.current;
    if (!el) return;
    const measure = (): void => setRight({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [layout === 'phone', role === null]);

  const update = (next: LayoutPrefs, persist: boolean): void => {
    setPrefs(next);
    prefsRef.current = next;
    if (persist) savePrefs(next);
  };

  const dragColumns = (clientX: number): void => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return;
    update({ ...prefsRef.current, notesFraction: notesFractionFromDrag(clientX - rect.left, rect.width) }, false);
  };
  const dragRows = (_x: number, clientY: number): void => {
    const rect = rightRef.current?.getBoundingClientRect();
    if (!rect) return;
    update({ ...prefsRef.current, controlFraction: controlFractionFromDrag(clientY - rect.top, rect.height) }, false);
  };
  const nudgeColumns = (direction: -1 | 1): void => {
    const current = notesFractionFor(width, prefsRef.current);
    update({ ...prefsRef.current, notesFraction: notesFractionFromDrag((current + direction * NUDGE) * 1000, 1000) }, true);
  };
  const nudgeRows = (direction: -1 | 1): void => {
    const rows = rightRows(right.w, right.h - SPLITTER_PX, prefsRef.current.controlFraction);
    const fraction = rows.controlHeight / Math.max(1, right.h - SPLITTER_PX);
    update({ ...prefsRef.current, controlFraction: controlFractionFromDrag((fraction + direction * NUDGE) * 1000, 1000) }, true);
  };

  const rows = rightRows(right.w, right.h - SPLITTER_PX, prefs.controlFraction);
  const screen = fit16x9(right.w, rows.previewHeight);
  const notesFraction = notesFractionFor(width, prefs);
  const connected = view.connection === 'live';
  const sameBrowserText = sameBrowserLinked
    ? t('present.displays.sameBrowserLinked', { defaultValue: 'A screen in this browser was linked' })
    : null;
  const shownNotice = notice ?? (sameBrowserText ? { ok: true, text: sameBrowserText } : null);
  const resetLayout = (): void => update(EMPTY_PREFS, true);

  const tabs = [
    { id: 'control', label: t('present.app.control') },
    { id: 'displays', label: t('present.displays.tab', { defaultValue: 'Displays' }) },
    { id: 'settings', label: t('present.settings.tab', { defaultValue: 'Settings' }) },
  ];

  return (
    <div class="presenter-app" data-layout={layout}>
      <header class="pz-appbar">
        <button type="button" class="pz-appbar__back" onClick={() => { void backToStudy(); }} title={t('present.app.backTitle')}>
          <i class="fa-solid fa-chevron-left" aria-hidden="true" />
          {t('present.app.back')}
        </button>
        {role === 'controller' && (
          <ServiceMenu
            currentId={notesStore.currentServiceId}
            onSelect={s => void notesStore.openService(s.id)}
            onDeleted={id => void notesStore.onServiceDeleted(id)}
          />
        )}
        <span class="pz-appbar__spacer" />
        {role === 'controller' && layout !== 'phone' && session && (
          <button
            type="button"
            class={`pz-btn pz-screens-chip ${connected ? '' : 'pz-status__viewers--offline'}`}
            onClick={() => selectTab('displays')}
            title={t('present.viewersTooltip')}
          >
            <i class="fa-solid fa-tv" aria-hidden="true" />
            {t('present.viewersCount', { count: connected ? view.viewers : '…', defaultValue: 'Screens: {count}' })}
          </button>
        )}
        {/* Shows on the phone layout and when the wide-screen rail is off. */}
        <AppSwitchSlot className="pz-btn pz-btn--icon pz-appbar__switch" />
        <button
          type="button" class="pz-btn" onClick={() => setHelpOpen(true)}
          aria-haspopup="dialog" aria-expanded={helpOpen}
          title={t('present.help')}
        >
          <i class="fa-solid fa-circle-question" aria-hidden="true" />{' '}
          {t('present.helpButton', { defaultValue: 'Help' })}
        </button>
      </header>

      {role === 'viewer' && (
        <div class="pz-notice" role="status">
          <span class="pz-notice__text">
            {t('present.role.viewerNotice', { defaultValue: 'This device is set up as a screen.' })}
          </span>
          <button type="button" class="pz-btn pz-btn--primary" onClick={() => window.location.assign(SCREEN_PATH)}>
            {t('present.role.openScreen', { defaultValue: 'Open the screen' })}
          </button>
          <button type="button" class="pz-btn" onClick={() => setDeviceRole('controller')}>
            {t('present.role.useController', { defaultValue: 'Use as controller' })}
          </button>
        </div>
      )}
      {shownNotice && (
        <div class="pz-notice" role="status">
          <span class="pz-notice__text">{shownNotice.text}</span>
          {notice && (
            <button type="button" class="pz-btn pz-btn--icon" onClick={() => setNotice(null)} aria-label={t('common.close')}>
              <i class="fa-solid fa-xmark" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {role === 'viewer' ? null : role === null ? (
        <RoleChooser />
      ) : layout === 'phone' ? (
        <PhoneLayout onOpenHelp={() => setHelpOpen(true)} onAddToNotes={onAddToNotes} />
      ) : (
        <div
          class="pz-grid"
          ref={gridRef}
          style={{ gridTemplateColumns: `${notesFraction * 100}% ${SPLITTER_PX}px minmax(0, 1fr)` }}
        >
          <NotesPane />
          <Splitter
            orientation="vertical"
            label={t('present.app.resizeColumns')}
            onDrag={dragColumns}
            onDragEnd={() => savePrefs(prefsRef.current)}
            onNudge={nudgeColumns}
          />
          <div class="pz-right" ref={rightRef}>
            <div class="pz-right__control" style={{ height: `${rows.controlHeight}px` }}>
              <Tabs
                tabs={tabs}
                value={tab}
                onChange={selectTab}
                label={t('present.app.rightTabs', { defaultValue: 'Presentation panels' })}
                idPrefix={TAB_PREFIX}
                className="pz-right__tabs"
              />
              <div class="pz-right__panel" {...tabPanelProps(TAB_PREFIX, tab)}>
                {tab === 'control' && (
                  <ControlPane onOpenHelp={() => setHelpOpen(true)} onAddToNotes={onAddToNotes} />
                )}
                {tab === 'displays' && <DisplaysTab />}
                {tab === 'settings' && <SettingsTab onResetLayout={resetLayout} />}
              </div>
            </div>
            <Splitter
              orientation="horizontal"
              label={t('present.app.resizeRows')}
              onDrag={dragRows}
              onDragEnd={() => savePrefs(prefsRef.current)}
              onNudge={nudgeRows}
            />
            <section class="pz-pane pz-preview" aria-label={t('present.app.preview')} style={{ height: `${rows.previewHeight}px` }}>
              {/* Without a session the preview runs on the local, offline copy. */}
              <div class="pz-preview__screen" style={{ width: `${screen.width}px` }}>
                <PresentPreview
                  joinCode={session?.joinCode}
                  localState={session ? undefined : presenterState}
                  interactive
                  onIntent={presenterSend}
                />
              </div>
            </section>
          </div>
        </div>
      )}

      {dialogTarget && <ItemDialog target={dialogTarget} onClose={() => itemDialogStore.close()} />}
      <PresentHelp isOpen={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
