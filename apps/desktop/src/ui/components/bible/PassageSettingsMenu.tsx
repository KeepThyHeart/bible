import React from 'react';
import { useI18n } from '../../contexts/useI18n';
import { useOverlayDismissal } from '../../hooks/useOverlayDismissal';
import { paneFontRange, updatePaneText } from '../../hooks/useCtrlWheelBibleSize';
import { useTextSettingsStore } from '../../stores/useTextSettingsStore';
import { TextSizeChooser } from '../shared/TextSizeChooser';
import ToolbarPopover from './ToolbarPopover';

interface PassageSettingsMenuProps {
  /**
   * Which pane's text settings the gear opens - the `open-preferences-fonts`
   * detail. Defaults to the Bible pane, which is where this started.
   */
  paneKey?: 'bible' | 'dictionary' | 'book' | 'commentary';
  /** A toolbar cell with a gear (default), or a small bordered "Aa" button for a header strip. */
  appearance?: 'toolbar' | 'compact';
}

/** The gear the reading panes' toolbars use for their text settings. */
export const GearIcon: React.FC = () => (
  <svg className="w-4 h-4" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2}
      d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
    />
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
);

const stepButtonClass =
  'w-8 h-8 flex items-center justify-center rounded border border-border text-base hover:bg-background-hover disabled:opacity-40 disabled:cursor-not-allowed';

/**
 * A reading pane's text settings: a small panel with the text size (A− / size / A+), changed in
 * place while the text stays in view, and a link to the pane's full font settings in Preferences.
 *
 * It used to open Preferences directly, which left the panes other than the Bible with no quick
 * way to make their text larger or smaller. The size is written where the pane's size actually
 * comes from (`updatePaneText`), as the Bible pane's own panel (`BibleSettingsMenu`) does.
 *
 * `appearance="compact"` is the bordered "Aa" button of a header strip (the commentary passage
 * header) rather than a toolbar cell.
 */
const PassageSettingsMenu: React.FC<PassageSettingsMenuProps> = ({ paneKey = 'bible', appearance = 'toolbar' }) => {
  const { t, localizer } = useI18n();
  const [open, setOpen] = React.useState(false);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const firstControlRef = React.useRef<HTMLButtonElement>(null);
  const panelId = React.useId();
  const close = React.useCallback(() => setOpen(false), []);
  useOverlayDismissal(open, close);

  const size = Math.round(useTextSettingsStore(s => s.settings[paneKey].fontSize));
  const { min, max } = paneFontRange(paneKey);

  // Focus into the panel on open, and back to the button on close unless the reader moved it.
  React.useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => firstControlRef.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      const active = document.activeElement;
      if (!active || active === document.body) buttonRef.current?.focus();
    };
  }, [open]);

  const openTextSettings = () => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent('open-preferences-fonts', { detail: paneKey }));
  };

  const title = t('ui.commentaryPassageHeader.textSettings');

  return (
    <div className="relative flex items-stretch" ref={anchorRef}>
      {appearance === 'compact' ? (
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setOpen(o => !o)}
          onMouseDown={(e) => e.stopPropagation()}
          className="text-text-secondary hover:text-text-primary hover:bg-background-hover transition-colors font-semibold rounded"
          style={{ padding: '2px 8px', border: '1px solid var(--theme-border-primary)', fontSize: '0.8125rem' }}
          title={title}
          aria-label={title}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-testid="passage-settings"
        >
          <span aria-hidden="true">Aa</span>
        </button>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setOpen(o => !o)}
          // Keep the document-level dismissal from closing the panel a beat
          // before this button's own click would toggle it back open.
          onMouseDown={(e) => e.stopPropagation()}
          className="flex items-center px-2.5 text-text-secondary hover:bg-background-active transition-colors"
          style={{ borderInlineStart: '2px solid var(--theme-border-primary)', borderRadius: 0 }}
          title={title}
          aria-label={title}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-testid="passage-settings"
        >
          <GearIcon />
        </button>
      )}

      {open && (
        <ToolbarPopover
          anchorRef={anchorRef}
          align="end"
          minWidth={240}
          role="dialog"
          aria-label={title}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div id={panelId} className="px-3 py-2" data-testid="pane-text-settings-panel">
            <TextSizeChooser firstButtonRef={firstControlRef} />
            <div id={`${panelId}-size`} className="block text-xs font-medium mt-3 mb-1 text-text-secondary">
              {t('biblePane.settingsPanel.exactSize')}
            </div>
            <div className="flex items-center gap-2" role="group" aria-labelledby={`${panelId}-size`}>
              <button
                type="button"
                className={stepButtonClass}
                onClick={() => updatePaneText(paneKey, { fontSize: Math.max(min, size - 1) })}
                disabled={size <= min}
                aria-label={t('biblePane.settingsPanel.smallerText')}
                title={t('biblePane.settingsPanel.smallerText')}
                data-testid="pane-text-smaller"
              >
                <span aria-hidden="true">A−</span>
              </button>
              <output className="flex-1 text-center text-sm tabular-nums" aria-live="polite" data-testid="pane-text-size">
                {t('biblePane.settingsPanel.sizeValue', { size: localizer.formatNumber(size) })}
              </output>
              <button
                type="button"
                className={stepButtonClass}
                onClick={() => updatePaneText(paneKey, { fontSize: Math.min(max, size + 1) })}
                disabled={size >= max}
                aria-label={t('biblePane.settingsPanel.largerText')}
                title={t('biblePane.settingsPanel.largerText')}
                data-testid="pane-text-larger"
              >
                <span aria-hidden="true">A+</span>
              </button>
            </div>
          </div>
          <div className="border-t border-border mt-1 pt-1">
            <button
              type="button"
              onClick={openTextSettings}
              className="w-full text-start px-3 py-2 text-sm text-accent hover:bg-background-hover"
              data-testid="pane-text-all-settings"
            >
              {t('biblePane.settingsPanel.allSettings')}
            </button>
          </div>
        </ToolbarPopover>
      )}
    </div>
  );
};

export default PassageSettingsMenu;
