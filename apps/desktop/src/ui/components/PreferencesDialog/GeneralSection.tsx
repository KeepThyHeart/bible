/**
 * GeneralSection.tsx
 *
 * "General" tab of the Preferences dialog: UI language, scrollbar size and the
 * advanced pane manager switch. (The text scale and UI size sliders moved to the
 * Fonts tab - see TextScaleSettings.tsx.) Extracted from PreferencesDialog.tsx as
 * part of the 2026-04-14 desktop cleanup (item 2.1).
 *
 * The language picker is the app's ONLY entry point into `setLocale()`. It is
 * driven by `i18n.availableLocaleInfos`, i.e. by whichever locale folders
 * happen to be present - built-in ones plus anything a user dropped into
 * `<userData>/locales/` - passed through `selectableLocales()` below, which is
 * the single gate on which of the *shipped* catalogs are offered.
 */

import React from 'react';
import { useI18n } from '../../contexts/useI18n';
import { usePreferencesStore } from '../../stores/usePreferencesStore';
import type { LocaleMetadata } from '../../services/II18nService';
import { onRadioGroupKeyDown } from '../../utils/radioGroupKeys';
import { draftLocalesAllowed, isWithheldDraft } from '../../utils/draftLocales';

/**
 * True when a locale code is a real BCP-47 tag that assistive tech can act on.
 *
 * The catalog set includes `xx-pseudo`, a development pseudo-locale. Its
 * primary subtag is not a registered language, so it must never reach a `lang`
 * attribute.
 */
function isRealLocale(code: string): boolean {
  return !code.startsWith('xx');
}

/**
 * >> TO SHIP ANOTHER BUILT-IN LANGUAGE, PROMOTE ITS `meta.json` STATUS. <<
 *
 * Whether a BUILT-IN catalog is offered as a UI language is decided entirely
 * by its own `locale.status` (see `LocaleStatus` in `II18nService.ts`):
 *
 *  - `draft`    - withheld (and not restored from a saved choice; see
 *                 `utils/draftLocales.ts`). Machine-drafted and not yet reviewed enough to
 *                 offer at all; a user could switch the whole interface into
 *                 it and not be able to read it well enough to switch back.
 *  - `beta`     - offered, badged. Machine-drafted but complete and stable
 *                 enough to try, with an honest "beta" marker.
 *  - `complete` - offered, no badge. Reviewed by a native speaker.
 *
 * There is deliberately no separate allowlist to edit: change the locale's
 * `meta.json`, and both pickers - this section and
 * `onboarding/LanguageFirstRun.tsx`, which both go through
 * `selectableLocales()` - pick it up with no other code change.
 *
 * This does NOT gate user-supplied locales: a folder dropped into
 * `<userData>/locales/` is the user's own translation and stays reachable
 * (behind the draft/beta badge, like any other) with no code change, which is
 * the whole point of that mechanism.
 */
export function selectableLocales(
  infos: readonly LocaleMetadata[],
  activeLocale?: string,
): LocaleMetadata[] {
  const allowDrafts = draftLocalesAllowed();
  return infos.filter(
    (info) => info.code === activeLocale || allowDrafts || !isWithheldDraft(info),
  );
}

/**
 * One selectable language.
 *
 * `status !== 'complete'` MUST render a badge - "draft" or "beta" as
 * appropriate. Both are machine-drafted and unreviewed; the badge is the
 * app's only honest signal of that, and hiding it would imply a
 * native-speaker review that never happened. See locales/README.md.
 */
const LocaleOption: React.FC<{
  info: LocaleMetadata;
  selected: boolean;
  /** Roving tabindex: the group is one Tab stop. */
  tabStop: boolean;
  previewLabel: string;
  previewTooltip: string;
  onSelect: (code: string) => void;
}> = ({ info, selected, tabStop, previewLabel, previewTooltip, onSelect }) => (
  <button
    type="button"
    role="radio"
    aria-checked={selected}
    tabIndex={tabStop ? 0 : -1}
    /*
      Only tag real BCP-47 locales. `xx-pseudo` is a development pseudo-locale
      whose primary subtag is not a registered language, and announcing it as
      one makes a screen reader try to switch voices to a language that does
      not exist (WCAG 3.1.2 / axe `valid-lang`).
    */
    lang={isRealLocale(info.code) ? info.code : undefined}
    data-testid={`locale-option-${info.code}`}
    onClick={() => onSelect(info.code)}
    className="w-full flex items-center gap-3 px-3 py-2 rounded text-start transition-colors"
    style={{
      backgroundColor: selected ? 'var(--theme-accent-soft)' : 'transparent',
      border: `1px solid ${selected ? 'var(--theme-accent-primary)' : 'var(--theme-border-primary)'}`,
    }}
  >
    {/* <bdi> around the endonym: العربية must not reorder the row it sits in
        while the UI is still English, and "English" must not reorder the row
        once the UI is Arabic. Isolation (rather than dir="auto") keeps every
        row aligned to the same edge, so the list reads as a column. */}
    <span className="flex-1 min-w-0">
      <bdi
        className="block text-sm font-medium truncate"
        style={{ color: 'var(--theme-text-primary)' }}
      >
        {info.nativeName}
      </bdi>
      <bdi
        className="block text-xs truncate"
        style={{ color: 'var(--theme-text-secondary)' }}
      >
        {info.name} ({info.code})
      </bdi>
    </span>
    {info.status !== 'complete' && (
      <span
        data-testid={`locale-${info.status}-badge-${info.code}`}
        title={previewTooltip}
        className="flex-shrink-0 text-[0.625rem] font-semibold uppercase tracking-wide px-2 py-0.5 rounded"
        style={{
          backgroundColor: 'var(--theme-bg-tertiary)',
          color: 'var(--theme-text-secondary)',
          border: '1px solid var(--theme-border-primary)',
        }}
      >
        {previewLabel}
      </span>
    )}
    {selected && (
      /* aria-checked already carries this; the glyph is decoration. */
      <span aria-hidden="true" className="flex-shrink-0 text-sm" style={{ color: 'var(--theme-accent-primary)' }}>
        {'✓'}
      </span>
    )}
  </button>
);

export const GeneralSection: React.FC = () => {
  const { t, i18n, locale } = useI18n();
  const {
    advancedPaneManagerEnabled, setAdvancedPaneManagerEnabled,
    scrollbarSize, setScrollbarSize,
    referenceNumbering, setReferenceNumbering,
    linkRomanNumeralRefs, setLinkRomanNumeralRefs,
  } = usePreferencesStore();

  const localeInfos = selectableLocales(i18n.availableLocaleInfos, locale);
  const previewLabel = t('preferencesDialog.localePreviewBadge');
  const previewTooltip = t('preferencesDialog.localePreviewTooltip');

  // Collapsed by default: language is the one setting in this dialog that can
  // make every other setting unreadable, and this section is the first thing
  // in the first tab, so left expanded a stray click on a row would switch
  // the whole UI. A disclosure makes that a deliberate act.
  const [languageExpanded, setLanguageExpanded] = React.useState(false);

  // The endonym of the active locale, resolved from the UNFILTERED list so it
  // is still nameable if the user is on a locale that is no longer offered.
  const activeLocaleName =
    i18n.availableLocaleInfos.find((info) => info.code === locale)?.nativeName ?? locale;

  // The draft/beta footnotes only mean something when such a locale is
  // actually on offer; with English (or only `complete` locales) alone they
  // are noise. Draft takes priority over beta when a picker somehow has both
  // (a user-supplied draft alongside a built-in beta, say) since it is the
  // stronger caveat.
  const anyDraftListed = localeInfos.some((info) => info.status === 'draft');
  const anyBetaListed = localeInfos.some((info) => info.status === 'beta');

  return (
    <div className="space-y-8">
      {/* -- UI Language --------------------------------------------- */}
      {/*
        Same disclosure shape as PaneFontSettings.tsx (the dialog's only other
        collapsible): chevron rotated when open, mirrored under RTL, content
        mounted only while expanded. The header keeps naming the active
        language, so the disclosure hides the *choice*, never the state.
      */}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          border: '1px solid var(--theme-border-primary)',
          backgroundColor: languageExpanded ? 'var(--theme-surface-secondary)' : 'transparent',
        }}
      >
        <button
          type="button"
          onClick={() => setLanguageExpanded((expanded) => !expanded)}
          aria-expanded={languageExpanded}
          aria-controls="preferences-language-panel"
          data-testid="language-disclosure"
          className="w-full flex items-center justify-between gap-3 px-4 py-3 text-sm font-medium transition-colors"
          style={{ color: 'var(--theme-text-primary)' }}
          onMouseEnter={(e) => {
            if (!languageExpanded) {
              e.currentTarget.style.backgroundColor = 'var(--theme-bg-hover)';
            }
          }}
          onMouseLeave={(e) => {
            if (!languageExpanded) {
              e.currentTarget.style.backgroundColor = 'transparent';
            }
          }}
        >
          <span id="preferences-language-label" className="flex items-center gap-2 min-w-0">
            <svg
              className={`w-4 h-4 flex-shrink-0 transition-transform ${languageExpanded ? 'rotate-90' : ''} rtl-mirror`}
              aria-hidden="true"
              focusable="false"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
            </svg>
            {t('preferencesDialog.languageLabel')}
          </span>
          {/* <bdi> for the same reason as the rows below: an endonym in another
              script must not reorder the header it sits in. */}
          <bdi
            className="text-xs truncate"
            style={{ color: 'var(--theme-text-muted)' }}
            data-testid="language-current"
          >
            {activeLocaleName}
          </bdi>
        </button>

        {languageExpanded && (
          <div className="px-4 pb-4" id="preferences-language-panel">
            <p
              id="preferences-language-description"
              className="text-xs mb-3"
              style={{ color: 'var(--theme-text-secondary)' }}
            >
              {t('preferencesDialog.languageDescription')}
            </p>
            {/*
              The radiogroup is labelled by the disclosure header's own label
              span - a bare <label> would point at no control, since this is a
              radiogroup rather than a form field.
            */}
            <div
              role="radiogroup"
              aria-labelledby="preferences-language-label"
              aria-describedby="preferences-language-description"
              className="space-y-1.5 max-h-64 overflow-y-auto"
              data-testid="language-picker"
              onKeyDown={onRadioGroupKeyDown}
            >
              {localeInfos.map((info, index) => (
                <LocaleOption
                  key={info.code}
                  info={info}
                  selected={info.code === locale}
                  tabStop={info.code === locale || (index === 0 && !localeInfos.some((l) => l.code === locale))}
                  previewLabel={previewLabel}
                  previewTooltip={previewTooltip}
                  onSelect={(code) => { void i18n.setLocale(code); }}
                />
              ))}
            </div>
            <p className="text-xs mt-2" style={{ color: 'var(--theme-text-muted)' }}>
              {/* Every non-English language is one "Preview" state for 1.0, so the note explains that label. */}
              {anyDraftListed || anyBetaListed
                ? `${previewLabel}: ${previewTooltip}`
                : t('preferencesDialog.languageMoreComingNote')}
            </p>
          </div>
        )}
      </div>

      {/* Verse numbering: only meaningful when the interface is Russian (Synodal vs KJV numbers) */}
      {locale.split(/[-_]/)[0].toLowerCase() === 'ru' && (
        <div data-testid="reference-numbering">
          <label
            htmlFor="preferences-reference-numbering"
            className="block text-sm font-medium mb-1"
            style={{ color: 'var(--theme-text-primary)' }}
          >
            {t('preferencesDialog.referenceNumberingLabel')}
          </label>
          <p
            id="preferences-reference-numbering-description"
            className="text-xs mb-2"
            style={{ color: 'var(--theme-text-secondary)' }}
          >
            {t('preferencesDialog.referenceNumberingDescription')}
          </p>
          <select
            id="preferences-reference-numbering"
            aria-describedby="preferences-reference-numbering-description"
            value={referenceNumbering}
            onChange={(e) => setReferenceNumbering(e.target.value === 'kjv' ? 'kjv' : 'auto')}
            className="px-2 py-1 rounded text-sm"
            style={{
              color: 'var(--theme-text-primary)',
              border: '1px solid var(--theme-border-primary)'
            }}
          >
            <option value="auto">{t('preferencesDialog.referenceNumberingSynodal')}</option>
            <option value="kjv">{t('preferencesDialog.referenceNumberingKjv')}</option>
          </select>
        </div>
      )}

      {/* Scrollbar size */}
      <div>
        <label
          htmlFor="preferences-scrollbar-size"
          className="block text-sm font-medium mb-1"
          style={{ color: 'var(--theme-text-primary)' }}
        >
          {t('preferencesDialog.scrollbarSizeLabel')}
        </label>
        <p
          id="preferences-scrollbar-size-description"
          className="text-xs mb-2"
          style={{ color: 'var(--theme-text-secondary)' }}
        >
          {t('preferencesDialog.scrollbarSizeDescription')}
        </p>
        <select
          id="preferences-scrollbar-size"
          aria-describedby="preferences-scrollbar-size-description"
          value={scrollbarSize}
          onChange={(e) => setScrollbarSize(e.target.value === 'large' ? 'large' : 'standard')}
          className="px-2 py-1 rounded text-sm"
          style={{
            color: 'var(--theme-text-primary)',
            border: '1px solid var(--theme-border-primary)'
          }}
        >
          <option value="standard">{t('preferencesDialog.scrollbarSizeStandard')}</option>
          <option value="large">{t('preferencesDialog.scrollbarSizeLarge')}</option>
        </select>
      </div>

      {/* Roman-numeral references in commentary and study text (task 0286) */}
      <div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={linkRomanNumeralRefs}
            onChange={(e) => setLinkRomanNumeralRefs(e.target.checked)}
            className="w-4 h-4 rounded"
            style={{ accentColor: 'var(--theme-accent-primary)' }}
            data-testid="roman-numeral-refs-checkbox"
          />
          <span className="text-sm font-medium" style={{ color: 'var(--theme-text-primary)' }}>
            {t('preferencesDialog.romanNumeralRefsLabel')}
          </span>
        </label>
        <p className="text-xs mt-1" style={{ color: 'var(--theme-text-secondary)' }}>
          {t('preferencesDialog.romanNumeralRefsDescription')}
        </p>
      </div>

      {/* Advanced Pane Manager (KAN QA 4.5) */}
      <div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={advancedPaneManagerEnabled}
            onChange={(e) => setAdvancedPaneManagerEnabled(e.target.checked)}
            className="w-4 h-4 rounded"
            style={{ accentColor: 'var(--theme-accent-primary)' }}
            data-testid="advanced-pane-manager-checkbox"
          />
          <span className="text-sm font-medium" style={{ color: 'var(--theme-text-primary)' }}>
            {t('preferencesDialog.advancedPaneManagerLabel')}
          </span>
        </label>
        <p className="text-xs mt-1" style={{ color: 'var(--theme-text-secondary)' }}>
          {t('preferencesDialog.advancedPaneManagerDescription')}
        </p>
      </div>
    </div>
  );
};
