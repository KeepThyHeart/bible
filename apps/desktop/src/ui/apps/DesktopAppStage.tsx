import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppRail, AppStage } from '@bible/ui';
import { announce } from '../services/announcer';
import { shouldShowRail } from '@bible/core/browser';
import { useI18n } from '../contexts/useI18n';
import { translateWithDefault } from '../utils/translateWithDefault';
import { useExtensionUiStore } from '../extensions/extensionUiStore';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import PointerMenu from '../components/shared/PointerMenu';
import { useOverlayDismissal } from '../hooks/useOverlayDismissal';
import { useLayoutStore } from '../stores/useLayoutStore';
import { appHostStore, appRegistry, getAppView, prefetchApp } from './appHost';
import { AppFrame } from './AppHeader';
import { openChosenApp } from '../services/ensureBiblePane';
import { useNavItems, useRailMode } from './navPrefs';
import { useNarrowApps } from './DesktopAppSwitch';
import { resolveLabelRef, toNavEntries } from './navEntries';
import { setRailCollapsedFromControl } from './railVisibility';

/** Window event fired when the app on screen is about to be hidden, so body-level popups close. */
export const APP_WILL_HIDE_EVENT = 'app:will-hide';

/** Rail icon box in px at the default UI size; the buttons are sized in app-stage.css (task 0222). */
const RAIL_ICON_SIZE = 24;

/** Every app except the Bible gets the shared header (title + "Back to Bible"). */
const BoundView: React.FC<{ id: string }> = ({ id }) => {
  const { t, i18n } = useI18n();
  const View = getAppView(id);
  if (!View) return null;
  if (id === 'study') return <View />;
  const desc = appRegistry.get(id);
  const title = desc ? resolveLabelRef(desc.title, t, i18n) : id;
  return (
    <AppFrame title={title} icon={desc?.icon}>
      <View />
    </AppFrame>
  );
};

/**
 * `[AppRail?][stage]` as siblings inside App's `<main>` flex row. The rail is a
 * conditional sibling that precedes the stage, so toggling it never changes the
 * stage's parent or position: Study (dockview) is never remounted.
 */
export const DesktopAppStage: React.FC = () => {
  const { t, i18n } = useI18n();
  const snap = useSyncExternalStore(appHostStore.subscribe, appHostStore.getSnapshot);
  const railItems = useNavItems('rail');
  const mode = useRailMode();
  const narrow = useNarrowApps();
  const collapsed = usePreferencesStore((s) => s.appRailCollapsed);
  const showRail = !narrow && !collapsed && shouldShowRail(mode, railItems.length);
  const showLabels = usePreferencesStore((s) => s.appRailLabels);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuTrigger = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(null);
    const el = menuTrigger.current;
    menuTrigger.current = null;
    if (el?.isConnected) el.focus(); // back to where the menu was opened from
  }, []);
  useOverlayDismissal(menu !== null, closeMenu);
  const stageRef = useRef<HTMLDivElement>(null);
  const lastFocus = useRef(new Map<string, HTMLElement>());
  const prevActive = useRef<string | null>(null);
  const { activeId, pendingId, mounted } = snap;

  // Remember the last focused element per app.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onFocusIn = (e: FocusEvent): void => {
      const target = e.target as HTMLElement | null;
      const id = target?.closest<HTMLElement>('[data-app]')?.dataset.app;
      if (id && target) lastFocus.current.set(id, target);
    };
    stage.addEventListener('focusin', onFocusIn);
    return () => stage.removeEventListener('focusin', onFocusIn);
  }, []);

  // On an app switch: close body-level popups of the app being left, then move focus into the new one.
  useEffect(() => {
    const prev = prevActive.current;
    prevActive.current = activeId;
    if (!activeId || prev === activeId) return;
    if (prev === null) return; // the boot activation never steals focus
    useExtensionUiStore.getState().hideVersePopup(); // allow-getstate: effect - imperative popup close
    window.dispatchEvent(new Event(APP_WILL_HIDE_EVENT));
    const desc = railItems.find((i) => i.id === activeId);
    announce(
      t('apps.stage.announce', {
        app: desc ? resolveLabelRef(desc.title, t, i18n) : activeId,
      }),
    );
    const raf = requestAnimationFrame(() => {
      const remembered = lastFocus.current.get(activeId);
      if (remembered?.isConnected) {
        remembered.focus();
        return;
      }
      const wrapper = stageRef.current?.querySelector<HTMLElement>(`[data-app="${CSS.escape(activeId)}"]`);
      const heading = wrapper?.querySelector<HTMLElement>('h1[tabindex="-1"]');
      if (heading) {
        heading.focus();
        return;
      }
      if (activeId === 'study') {
        useLayoutStore.getState().dockviewApi?.activePanel?.api.setActive(); // allow-getstate: effect - imperative dockview access
      }
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const entries = toNavEntries(railItems, t, i18n, undefined, RAIL_ICON_SIZE);
  const hideLabel = translateWithDefault(t, 'apps.rail.hide', 'Hide app rail');
  return (
    <>
      {showRail && (
        <AppRail
          orientation="vertical"
          items={entries}
          activeId={activeId}
          onSelect={(id) => openChosenApp(id)}
          onPrefetch={prefetchApp}
          labels={{ railLabel: translateWithDefault(t, 'apps.rail.label', 'Apps') }}
          className="app-rail"
          showLabels={showLabels}
          footer={(
            <button
              type="button"
              className="app-rail__hide"
              title={hideLabel}
              aria-label={hideLabel}
              onClick={() => setRailCollapsedFromControl(true)}
            >
              <svg
                className="rtl-mirror"
                width="1.125rem"
                height="1.125rem"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="m11 17-5-5 5-5M18 17l-5-5 5-5" />
              </svg>
            </button>
          )}
          onContextMenu={(e) => { e.preventDefault(); menuTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setMenu({ x: e.clientX, y: e.clientY }); }}
        />
      )}
      {showRail && menu && (
        <PointerMenu
          x={menu.x}
          y={menu.y}
          role="menu"
          style={{
            minWidth: '180px',
            backgroundColor: 'var(--theme-bg-primary)',
            border: '1px solid var(--theme-border-primary)',
            borderRadius: '6px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            padding: '4px 0',
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => { if (e.key === 'Escape') closeMenu(); }}
        >
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={showLabels}
            autoFocus
            className="w-full text-start px-3 py-1 bg-transparent border-0 cursor-pointer"
            style={{ color: 'var(--theme-text-primary)' }}
            onClick={() => { usePreferencesStore.getState().setAppRailLabels(!showLabels); closeMenu(); }} // allow-getstate: event handler
          >
            <span aria-hidden="true">{showLabels ? '\u2713 ' : '\u2003'}</span>
            {translateWithDefault(t, 'apps.rail.showLabels', 'Show labels')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="w-full text-start px-3 py-1 bg-transparent border-0 cursor-pointer"
            style={{ color: 'var(--theme-text-primary)' }}
            onClick={() => { closeMenu(); setRailCollapsedFromControl(true); }}
          >
            <span aria-hidden="true">{'\u2003'}</span>
            {hideLabel}
          </button>
        </PointerMenu>
      )}
      <div key="stage" className="app-stage relative flex-1 min-w-0 min-h-0" ref={stageRef}>
        <AppStage
          apps={mounted.map((id) => ({ id, active: id === activeId, view: <BoundView id={id} /> }))}
          pendingId={pendingId}
          fallback={null}
        />
      </div>
    </>
  );
};

export default DesktopAppStage;
