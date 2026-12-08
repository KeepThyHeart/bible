import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SUPPORTED_CONTENT_LANGUAGES, type OfferedStarterPack, type CatalogModule } from '@bible/core';
import { useI18n } from '../../contexts/useI18n';
import { selectableLocales } from '../PreferencesDialog/GeneralSection';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { onRadioGroupKeyDown } from '../../utils/radioGroupKeys';
import { useOnboardingStore } from '../../stores/useOnboardingStore';
import { useNetworkStore } from '../../stores/useNetworkStore';
import { useModuleStore } from '../../stores/useModuleStore';
import { openModuleManager } from '../../utils/openModuleManager';
import { getDocsUrl } from '../../config/appConfig';
import {
  areLocaleCatalogsReady,
  whenLocaleCatalogsReady,
} from '../../services/localeCatalogsReady';
import type { LocaleMetadata } from '../../services/II18nService';
import { matchSystemLocale, systemLanguagePreferences } from '../../utils/systemLocale';
import { readStoredLocale } from '../../utils/documentDirection';

/**
 * First-run language question, the network consent question that follows it,
 * and the content suggestion that follows THAT.
 *
 * ## Why this is a dialog when `WelcomeBar` deliberately is not
 *
 * The welcome bar's argument against being modal - "a new user's first
 * interaction should be with the app, not with a wizard" - does not transfer.
 * A user who cannot read the UI cannot interact with the app at all, so
 * language is the one question that has to be answered before anything else
 * is useful. It is also asked exactly once per install and takes one click.
 *
 * ## Three steps, and why two of them can be skipped
 *
 * 1. **Language.** When the OS language matches one we offer, the app switches
 *    to it as soon as the dialog opens and the step asks only to confirm it:
 *    one prominent "Continue in <language>" button. Picking something else is
 *    deliberately a step further away, behind "Choose a different language",
 *    which opens the full list (the detected language is marked there). With
 *    no match, the full list is shown straight away. See `suggestedLocale`.
 *
 *    In the list, the languages in `SUPPORTED_CONTENT_LANGUAGES` are
 *    listed first because those are the ones we intend to have study content
 *    for. Every other *offered* locale stays reachable behind a disclosure -
 *    hiding a working translation to keep a list short would be a regression,
 *    and the app ships more catalogs than it ships content for.
 *
 *    Which locales are offered at all is decided by `selectableLocales()` in
 *    `PreferencesDialog/GeneralSection.tsx` - the single gate shared with the
 *    Preferences language picker, so the two can never disagree. When it
 *    leaves only one language there is no question to ask, and this step is
 *    skipped outright rather than rendered as a one-item radio group.
 * 2. **Network.** A fresh install is offline (`allowNetwork=false` by design -
 *    see `electron/services/NetworkConfig.ts`) and the only switch used to be
 *    a menu item nobody would find. Shown only once the shared
 *    `useNetworkStore` has definitely loaded AND definitely says the switch is
 *    off - if the store hasn't answered yet, this step is skipped rather than
 *    stalling the flow on an unresolved read, and the content step below
 *    falls back to its own (always-safe) offline rendering. Going online here
 *    goes through the exact same `requestAllow()` - and therefore the same
 *    native confirmation dialog - as the Privacy menu and Preferences; a
 *    cancelled dialog leaves this step exactly as it was. The step also offers
 *    the offline route on equal terms: "Install from files instead" runs the
 *    Module Manager's install-from-file flow (module files and module packs,
 *    several at once) right here, with a pointer to the documentation site's
 *    offline downloads when this build has a docs site configured.
 * 3. **Suggested content.** Starter packs for the chosen language, if the
 *    catalog offers any; otherwise the catalog's recommended modules for that
 *    language (the published catalog has modules but no `starter_packs`
 *    section), Bible first, installed through the same card. Region codes fall
 *    back to the base language (`en-US` -> `en`) for both lookups. It can
 *    still offer nothing: `hi` has no Bible
 *    translation confirmed to be public domain (see the note on
 *    `SUPPORTED_CONTENT_LANGUAGES`), and an offline install has no catalog at
 *    all. So this step renders an honest "nothing to suggest yet" state - with
 *    a way to go online or install from a file while offline, or a shortcut to
 *    the Module Manager while online - rather than an empty list or a spinner
 *    that never resolves.
 *
 * The dialog never blocks on the network: the pack lookup is fired after the
 * language (and, if asked, the network question) is settled, and any failure
 * degrades to the empty state. It does wait for the locale catalogs to load
 * before appearing at all, because the list of languages is exactly what is
 * missing until they do.
 */

/** Locale shown when the user has never been asked and nothing is persisted. */
const DEFAULT_LOCALE = 'en';

/** Where one card's install loop has got to. */
interface InstallProgress {
  current: number;
  total: number;
}

/**
 * How a card tells the dialog its install started, moved on or finished
 * (`null`). The dialog's footer needs it: "Start reading" while modules are
 * still arriving would open an app that is about to change under the reader.
 */
type ReportInstallProgress = (cardId: string, progress: InstallProgress | null) => void;

type Step = 'language' | 'network' | 'content';

/** What step 3 can put in front of the user for a language. */
interface ContentOffer {
  packs: OfferedStarterPack[];
  /** Recommended catalog modules, Bible first. Only populated when `packs` is empty. */
  modules: CatalogModule[];
}

/**
 * Language codes to try, most specific first: `en-US` -> `en`. Catalog entries
 * and starter packs are keyed by the bare language (only `en` is published
 * today), while the UI locale can carry a region.
 */
function languageCandidates(languageCode: string): string[] {
  const base = languageCode.split(/[-_]/)[0];
  return base && base !== languageCode ? [languageCode, base] : [languageCode];
}

/**
 * Starter packs for the language, else its recommended catalog modules.
 *
 * The official catalog has published modules without any `starter_packs`
 * section, so "no packs" must not be reported as "no content". Any failure
 * degrades to an empty offer.
 */
async function findOffer(languageCode: string): Promise<ContentOffer> {
  const api = window.electron?.moduleManager;
  const candidates = languageCandidates(languageCode);

  for (const code of candidates) {
    try {
      const result = await api?.getStarterPacks?.(code);
      if (result && result.ok && Array.isArray(result.value) && result.value.length > 0) {
        return { packs: result.value, modules: [] };
      }
    } catch {
      // Treated as "no packs"; fall through to the module lookup.
    }
  }

  for (const code of candidates) {
    try {
      const result = await api?.searchModules?.({ languageCode: code, recommended: true });
      if (result && result.ok && Array.isArray(result.value) && result.value.length > 0) {
        const modules = result.value as CatalogModule[];
        // Bible first, otherwise catalog order (stable sort).
        const bibleFirst = [...modules].sort(
          (a, b) => Number(b.module_type === 'bible') - Number(a.module_type === 'bible')
        );
        return { packs: [], modules: bibleFirst };
      }
    } catch {
      // Treated as "no modules".
    }
  }

  return { packs: [], modules: [] };
}

interface LanguageOptionProps {
  info: LocaleMetadata;
  selected: boolean;
  /** This is the language detected from the OS. */
  isSystem?: boolean;
  /** The one radio in the group that is in the Tab order (roving tabindex). */
  tabStop: boolean;
  onSelect: (code: string) => void;
}

/** "Preview" badge for a machine-drafted, unreviewed catalog. */
const PreviewBadge: React.FC<{ info: LocaleMetadata }> = ({ info }) => {
  const { t } = useI18n();
  if (info.status === 'complete') return null;
  // Never imply a review that did not happen - every non-English catalog
  // here is machine-drafted. `selectableLocales()` already withholds built-in
  // `draft` locales, so a `draft` reaching this component is always
  // user-supplied; `beta` may be either.
  return (
    <span
      data-testid={`first-run-language-${info.status}-badge-${info.code}`}
      title={t('onboarding.language.previewTooltip')}
      className="flex-shrink-0 rounded bg-background-hover px-xs text-xs text-text-secondary"
    >
      {t('onboarding.language.previewBadge')}
    </span>
  );
};

const LanguageOption: React.FC<LanguageOptionProps> = ({
  info,
  selected,
  isSystem,
  tabStop,
  onSelect,
}) => {
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      // Roving tabindex: the group is one Tab stop, arrows move within it.
      tabIndex={tabStop ? 0 : -1}
      onClick={() => onSelect(info.code)}
      data-testid={`first-run-language-${info.code}`}
      className={[
        'flex w-full items-baseline gap-sm rounded border px-md py-sm text-start',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        selected
          ? 'border-accent bg-accent-soft text-text-primary'
          : 'border-border bg-background hover:bg-background-hover text-text-primary',
      ].join(' ')}
    >
      {/* The endonym leads: someone who cannot read the UI language is
          scanning for their own language written the way they write it. */}
      <span className="text-base font-medium" lang={info.code}>
        {info.nativeName}
      </span>
      {info.nativeName !== info.name && (
        <span className="text-sm text-text-secondary">{info.name}</span>
      )}
      <span className="ms-auto flex flex-shrink-0 items-baseline gap-xs">
        {isSystem && (
          <span
            data-testid={`first-run-language-system-badge-${info.code}`}
            className="rounded border border-border px-xs text-xs text-text-secondary"
          >
            {t('onboarding.language.systemBadge')}
          </span>
        )}
        <PreviewBadge info={info} />
      </span>
    </button>
  );
};

/**
 * The confirm-the-detected-language view: the language, large, and a quieter
 * way out. The way out carries its label in English as well when the UI is not
 * in English, because the person who needs it is exactly the one who cannot
 * read the language that was detected (an English speaker on a Spanish-language
 * computer, say). The globe is the cross-language signpost for the rest.
 */
const SuggestedLanguage: React.FC<{
  info: LocaleMetadata;
  onChooseDifferent: () => void;
}> = ({ info, onChooseDifferent }) => {
  const { i18n, t } = useI18n();
  const label = t('onboarding.language.chooseDifferent');
  const englishLabel = 'Choose a different language';
  const showEnglish = !i18n.currentLocale.startsWith('en') && label !== englishLabel;
  return (
    <>
      <p className="mb-md text-sm text-text-secondary">{t('onboarding.language.detectedIntro')}</p>
      <div
        data-testid="first-run-language-suggested"
        className="flex items-baseline gap-sm rounded border border-accent bg-accent-soft px-md py-md"
      >
        <span className="text-xl font-semibold text-text-primary" lang={info.code}>
          {info.nativeName}
        </span>
        {info.nativeName !== info.name && (
          <span className="text-sm text-text-secondary">{info.name}</span>
        )}
        <span className="ms-auto flex flex-shrink-0 items-baseline">
          <PreviewBadge info={info} />
        </span>
      </div>
      <button
        type="button"
        onClick={onChooseDifferent}
        data-testid="first-run-language-change"
        className="mt-md inline-flex items-center gap-xs rounded text-sm text-accent underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span aria-hidden="true">🌐</span>
        <span>{label}</span>
        {showEnglish && (
          <span lang="en" className="text-text-secondary">
            ({englishLabel})
          </span>
        )}
      </button>
    </>
  );
};

const LanguageFirstRun: React.FC = () => {
  const { i18n, t } = useI18n();
  const markLanguageChosen = useOnboardingStore((s) => s.markLanguageChosen);
  // Read ONCE, at mount, rather than subscribing.
  //
  // Committing the language calls `markLanguageChosen()` while the dialog is
  // still on screen - later steps have yet to be shown. A live subscription
  // would flip this to true at that moment and unmount the whole dialog
  // mid-flow, so the user would pick a language and never see what follows.
  // What this component needs is "had the question been answered when I
  // opened?", which is a snapshot, not a subscription.
  const [answeredBefore] = useState(() => useOnboardingStore.getState().languageChosen);

  const [step, setStep] = useState<Step>('language');
  const [selected, setSelected] = useState<string>(i18n.currentLocale || DEFAULT_LOCALE);
  const [showAll, setShowAll] = useState(false);
  // The "More languages" button unmounts when it is used; focus goes to the
  // first newly revealed language instead of dropping out to <body>.
  const focusFirstOtherRef = useRef(false);
  const [offer, setOffer] = useState<ContentOffer | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // Shown on the network step while `requestAllow(true)` -> `refreshAllCatalogs()`
  // is in flight, between the user confirming the native dialog and the
  // content step appearing.
  const [catalogLoading, setCatalogLoading] = useState(false);
  // Locale catalogs arrive asynchronously and `loadCatalog()` fires no event,
  // so a picker rendered at first paint would list only the statically
  // bundled `en` and never learn about the rest. Wait for the load to settle
  // before showing anything - see `services/localeCatalogsReady.ts`.
  const [catalogsReady, setCatalogsReady] = useState(areLocaleCatalogsReady);

  const allowWebRequests = useNetworkStore((s) => s.allowWebRequests);
  const requestAllow = useNetworkStore((s) => s.requestAllow);

  useEffect(() => {
    if (catalogsReady) return;
    let cancelled = false;
    void whenLocaleCatalogsReady().then(() => {
      if (!cancelled) setCatalogsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [catalogsReady]);

  // Boot's own `useNetworkStore.getState().load()` (main.tsx) usually wins the
  // race, but this dialog must not depend on load order - the network step's
  // decision below reads the store fresh, so it needs the load to have been
  // requested at least once.
  useEffect(() => {
    void useNetworkStore.getState().load();
  }, []);

  const open = !answeredBefore && !dismissed && catalogsReady;
  const containerRef = useFocusTrap<HTMLDivElement>(open);

  // The offered set, not every loaded catalog - see the module doc comment.
  const allLocales = selectableLocales(i18n.availableLocaleInfos, i18n.currentLocale);

  // One language means no question. A single-item radio group is a dead
  // control whose only possible answer is the one already highlighted.
  const languageChoiceNeeded = allLocales.length > 1;

  // Split into "languages we intend to have content for" and everything else.
  // `SUPPORTED_CONTENT_LANGUAGES` drives the order so the list does not
  // reshuffle as translation status changes.
  const { featured, others } = useMemo(() => {
    const featuredList: LocaleMetadata[] = [];
    for (const code of SUPPORTED_CONTENT_LANGUAGES) {
      // A content language matches a UI locale exactly or by primary subtag
      // (`pt` content <-> `pt-BR` UI). A scripted content tag (`zh-Hans`) only
      // matches itself. A supported language whose catalog failed to load is
      // simply absent rather than a broken row - the picker must still work.
      const info =
        allLocales.find((candidate) => candidate.code === code) ??
        (code.includes('-') ? undefined : allLocales.find((candidate) => candidate.code.split('-')[0] === code));
      if (info && !featuredList.includes(info)) featuredList.push(info);
    }
    const featuredCodes = new Set(featuredList.map((i) => i.code));
    const otherList = allLocales.filter((info) => !featuredCodes.has(info.code));
    return { featured: featuredList, others: otherList };
  }, [allLocales]);

  // The language to suggest: one already persisted (an earlier run that was
  // interrupted, or a choice made in Preferences), else the OS's language when
  // we offer it. `undefined` means no match, and the full list is shown.
  const offeredCodes = allLocales.map((info) => info.code).join('|');
  const suggestedLocale = useMemo(() => {
    const codes = offeredCodes.split('|');
    const stored = readStoredLocale();
    if (stored && codes.includes(stored)) return stored;
    return matchSystemLocale(systemLanguagePreferences(), codes);
  }, [offeredCodes]);
  const suggestedInfo = allLocales.find((info) => info.code === suggestedLocale);

  // Switching away from the suggestion is deliberately one step further away:
  // "Choose a different language" opens the full list.
  const [choosing, setChoosing] = useState(false);
  const listMode = choosing || !suggestedInfo;

  // Switch to the suggested language as soon as the dialog opens, so the
  // question itself is asked in the language the user most likely reads.
  // Once only: after that the user is in charge.
  const suggestionApplied = useRef(false);
  useEffect(() => {
    if (!open || !languageChoiceNeeded || !suggestedLocale || suggestionApplied.current) return;
    suggestionApplied.current = true;
    setSelected(suggestedLocale);
    if (suggestedLocale !== i18n.currentLocale) {
      i18n.setLocale(suggestedLocale).catch(() => {
        // Stay in the current language; the list still offers every choice.
      });
    }
  }, [open, languageChoiceNeeded, suggestedLocale, i18n]);

  // Focus follows the mode: the confirm button while suggesting (so Enter
  // accepts the suggestion), the selected language once the list opens
  // (the "Choose a different language" button has just unmounted).
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open || step !== 'language') return;
    if (!listMode) {
      confirmRef.current?.focus();
    } else if (choosing) {
      containerRef.current
        ?.querySelector<HTMLElement>(`[data-testid="first-run-language-${selected}"]`)
        ?.focus();
    }
    // `selected` is read for the target only; re-running on every pick would
    // fight the arrow keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, listMode, choosing, containerRef]);

  const startChoosing = useCallback(() => {
    // Reveal the full list if the current language is behind the disclosure.
    if (others.some((info) => info.code === selected)) setShowAll(true);
    setChoosing(true);
  }, [others, selected]);

  useEffect(() => {
    if (!showAll || !focusFirstOtherRef.current) return;
    focusFirstOtherRef.current = false;
    const first = others[0];
    if (!first) return;
    containerRef.current
      ?.querySelector<HTMLElement>(`[data-testid="first-run-language-${first.code}"]`)
      ?.focus();
  }, [showAll, others, containerRef]);

  // Keep the highlighted row in step with the live locale until the user
  // touches the control, so the dialog opens on whatever the app detected.
  useEffect(() => {
    setSelected((current) => (current ? current : i18n.currentLocale || DEFAULT_LOCALE));
  }, [i18n.currentLocale]);

  // Ask for suggestions for `languageCode`: starter packs first, then - because
  // the published catalog may carry modules but no `starter_packs` section at
  // all - its recommended modules for that language. Failures (offline, no
  // catalog configured, nothing published) all land on the same empty state -
  // there is nothing actionable to distinguish, and this never itself makes a
  // network request (it reads whatever catalog is cached).
  const fetchPacksFor = useCallback(async (languageCode: string) => {
    setOffer(await findOffer(languageCode));
  }, []);

  const handleConfirmLanguage = useCallback(async () => {
    // Switch first so later steps render in the language just chosen.
    if (selected && selected !== i18n.currentLocale) {
      try {
        await i18n.setLocale(selected);
      } catch {
        // A failed switch must not trap the user in the dialog; they can
        // change language later in Preferences.
      }
    }
    markLanguageChosen();

    // Only insert the network step when the store has DEFINITELY answered
    // "off" - an unresolved read (bridge not wired, still in flight) skips
    // straight to content rather than asking a question we cannot yet
    // justify. The content step's own offline rendering falls back to the
    // same safe (fail-closed) assumption independently, so nothing is lost.
    const netState = useNetworkStore.getState();
    if (netState.loaded && !netState.allowWebRequests) {
      setStep('network');
      return;
    }

    setStep('content');
    await fetchPacksFor(selected);
  }, [i18n, markLanguageChosen, selected, fetchPacksFor]);

  // Network step's "Go online". Always goes through `requestAllow()`, which
  // is the renderer's only path to the native confirmation dialog - see
  // `useNetworkStore`'s doc comment. A cancelled dialog resolves `false` and
  // this simply returns, leaving the step exactly as it was.
  const handleGoOnline = useCallback(async () => {
    const allowed = await requestAllow(true);
    if (!allowed) return;

    setCatalogLoading(true);
    try {
      // Read `window.electron` directly rather than through `moduleAPI`
      // (whose `requireElectronAPI()` snapshots `window.electron` once at
      // module import time) - the same reason `fetchPacksFor` above does,
      // and the only way this keeps working across the first-run dialog's
      // full lifetime in a single renderer session.
      await window.electron?.moduleManager?.refreshAllCatalogs?.();
    } catch {
      // A refresh can still fail for ordinary reasons (DNS hiccup, the
      // official catalog momentarily down) even once the switch is on. The
      // content step's honest empty state covers that - never block here.
    } finally {
      setCatalogLoading(false);
    }
    setStep('content');
    await fetchPacksFor(selected);
  }, [requestAllow, selected, fetchPacksFor]);

  const handleClose = useCallback(() => {
    // Closing from any step is a completed flow. Closing from step 1
    // (Escape, or the close button) still counts as answered: re-asking on
    // every launch would be nagging, and Preferences owns the setting from
    // here on.
    markLanguageChosen();
    setDismissed(true);
  }, [markLanguageChosen]);

  // "Stay offline" is an explicit answer: do not follow it with a third dialog
  // that offers to go online again. Installing from files is offered on the
  // network step itself, and modules stay reachable from Tools -> Module
  // Manager afterwards, so the flow simply ends here.
  const handleStayOffline = handleClose;

  // Skipping step 1 still has to *commit* it: the locale is confirmed, the
  // question is recorded as answered, and the next step is decided exactly as
  // `handleConfirmLanguage` would. Guarded by a ref rather than by `step`,
  // because the commit is async and a re-render before it lands would
  // otherwise fire it twice.
  //
  // `open` gates this so the commit waits for the catalogs - before they load
  // only the statically bundled `en` is known, and every install would look
  // like a one-language install.
  const autoCommitted = useRef(false);
  useEffect(() => {
    if (!open || languageChoiceNeeded || autoCommitted.current) return;
    autoCommitted.current = true;
    void handleConfirmLanguage();
  }, [open, languageChoiceNeeded, handleConfirmLanguage]);

  // With nothing installed there is nothing to read yet, so the way out of the
  // content step is a plain "Not now" - an emphasized "Start reading" beside
  // an install card reads as "install these".
  const hasInstalledModules = useModuleStore((s) => s.installedModules.length > 0);

  // Installs in flight, per card. Summed for the footer; normally one card.
  // Closing the dialog does not stop them: the loop lives in the card's
  // handler, not in an effect, so it runs to the end after the dialog is gone.
  const [installProgress, setInstallProgress] = useState<Record<string, InstallProgress>>({});
  const reportInstallProgress = useCallback<ReportInstallProgress>((cardId, progress) => {
    setInstallProgress((prev) => {
      const next = { ...prev };
      if (progress) next[cardId] = progress;
      else delete next[cardId];
      return next;
    });
  }, []);
  const activeInstalls = Object.values(installProgress);
  const installing = activeInstalls.length > 0;
  const overallProgress = activeInstalls.reduce(
    (sum, p) => ({ current: sum.current + p.current, total: sum.total + p.total }),
    { current: 0, total: 0 }
  );

  if (!open) return null;

  // Never paint the language step when there is nothing to choose: `step` is
  // still 'language' for the one render before the auto-commit effect runs.
  const onLanguageStep = step === 'language' && languageChoiceNeeded;
  const onNetworkStep = step === 'network';

  const visibleOthers = showAll ? others : [];
  // Roving tabindex: the selected radio is the Tab stop, unless it is hidden
  // behind "More languages", in which case the first visible one is.
  const visibleCodes = [...featured, ...visibleOthers].map((info) => info.code);
  const tabStopCode = visibleCodes.includes(selected) ? selected : visibleCodes[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-lg"
      data-testid="first-run-language-backdrop"
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-run-language-title"
        data-testid="first-run-language-dialog"
        className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-lg border border-border bg-background shadow-lg"
      >
        <div className="flex-shrink-0 border-b border-border px-lg py-md">
          <h2 id="first-run-language-title" className="text-lg font-semibold text-text-primary">
            {onLanguageStep
              ? listMode
                ? t('onboarding.language.title')
                : t('onboarding.language.detectedTitle')
              : onNetworkStep
              ? t('onboarding.network.title')
              : t('onboarding.language.contentTitle')}
          </h2>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-lg py-md">
          {onLanguageStep && !listMode && suggestedInfo ? (
            <SuggestedLanguage
              info={suggestedInfo}
              onChooseDifferent={startChoosing}
            />
          ) : onLanguageStep ? (
            <>
              <p className="mb-md text-sm text-text-secondary">
                {t('onboarding.language.intro')}
              </p>

              <div
                role="radiogroup"
                aria-labelledby="first-run-language-title"
                onKeyDown={onRadioGroupKeyDown}
                className="flex flex-col gap-xs"
              >
                {featured.map((info) => (
                  <LanguageOption
                    key={info.code}
                    info={info}
                    selected={info.code === selected}
                    isSystem={info.code === suggestedLocale}
                    tabStop={info.code === tabStopCode}
                    onSelect={setSelected}
                  />
                ))}

                {visibleOthers.map((info) => (
                  <LanguageOption
                    key={info.code}
                    info={info}
                    selected={info.code === selected}
                    isSystem={info.code === suggestedLocale}
                    tabStop={info.code === tabStopCode}
                    onSelect={setSelected}
                  />
                ))}
              </div>

              {others.length > 0 && !showAll && (
                <button
                  type="button"
                  onClick={() => {
                    focusFirstOtherRef.current = true;
                    setShowAll(true);
                  }}
                  data-testid="first-run-language-more"
                  className="mt-sm text-sm text-accent underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {t('onboarding.language.showMore', { count: others.length })}
                </button>
              )}
            </>
          ) : onNetworkStep ? (
            <NetworkStep loading={catalogLoading} />
          ) : (
            <StarterPackStep
              offer={offer}
              allowWebRequests={allowWebRequests}
              onGoOnline={handleGoOnline}
              onInstallProgress={reportInstallProgress}
            />
          )}
        </div>

        <div className="flex flex-shrink-0 items-center justify-end gap-sm border-t border-border px-lg py-md">
          {onLanguageStep ? (
            <button
              ref={confirmRef}
              type="button"
              onClick={() => void handleConfirmLanguage()}
              data-testid="first-run-language-continue"
              className="rounded bg-accent px-lg py-sm text-sm text-text-on-accent hover:bg-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {!listMode && suggestedInfo
                ? t('onboarding.language.continueIn', { language: suggestedInfo.nativeName })
                : t('onboarding.language.continue')}
            </button>
          ) : onNetworkStep ? (
            <>
              <button
                type="button"
                onClick={handleStayOffline}
                disabled={catalogLoading}
                data-testid="first-run-network-stay-offline"
                className="rounded border border-border px-lg py-sm text-sm text-text-primary hover:bg-background-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
              >
                {t('onboarding.network.stayOffline')}
              </button>
              <button
                type="button"
                onClick={() => void handleGoOnline()}
                disabled={catalogLoading}
                data-testid="first-run-network-go-online"
                className="rounded bg-accent px-lg py-sm text-sm text-text-on-accent hover:bg-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
              >
                {catalogLoading ? t('onboarding.network.loadingCatalog') : t('onboarding.network.goOnline')}
              </button>
            </>
          ) : installing ? (
            // While modules are installing the main way out waits for them, so
            // the reader does not land in an app whose Bibles are still
            // arriving. The link below is for whoever would rather not wait.
            <div className="flex flex-col items-end gap-xs">
              <button
                type="button"
                disabled
                aria-busy="true"
                data-testid="first-run-language-installing"
                className="flex items-center gap-sm rounded bg-accent px-lg py-sm text-sm text-text-on-accent opacity-60"
              >
                <span
                  aria-hidden="true"
                  className="h-4 w-4 animate-spin rounded-full border-2 border-text-on-accent border-t-transparent"
                />
                {t('onboarding.language.installingFooter', {
                  current: overallProgress.current,
                  total: overallProgress.total,
                })}
              </button>
              <button
                type="button"
                onClick={handleClose}
                data-testid="first-run-start-reading-now"
                className="text-xs text-accent underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {t('onboarding.language.startReadingNow')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              data-testid="first-run-language-done"
              className={
                hasInstalledModules
                  ? 'rounded bg-accent px-lg py-sm text-sm text-text-on-accent hover:bg-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent'
                  : 'rounded border border-border px-lg py-sm text-sm text-text-primary hover:bg-background-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent'
              }
            >
              {hasInstalledModules ? t('onboarding.language.done') : t('onboarding.language.notNow')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Network consent step - inserted between language and content only when
 * `useNetworkStore` has definitely loaded and definitely says the switch is
 * off (see the module doc comment). Buying "Go online" and "Stay offline"
 * their own step, rather than folding the question into the content step,
 * keeps the invariant simple to audit: this is the ONLY first-run copy that
 * asks about network access, and it never renders while a catalog load is
 * already answering a question the user has not been asked yet.
 */
const NetworkStep: React.FC<{ loading: boolean }> = ({ loading }) => {
  const { t } = useI18n();
  const fileInstall = useInstallFromFile();
  if (loading) {
    return (
      <p className="text-sm text-text-secondary" data-testid="first-run-network-loading">
        {t('onboarding.network.loadingCatalog')}
      </p>
    );
  }
  const downloadsUrl = offlineDownloadsUrl();
  return (
    <>
      <p className="text-sm text-text-secondary" data-testid="first-run-network-body">
        {t('onboarding.network.body')}
      </p>
      {/* The offline route, offered as an equal answer to the question rather
          than discovered later in the Module Manager: a machine that will
          never be online still needs a way to get content. */}
      <div className="mt-md rounded border border-border px-md py-sm" data-testid="first-run-network-files">
        <p className="text-sm font-medium text-text-primary">{t('onboarding.network.filesHeading')}</p>
        <p className="mt-xs text-sm text-text-secondary" data-testid="first-run-network-files-body">
          {t('onboarding.network.filesBody')}
          {downloadsUrl && (
            <>
              {' '}
              <a
                href={downloadsUrl}
                onClick={(event) => {
                  event.preventDefault();
                  openExternalUrl(downloadsUrl);
                }}
                data-testid="first-run-network-files-link"
                className="text-accent underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {t('onboarding.network.filesLink')}
              </a>
            </>
          )}
        </p>
        <button
          type="button"
          onClick={() => void fileInstall.run()}
          disabled={fileInstall.busy}
          data-testid="first-run-network-install-from-files"
          className="mt-sm rounded border border-border px-md py-sm text-sm text-text-primary hover:bg-background-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        >
          {t('onboarding.network.installFromFiles')}
        </button>
        {fileInstall.result && (
          <p
            className={`mt-sm text-sm ${fileInstall.result.isError ? 'text-danger' : 'text-success'}`}
            data-testid="first-run-network-install-from-files-result"
            role="status"
          >
            {fileInstall.result.message}
          </p>
        )}
      </div>
    </>
  );
};

/**
 * The documentation site's download page, where the offline downloads (module
 * files and bundles such as "Essentials - English") are listed. Derived from
 * the configured docs URL - a build with no docs site gets no link - and
 * anchored at its "Offline downloads" section. The download page sits at the
 * site root (`/download/`), beside the per-app docs the URL points into.
 */
function offlineDownloadsUrl(): string | undefined {
  const docsUrl = getDocsUrl();
  if (!docsUrl) return undefined;
  try {
    return new URL('/download/#offline-downloads', docsUrl).href;
  } catch {
    return undefined;
  }
}

/** Hands a URL to the OS browser via the main process (as `HelpPanel` does). */
function openExternalUrl(url: string): void {
  const w = window as unknown as {
    electron?: { ipcRenderer?: { invoke: (channel: string, ...args: unknown[]) => Promise<unknown> } };
  };
  void w.electron?.ipcRenderer?.invoke('app:open-external', url);
}

/**
 * "Install from a file" as first run uses it: the Module Manager's own
 * `module:install-from-file` flow (multi-select of `.db`/`.db.gz` files and
 * `.zip`/`.biblepack` module packs), with its outcome as one line of feedback.
 */
function useInstallFromFile(): {
  busy: boolean;
  result: { message: string; isError: boolean } | null;
  run: () => Promise<void>;
} {
  const { t } = useI18n();
  const [result, setResult] = useState<{ message: string; isError: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const loadInstalledModules = useModuleStore((s) => s.loadInstalledModules);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      // Same `window.electron` bridge `StarterPackCard` and `fetchPacksFor`
      // use - see the comment on `handleGoOnline` for why `moduleAPI` is
      // avoided here.
      const response = await window.electron?.moduleManager?.installFromFile?.();
      if (!response) throw new Error('Electron API not available.');
      if (!response.ok) throw new Error(response.error.message);
      const value = response.value;
      if (value === null) return; // User cancelled the picker - no feedback needed.
      const message =
        value.kind === 'single'
          ? t('onboarding.language.installFromFileSuccess', { name: value.moduleName })
          : t('onboarding.language.installFromFilePackSuccess', { count: value.summary.installed.length });
      setResult({ message, isError: false });
      try {
        await loadInstalledModules();
      } catch {
        // The install itself succeeded; the reader panes refresh on their own later.
      }
    } catch (error) {
      setResult({
        message: t('onboarding.language.installFromFileError', { message: (error as Error).message }),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }, [t, loadInstalledModules]);

  return { busy, result, run };
}

/**
 * One row of a starter pack's module list: a checkbox, name, licence and size,
 * always visible. The whole row is the label, so the name is a click target.
 */
const StarterPackModuleRow: React.FC<{
  module: CatalogModule;
  /** Already on this machine: shown, never ticked, labelled as such. */
  installed: boolean;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}> = ({ module, installed, checked, disabled, onToggle }) => {
  const { t } = useI18n();
  return (
    <li data-testid={`first-run-pack-module-${module.module_id}`} data-installed={installed ? 'true' : 'false'}>
      <label
        className={`flex items-baseline gap-sm text-xs text-text-secondary ${installed ? 'cursor-default' : 'cursor-pointer'}`}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          data-testid={`first-run-pack-module-check-${module.module_id}`}
          className="translate-y-[2px]"
        />
        <span className="flex-1 text-text-primary">{module.name}</span>
        {installed ? (
          <span className="whitespace-nowrap text-success" data-testid={`first-run-pack-module-installed-${module.module_id}`}>
            {t('onboarding.language.packModuleInstalled')}
          </span>
        ) : (
          <span className="whitespace-nowrap">
            {t('onboarding.language.packModuleMeta', {
              license: module.license || '—',
              size: formatSize(module.download_size_bytes),
            })}
          </span>
        )}
      </label>
    </li>
  );
};

type PackInstallState =
  | { status: 'idle' }
  | { status: 'installing'; index: number; total: number }
  | { status: 'done'; failed: CatalogModule[] };

/**
 * One starter pack: its modules (fetched lazily, with licence + size ALWAYS
 * shown, never behind a toggle) and an Install button.
 *
 * Installing straight from first run used to be deliberately unwired - a
 * starter pack is several hundred megabytes of separately-licensed content,
 * and short-circuiting the licence disclosure for a one-click convenience
 * button would put content on disk whose terms the user was never shown.
 * That objection is met here rather than avoided: every module's licence and
 * size is on screen, unconditionally, before Install can be clicked - at
 * least as much disclosure as `ModuleCard`'s "Show details" toggle in the
 * Module Manager (which starts collapsed).
 */
const StarterPackCard: React.FC<{ pack: OfferedStarterPack; onInstallProgress: ReportInstallProgress }> = ({
  pack,
  onInstallProgress,
}) => {
  const [modules, setModules] = useState<CatalogModule[] | null>(null);
  const catalogId = pack.source?.catalogId;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = catalogId !== undefined
          ? await window.electron?.moduleManager?.getStarterPackModules?.(pack.pack_id, catalogId)
          : undefined;
        if (cancelled) return;
        setModules(res && res.ok ? res.value.modules : []);
      } catch {
        if (!cancelled) setModules([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pack.pack_id, catalogId]);

  return (
    <InstallCard
      id={pack.pack_id}
      name={pack.name}
      description={pack.description}
      // Every pack first run offers comes from the verified official
      // catalog (see `getStarterPacksForLanguage`); the badge states that
      // plainly so users learn what "verified" means here.
      verified
      modules={modules}
      catalogId={catalogId}
      onInstallProgress={onInstallProgress}
    />
  );
};

interface InstallCardProps {
  id: string;
  name: string;
  description: string;
  /** Show the "verified official catalog" badge. Only packs may claim it. */
  verified?: boolean;
  /** `null` while still being looked up. */
  modules: CatalogModule[] | null;
  /** Scopes each install to one catalog; undefined for the module fallback. */
  catalogId: number | undefined;
  onInstallProgress: ReportInstallProgress;
}

/**
 * The module list (licence + size always visible) and Install button shared by
 * starter packs and the recommended-modules fallback.
 */
const InstallCard: React.FC<InstallCardProps> = ({
  id,
  name,
  description,
  verified,
  modules,
  catalogId,
  onInstallProgress,
}) => {
  const { t } = useI18n();
  const installModule = useModuleStore((s) => s.installModule);
  const loadInstalledModules = useModuleStore((s) => s.loadInstalledModules);
  const installedModules = useModuleStore((s) => s.installedModules);
  const [install, setInstall] = useState<PackInstallState>({ status: 'idle' });

  // A module already on this machine is shown, but not offered: installing it
  // again is refused ("Module already installed") and would be reported as a
  // failure. Matched on abbreviation, the same key that refusal uses.
  const installedAbbreviations = useMemo(
    () => new Set(installedModules.map((m) => m.abbreviation?.toLowerCase()).filter(Boolean)),
    [installedModules]
  );
  const isInstalled = (m: CatalogModule) => installedAbbreviations.has(m.abbreviation?.toLowerCase());

  // Everything starts ticked: the recommended set is the easy path, and
  // unticking is how a reader trims it. Reset whenever the list is (re)loaded.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => {
    setSelected(new Set((modules ?? []).map((m) => m.module_id)));
  }, [modules]);

  const installable = (modules ?? []).filter((m) => !isInstalled(m));
  const chosen = installable.filter((m) => selected.has(m.module_id));
  const totalSize = chosen.reduce((sum, m) => sum + (m.download_size_bytes || 0), 0);
  const busy = install.status === 'installing';

  const toggle = (moduleId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(moduleId)) next.delete(moduleId);
      else next.add(moduleId);
      return next;
    });

  const handleInstall = async () => {
    if (chosen.length === 0) return;
    const queue = chosen;
    const failed: CatalogModule[] = [];
    try {
      for (let i = 0; i < queue.length; i++) {
        setInstall({ status: 'installing', index: i + 1, total: queue.length });
        onInstallProgress(id, { current: i + 1, total: queue.length });
        // Scoped to the pack's own catalog - see `IModuleCatalogService.getModuleInfo`'s
        // doc comment for why a bare module id must never be resolved across
        // every enabled catalog here.
        const ok = await installModule(queue[i].module_id, catalogId);
        if (!ok) failed.push(queue[i]);
      }
      // `installModule` already reloads the installed list per call; one more
      // pass here is cheap insurance so every reader pane sees the final state
      // even if a mid-loop failure left it out of step.
      await loadInstalledModules();
    } finally {
      onInstallProgress(id, null);
    }
    setInstall({ status: 'done', failed });
  };

  return (
    <li
      className="rounded border border-border px-md py-sm"
      data-testid={`first-run-pack-${id}`}
    >
      <div className="flex items-baseline gap-xs">
        <p className="text-sm font-medium text-text-primary">{name}</p>
        {verified && (
          <span
            className="rounded bg-success-soft px-xs text-xs text-success-text"
            data-testid={`first-run-pack-verified-${id}`}
          >
            {t('onboarding.packs.verifiedBadge')}
          </span>
        )}
      </div>
      <p className="mt-xs text-sm text-text-secondary">{description}</p>

      {modules === null ? (
        <p className="mt-sm text-xs text-text-secondary">{t('onboarding.language.packModulesLoading')}</p>
      ) : (
        <>
          <ul className="mt-sm flex flex-col gap-xs" data-testid={`first-run-pack-modules-${id}`}>
            {modules.map((module) => {
              const installed = isInstalled(module);
              return (
                <StarterPackModuleRow
                  key={module.module_id}
                  module={module}
                  installed={installed}
                  checked={!installed && selected.has(module.module_id)}
                  disabled={busy || installed}
                  onToggle={() => toggle(module.module_id)}
                />
              );
            })}
          </ul>
          <p className="mt-xs text-xs text-text-secondary" data-testid={`first-run-pack-summary-${id}`}>
            {t('onboarding.language.packSelectedCount', { selected: chosen.length, count: installable.length })}
            {' · '}
            {t('onboarding.language.packTotalSize', { size: formatSize(totalSize) })}
            {install.status === 'idle' && installable.length > 1 && (
              <>
                {' · '}
                <button
                  type="button"
                  onClick={() =>
                    setSelected(
                      chosen.length === installable.length ? new Set() : new Set(installable.map((m) => m.module_id))
                    )
                  }
                  data-testid={`first-run-pack-toggle-all-${id}`}
                  className="text-accent underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {chosen.length === installable.length ? t('onboarding.language.packSelectNone') : t('onboarding.language.packSelectAll')}
                </button>
              </>
            )}
          </p>
        </>
      )}

      <div className="mt-sm">
        {install.status === 'idle' && (
          <button
            type="button"
            onClick={() => void handleInstall()}
            disabled={chosen.length === 0}
            data-testid={`first-run-pack-install-${id}`}
            className="rounded bg-accent px-md py-xs text-sm text-text-on-accent hover:bg-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            {t('onboarding.language.packInstall')}
          </button>
        )}
        {install.status === 'installing' && (
          <p className="text-sm text-text-secondary" data-testid={`first-run-pack-installing-${id}`}>
            {t('onboarding.language.packInstalling', { current: install.index, total: install.total })}
          </p>
        )}
        {install.status === 'done' && install.failed.length === 0 && (
          <p className="text-sm text-success" data-testid={`first-run-pack-installed-${id}`}>
            {t('onboarding.language.packInstalled')}
          </p>
        )}
        {install.status === 'done' && install.failed.length > 0 && (
          <div data-testid={`first-run-pack-failed-${id}`}>
            <p className="text-sm text-danger">{t('onboarding.language.packInstallPartial')}</p>
            <ul className="mt-xs text-xs text-danger">
              {install.failed.map((m) => (
                <li key={m.module_id}>{m.name}</li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => openModuleManager()}
              className="mt-xs text-sm text-accent underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('onboarding.language.openModuleManager')}
            </button>
          </div>
        )}
      </div>
    </li>
  );
};

interface StarterPackStepProps {
  /** `null` while the lookup is in flight; empty packs AND modules once it resolved with nothing. */
  offer: ContentOffer | null;
  /** Read live so this step reflects "Go online" happening from within it. */
  allowWebRequests: boolean;
  /** Same handler the network step's own "Go online" button uses. */
  onGoOnline: () => void;
  onInstallProgress: ReportInstallProgress;
}

/**
 * Step 3 - what we can offer in the chosen language, if the network switch is
 * on, and whatever else there is to do about it if it is not.
 */
const StarterPackStep: React.FC<StarterPackStepProps> = ({ offer, allowWebRequests, onGoOnline, onInstallProgress }) => {
  const { t } = useI18n();
  const { busy: fileInstallBusy, result: fileInstall, run: handleInstallFromFile } = useInstallFromFile();

  if (offer === null) {
    return (
      <p className="text-sm text-text-secondary" data-testid="first-run-packs-loading">
        {t('onboarding.language.packsLoading')}
      </p>
    );
  }

  const { packs, modules } = offer;

  if (packs.length === 0 && modules.length > 0) {
    return (
      <div data-testid="first-run-modules-list">
        <p className="mb-md text-sm text-text-secondary">{t('onboarding.language.recommendedIntro')}</p>
        <ul className="flex flex-col gap-sm">
          <InstallCard
            id="recommended"
            name={t('onboarding.language.recommendedName')}
            description={t('onboarding.language.recommendedDescription')}
            modules={modules}
            catalogId={undefined}
            onInstallProgress={onInstallProgress}
          />
        </ul>
        <p className="mt-md text-xs text-text-secondary">{t('onboarding.language.moreLater')}</p>
      </div>
    );
  }

  if (packs.length === 0) {
    return (
      <div data-testid="first-run-packs-empty">
        {allowWebRequests ? (
          <>
            <p className="text-sm text-text-primary">{t('onboarding.language.packsEmpty')}</p>
            <p className="mt-sm text-sm text-text-secondary">{t('onboarding.language.packsEmptyHint')}</p>
            <button
              type="button"
              onClick={() => openModuleManager()}
              data-testid="first-run-open-module-manager"
              className="mt-sm rounded border border-border px-md py-sm text-sm text-text-primary hover:bg-background-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('onboarding.language.openModuleManager')}
            </button>
          </>
        ) : (
          <>
            <p className="mt-sm text-sm text-text-secondary" data-testid="first-run-packs-offline-body">
              {t('onboarding.language.offlineBody')}
            </p>
            <div className="mt-sm flex gap-sm">
              <button
                type="button"
                onClick={onGoOnline}
                data-testid="first-run-packs-go-online"
                className="rounded bg-accent px-md py-sm text-sm text-text-on-accent hover:bg-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {t('onboarding.network.goOnline')}
              </button>
              <button
                type="button"
                onClick={() => void handleInstallFromFile()}
                disabled={fileInstallBusy}
                data-testid="first-run-install-from-file"
                className="rounded border border-border px-md py-sm text-sm text-text-primary hover:bg-background-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
              >
                {t('onboarding.language.installFromFile')}
              </button>
            </div>
            {fileInstall && (
              <p
                className={`mt-sm text-sm ${fileInstall.isError ? 'text-danger' : 'text-success'}`}
                data-testid="first-run-install-from-file-result"
              >
                {fileInstall.message}
              </p>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div data-testid="first-run-packs-list">
      <p className="mb-md text-sm text-text-secondary">{t('onboarding.language.packsIntro')}</p>
      <ul className="flex flex-col gap-sm">
        {packs.map((pack) => (
          <StarterPackCard key={pack.pack_id} pack={pack} onInstallProgress={onInstallProgress} />
        ))}
      </ul>
      <p className="mt-md text-xs text-text-secondary">{t('onboarding.language.moreLater')}</p>
    </div>
  );
};

/** `0 B` / `1.5 MB` / `2.1 GB` - same rounding as `ModuleCard`'s local helper. */
function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, exponent);
  return `${Math.round(value * 100) / 100} ${units[exponent]}`;
}

export default LanguageFirstRun;
