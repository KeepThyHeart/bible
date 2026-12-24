/**
 * The one header every app except the Bible shares (task 0286 round 2): the app's title (the h1 the
 * stage focuses when the app opens) and a "Back to Bible" button, always in the same place. An app
 * can add its own buttons through `AppHeaderActions` (portaled into the header's action slot).
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../contexts/useI18n';
import { translateWithDefault } from '../utils/translateWithDefault';
import { openBible } from '../services/ensureBiblePane';
import { AppIconGlyph } from './AppIconGlyph';
import type { AppIcon } from '@bible/core/browser';

interface SlotValue {
  actions: HTMLElement | null;
  meta: HTMLElement | null;
}
const SlotContext = React.createContext<SlotValue>({ actions: null, meta: null });

/** Put app-specific buttons in the shared header, before "Back to Bible". Renders nothing outside an AppFrame. */
export const AppHeaderActions: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { actions } = React.useContext(SlotContext);
  return actions ? createPortal(children, actions) : null;
};

/** Put small text next to the title (for example "by Acme"). */
export const AppHeaderMeta: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { meta } = React.useContext(SlotContext);
  return meta ? createPortal(children, meta) : null;
};

export const AppHeader: React.FC<{
  title: string;
  icon?: AppIcon | undefined;
  setActionsSlot?: (el: HTMLElement | null) => void;
  setMetaSlot?: (el: HTMLElement | null) => void;
}> = ({ title, icon, setActionsSlot, setMetaSlot }) => {
  const { t } = useI18n();
  const label = translateWithDefault(t, 'apps.backToBible', 'Back to Bible');
  return (
    <header className="app-header" data-testid="app-header">
      {icon ? (
        <span className="app-header__icon" aria-hidden="true">
          <AppIconGlyph icon={icon} size={20} />
        </span>
      ) : null}
      <h1 tabIndex={-1} className="app-header__title">{title}</h1>
      <span className="app-header__meta" ref={setMetaSlot} />
      <span className="app-header__actions" ref={setActionsSlot} />
      <button type="button" className="app-header__back" data-testid="app-back-to-bible" onClick={() => void openBible()}>
        <AppIconGlyph icon={{ kind: 'builtin', name: 'book-open' }} size={18} />
        <span>{label}</span>
      </button>
    </header>
  );
};

/** Header + the app's view. The view's `AppHeaderActions`/`AppHeaderMeta` land in the header. */
export const AppFrame: React.FC<{ title: string; icon?: AppIcon | undefined; children: React.ReactNode }> = ({ title, icon, children }) => {
  const [actions, setActions] = React.useState<HTMLElement | null>(null);
  const [meta, setMeta] = React.useState<HTMLElement | null>(null);
  const value = React.useMemo(() => ({ actions, meta }), [actions, meta]);
  return (
    <SlotContext.Provider value={value}>
      <div className="app-frame">
        <AppHeader title={title} icon={icon} setActionsSlot={setActions} setMetaSlot={setMeta} />
        <div className="app-frame__body">{children}</div>
      </div>
    </SlotContext.Provider>
  );
};
