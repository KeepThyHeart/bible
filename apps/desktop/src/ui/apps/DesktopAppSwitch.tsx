import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppBadge, AppSheet, AppSwitchButton, AppTag, Popover, aggregateBadge } from '@bible/ui';
import { shouldShowRail } from '@bible/core/browser';
import { useI18n } from '../contexts/useI18n';
import { translateWithDefault } from '../utils/translateWithDefault';
import { appHostStore, prefetchApp } from './appHost';
import { openChosenApp } from '../services/ensureBiblePane';
import { useNavItems, useRailMode } from './navPrefs';
import { toNavEntries } from './navEntries';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { AppIconGlyph } from './AppIconGlyph';
import { APP_SWITCH_CLASS, setRailCollapsedFromControl } from './railVisibility';

/** Below this width (CSS px, so UI zoom counts) the rail folds into the header's app-switch button. */
export const NARROW_APPS_QUERY = '(max-width: 599px)';

/** True while the window is narrower than 600 CSS px. */
export function useNarrowApps(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_APPS_QUERY).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(NARROW_APPS_QUERY);
    const on = (): void => setNarrow(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

/** Whether the app rail is on screen: not hidden by choice, by a narrow window or by the switcher setting. */
export function useRailVisible(): boolean {
  const narrow = useNarrowApps();
  const collapsed = usePreferencesStore((s) => s.appRailCollapsed);
  const wanted = shouldShowRail(useRailMode(), useNavItems('rail').length);
  return !narrow && !collapsed && wanted;
}

/**
 * The header's app button, standing in for the rail while the rail is hidden by choice or the
 * window is narrow (task 0222 R3-12). It opens the app list: a dropdown with a "Show app rail" row,
 * or a bottom sheet in a narrow window, where the rail cannot be shown. Renders nothing while the
 * rail is on screen or when the switcher would not show a rail at all.
 */
export const DesktopAppSwitch: React.FC = () => {
  const { t, i18n } = useI18n();
  const narrow = useNarrowApps();
  const collapsed = usePreferencesStore((s) => s.appRailCollapsed);
  const items = useNavItems('rail');
  const mode = useRailMode();
  const { activeId } = useSyncExternalStore(appHostStore.subscribe, appHostStore.getSnapshot);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLSpanElement>(null);
  const visible = (narrow || collapsed) && shouldShowRail(mode, items.length);
  // The rail can come back from the View menu while the list is open: do not reopen it next time.
  useEffect(() => { if (!visible) setOpen(false); }, [visible]);

  if (!visible) return null;
  const entries = toNavEntries(items, t, i18n);
  const listTitle = translateWithDefault(t, 'apps.rail.label', 'Apps');
  const close = (): void => setOpen(false);
  return (
    <>
      <span ref={buttonRef} className="app-switch-slot">
        <AppSwitchButton
          className={APP_SWITCH_CLASS}
          title={translateWithDefault(t, 'apps.switcher.open', 'Switch app')}
          icon={<AppIconGlyph icon={{ kind: 'builtin', name: 'grid' }} />}
          badge={aggregateBadge(entries, activeId)}
          expanded={open}
          onClick={() => { setOpen(!open); if (!open) for (const e of entries) prefetchApp(e.id); }}
        />
      </span>
      {narrow ? (
        <AppSheet
          open={open}
          onClose={close}
          items={entries}
          activeId={activeId}
          onSelect={(id) => openChosenApp(id)}
          title={listTitle}
          labels={{ close: translateWithDefault(t, 'apps.sheet.close', 'Close') }}
        />
      ) : (
        <Popover
          open={open}
          anchor={open ? buttonRef.current?.getBoundingClientRect() ?? null : null}
          onClose={close}
          insideRefs={[buttonRef]}
          width={260}
          estimatedHeight={(entries.length + 1) * 48 + 24}
          padding={8}
          label={listTitle}
          autoFocus
          className="app-switch-popover"
        >
          <ul className="kth-app-sheet__list">
            {entries.map((item) => {
              const active = item.id === activeId;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={active ? 'kth-app-sheet__row kth-app-sheet__row--active' : 'kth-app-sheet__row'}
                    data-app-id={item.id}
                    title={item.shortcutHint}
                    aria-current={active ? 'page' : undefined}
                    aria-busy={item.busy ? 'true' : undefined}
                    onClick={() => { close(); openChosenApp(item.id); }}
                  >
                    <span className="kth-app-sheet__icon" aria-hidden="true">{item.icon}</span>
                    <span className="kth-app-sheet__title">{item.title}</span>
                    {item.tag && <>{' '}<AppTag text={item.tag} /></>}
                    {item.badge && <AppBadge badge={item.badge} className="kth-app-sheet__badge" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="app-switch-popover__show">
            <button
              type="button"
              className="kth-app-sheet__row"
              onClick={() => { close(); setRailCollapsedFromControl(false); }}
            >
              {translateWithDefault(t, 'apps.rail.show', 'Show app rail')}
            </button>
          </div>
        </Popover>
      )}
    </>
  );
};

export default DesktopAppSwitch;
