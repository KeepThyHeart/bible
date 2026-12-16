import React from 'react';
import { useI18n } from '../../contexts/useI18n';
import { DEFAULT_TYPOGRAPHY, usePreferencesStore } from '../../stores/usePreferencesStore';
import type { ReadingLayout, ReadingParagraphStyle } from '../../stores/usePreferencesStore';
import { useReadingControlsStore } from '../../stores/useReadingControlsStore';
import { useLayoutStore } from '../../stores/useLayoutStore';

/**
 * Reading mode's own options, in the same collapsible strip above the text
 * that Study mode has (`study/StudyControls.tsx`): layout, paragraph
 * separation, verse numbers, and whether
 * Reading mode hides the study pane.
 *
 * They are global preferences (Preferences > Typography > Reading layout holds
 * the same settings), so every Reading pane follows them; only whether the
 * strip is open is remembered separately (`useReadingControlsStore`).
 *
 * The strip only shows in Reading mode, so ticking "Hide the study pane" here
 * hides it right away, and unticking brings back what Reading mode hid.
 */
const ReadingControls: React.FC<{ panelId: string }> = ({ panelId }) => {
  const { t } = useI18n();
  const open = useReadingControlsStore((s) => s.open);
  const toggle = useReadingControlsStore((s) => s.toggle);
  const typography = usePreferencesStore((s) => s.typography);
  const setTypography = usePreferencesStore((s) => s.setTypography);
  const collapseStudySideForReading = useLayoutStore((s) => s.collapseStudySideForReading);
  const restoreStudySideAfterReading = useLayoutStore((s) => s.restoreStudySideAfterReading);
  const idBase = React.useId();

  const setHidesStudyPane = (hide: boolean) => {
    setTypography({ readingHidesStudyPane: hide });
    if (hide) collapseStudySideForReading(panelId);
    else restoreStudySideAfterReading();
  };

  // Puts back only this strip's settings (Preferences > Typography's Reset
  // covers fonts and sizes too), and hides the study pane again if that comes
  // back on.
  const resetToDefaults = () => {
    const { readingLayout, readingParagraphStyle, readingVerseNumbers, readingHidesStudyPane } = DEFAULT_TYPOGRAPHY;
    setTypography({ readingLayout, readingParagraphStyle, readingVerseNumbers });
    if (typography.readingHidesStudyPane !== readingHidesStudyPane) setHidesStudyPane(readingHidesStudyPane);
  };

  const radio = <T extends string>(name: string, value: T, current: T, label: string, onPick: (v: T) => void) => (
    <label className="flex items-center gap-2 cursor-pointer">
      <input
        type="radio"
        name={`${idBase}-${name}`}
        value={value}
        checked={current === value}
        onChange={() => onPick(value)}
        className="w-4 h-4 text-accent-strong border-border-secondary focus:ring-accent"
        data-testid={`reading-${name}-${value}`}
      />
      <span className="text-sm text-text-primary">{label}</span>
    </label>
  );

  return (
    <section
      className={`bg-surface-secondary border border-border-secondary rounded-lg ${open ? 'p-4' : 'px-3 py-1.5'} mb-4`}
      data-testid="reading-controls"
      aria-labelledby={`${idBase}-heading`}
    >
      <h3 id={`${idBase}-heading`} className="m-0">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={`${idBase}-body`}
          data-testid="reading-controls-toggle"
          className="flex w-full items-center gap-2 text-start text-sm font-semibold text-text-primary uppercase tracking-wide cursor-pointer"
        >
          <svg
            className={`w-3 h-3 flex-shrink-0 transition-transform ${open ? 'rotate-90' : 'rtl-mirror'}`}
            aria-hidden="true"
            focusable="false"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M9 5l7 7-7 7" />
          </svg>
          {t('readingControls.heading')}
        </button>
      </h3>

      <div id={`${idBase}-body`} hidden={!open}>
        {open && (
          <div className="grid gap-x-8 gap-y-4 mt-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(14rem, 1fr))' }}>
            <fieldset className="space-y-1">
              <legend className="text-xs font-medium mb-1 text-text-secondary">{t('readingControls.layoutLegend')}</legend>
              {radio<ReadingLayout>('layout', 'prose', typography.readingLayout, t('preferencesDialog.readingLayoutProse'),
                (v) => setTypography({ readingLayout: v }))}
              {radio<ReadingLayout>('layout', 'verses', typography.readingLayout, t('preferencesDialog.readingLayoutVerses'),
                (v) => setTypography({ readingLayout: v }))}
            </fieldset>

            <fieldset className="space-y-1">
              <legend className="text-xs font-medium mb-1 text-text-secondary">{t('readingControls.paragraphStyleLegend')}</legend>
              {radio<ReadingParagraphStyle>('paragraph-style', 'space', typography.readingParagraphStyle,
                t('preferencesDialog.readingParagraphStyleSpace'), (v) => setTypography({ readingParagraphStyle: v }))}
              {radio<ReadingParagraphStyle>('paragraph-style', 'indent', typography.readingParagraphStyle,
                t('preferencesDialog.readingParagraphStyleIndent'), (v) => setTypography({ readingParagraphStyle: v }))}
            </fieldset>

            <div className="space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typography.readingVerseNumbers}
                  onChange={(e) => setTypography({ readingVerseNumbers: e.target.checked })}
                  className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
                  data-testid="reading-verse-numbers"
                />
                <span className="text-sm text-text-primary">{t('readingControls.showVerseNumbers')}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typography.readingHidesStudyPane}
                  onChange={(e) => setHidesStudyPane(e.target.checked)}
                  className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
                  data-testid="reading-hides-study-pane"
                />
                <span className="text-sm text-text-primary">{t('readingControls.hideStudyPane')}</span>
              </label>
            </div>

            <div>
              <button
                type="button"
                onClick={resetToDefaults}
                className="text-xs text-accent-strong underline hover:no-underline cursor-pointer"
                data-testid="reading-controls-reset"
              >
                {t('preferencesDialog.resetToDefaults')}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default ReadingControls;
