import React from 'react';
import { useI18n } from '../../contexts/useI18n';
import { StudyModeOptions } from '../../stores/useBibleStore';
import { useStudyControlsStore } from '../../stores/useStudyControlsStore';

interface StudyControlsProps {
  options: StudyModeOptions;
  hasInterlinearData: boolean;
  interlinearCheckComplete?: boolean;
  onOptionsChange: (options: Partial<StudyModeOptions>) => void;
}

/**
 * Control panel for Study Mode features
 * Allows toggling footnotes, cross-references, interlinear, etc.
 *
 * Collapsed to a single disclosure button until the reader opens it (the
 * state is shared by every Study pane and remembered - see
 * `useStudyControlsStore`), so the options are one click away but not in the
 * way of the text.
 */
const StudyControls: React.FC<StudyControlsProps> = ({
  options,
  hasInterlinearData,
  interlinearCheckComplete = true,
  onOptionsChange
}) => {
  const { t } = useI18n();
  const open = useStudyControlsStore((state) => state.open);
  const toggle = useStudyControlsStore((state) => state.toggle);
  return (
    <section
      className={`bg-surface-secondary border border-border-secondary rounded-lg ${open ? 'p-4' : 'px-3 py-1.5'} mb-2`}
      data-testid="study-controls"
      aria-labelledby="study-controls-heading"
    >
      <h3 id="study-controls-heading" className="m-0">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls="study-controls-body"
          data-testid="study-controls-toggle"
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
          {t('studyControls.heading')}
        </button>
      </h3>

      <div id="study-controls-body" hidden={!open}>
      {open && (<>
      <div className="space-y-2 mt-3">
        {/* Footnotes toggle */}
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={options.showFootnotes}
            onChange={(e) => onOptionsChange({ showFootnotes: e.target.checked })}
            className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
          />
          <span className="text-sm text-text-primary">{t('studyControls.showFootnotes')}</span>
        </label>

        {/* Cross-references toggle */}
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={options.showCrossReferences}
            onChange={(e) => onOptionsChange({ showCrossReferences: e.target.checked })}
            className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
          />
          <span className="text-sm text-text-primary">{t('studyControls.showCrossRefs')}</span>
        </label>

        {/* User cross-references toggle (only if main cross-refs enabled) */}
        {options.showCrossReferences && (
          <label className="flex items-center gap-2 cursor-pointer ms-6">
            <input
              type="checkbox"
              checked={options.showUserCrossRefs}
              onChange={(e) => onOptionsChange({ showUserCrossRefs: e.target.checked })}
              className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
            />
            <span className="text-sm text-text-secondary">{t('studyControls.includeUserCrossRefs')}</span>
          </label>
        )}

        {/* Commentary links toggle.
            Study mode puts a "Commentaries:" row of module links under every
            verse that has one. That is the point of Study mode for some
            readers and clutter for others, so it is a switch rather than a
            constant - and it lives here, with the rest of the per-passage
            display options, not in global preferences. */}
        <label className="flex items-center gap-2 cursor-pointer" data-testid="commentary-links-toggle">
          <input
            type="checkbox"
            checked={options.showCommentaryLinks}
            onChange={(e) => onOptionsChange({ showCommentaryLinks: e.target.checked })}
            className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
            data-testid="commentary-links-checkbox"
          />
          <span className="text-sm text-text-primary">
            {t('studyControls.showCommentaryLinks')}
          </span>
        </label>

        {/* Interlinear toggle (only if module has interlinear data) */}
        {hasInterlinearData && (
          <>
            <label className="flex items-center gap-2 cursor-pointer" data-testid="interlinear-toggle">
              <input
                type="checkbox"
                checked={options.showInterlinear}
                onChange={(e) => onOptionsChange({ showInterlinear: e.target.checked })}
                className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
                data-testid="interlinear-checkbox"
              />
              <span className="text-sm text-text-primary">{t('studyControls.showInterlinear')}</span>
            </label>

            {/* Interlinear layout options (only if interlinear enabled) */}
            {options.showInterlinear && (
              /* fieldset/legend is the native way to name a radio group -
                 no ARIA needed, and it survives every AT. */
              <fieldset className="ms-6 space-y-1">
                <legend className="sr-only">
                  {t('studyControls.interlinearLayoutLegend')}
                </legend>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="interlinearLayout"
                    value="inline"
                    checked={options.interlinearLayout === 'inline'}
                    onChange={() => onOptionsChange({ interlinearLayout: 'inline' })}
                    className="w-4 h-4 text-accent-strong border-border-secondary focus:ring-accent"
                  />
                  <span className="text-sm text-text-secondary">{t('studyControls.inlineLayout')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="interlinearLayout"
                    value="stacked"
                    checked={options.interlinearLayout === 'stacked'}
                    onChange={() => onOptionsChange({ interlinearLayout: 'stacked' })}
                    className="w-4 h-4 text-accent-strong border-border-secondary focus:ring-accent"
                  />
                  <span className="text-sm text-text-secondary">{t('studyControls.stackedLayout')}</span>
                </label>
              </fieldset>
            )}

            {/* The Strong's-number row. Off by default: the original-language
                word is itself the Strong's link. */}
            {options.showInterlinear && (
              <label className="flex items-center gap-2 cursor-pointer ms-6" data-testid="strongs-numbers-toggle">
                <input
                  type="checkbox"
                  checked={options.showStrongsNumbers}
                  onChange={(e) => onOptionsChange({ showStrongsNumbers: e.target.checked })}
                  className="w-4 h-4 text-accent-strong border-border-secondary rounded focus:ring-accent"
                  data-testid="strongs-numbers-checkbox"
                />
                <span className="text-sm text-text-secondary">{t('studyControls.showStrongsNumbers')}</span>
              </label>
            )}
          </>
        )}
      </div>

      {/* Info message about interlinear data status */}
      {!hasInterlinearData && !interlinearCheckComplete && (
        <p className="text-xs text-text-secondary mt-3 italic">
          {t('studyControls.interlinearLoading')}
        </p>
      )}
      {!hasInterlinearData && interlinearCheckComplete && (
        <p className="text-xs text-text-secondary mt-3 italic">
          {t('studyControls.interlinearUnavailable')}
        </p>
      )}
      </>)}
      </div>
    </section>
  );
};

export default StudyControls;
