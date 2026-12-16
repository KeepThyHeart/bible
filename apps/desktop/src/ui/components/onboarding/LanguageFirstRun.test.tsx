import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import LanguageFirstRun from './LanguageFirstRun';
import {
  useOnboardingStore,
  LANGUAGE_CHOSEN_STORAGE_KEY,
} from '../../stores/useOnboardingStore';
import { useNetworkStore } from '../../stores/useNetworkStore';
import { useModuleStore } from '../../stores/useModuleStore';
import { markLocaleCatalogsReady } from '../../services/localeCatalogsReady';
import type { LocaleMetadata } from '../../services/II18nService';
import { enT } from '../../testing/enCatalog';

/**
 * The picker is the one modal in the app that opens by itself, so the tests
 * that matter are about *when it does not*: once answered, before the locale
 * catalogs it lists have loaded, and - since only English is `complete` (or
 * `beta`) out of the shipped catalogs, per `selectableLocales()` in
 * `PreferencesDialog/GeneralSection.tsx`) - when there is no longer a question
 * worth asking.
 */

/** Catalogs that ship inside the app bundle. Only `en` is offered today. */
const BUILT_IN: LocaleMetadata[] = [
  { code: 'en', name: 'English', nativeName: 'English', status: 'complete', direction: 'ltr' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', status: 'draft', direction: 'ltr' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', status: 'draft', direction: 'ltr' },
  { code: 'zh-Hans', name: 'Chinese (Simplified)', nativeName: '简体中文', status: 'draft', direction: 'ltr' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', status: 'draft', direction: 'ltr' },
];

/**
 * Catalogs a user dropped into `<userData>/locales/`. These must keep working
 * with no code change - that mechanism is the whole reason the gate lives in
 * the pickers rather than inside `I18nService`.
 */
const USER_SUPPLIED: LocaleMetadata[] = [
  { code: 'fr', name: 'French', nativeName: 'Français', status: 'draft', direction: 'ltr' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', status: 'complete', direction: 'ltr' },
];

// Hoisted so the module mock below can read a value each test sets.
const h = vi.hoisted(() => ({
  locales: [] as LocaleMetadata[],
  current: 'en',
  setLocale: vi.fn(async () => {}),
  /** Per-test translations, standing in for a non-English catalog. */
  strings: {} as Record<string, string>,
  /** What `getDocsUrl()` returns; `undefined` is a build with no docs site. */
  docsUrl: undefined as string | undefined,
}));

vi.mock('../../config/appConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../config/appConfig')>()),
  getDocsUrl: () => h.docsUrl,
}));

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({
    // `tf()` falls back to its English source when a key is unknown, and a
    // stub `t` that echoes the key is one of the two shapes it treats as a
    // miss - so the assertions below read the real English copy.
    t: (key: string, params?: Record<string, unknown>) => h.strings[key] ?? enT(key, params),
    locale: 'en',
    i18n: {
      get currentLocale(): string {
        return h.current;
      },
      get availableLocaleInfos(): LocaleMetadata[] {
        return h.locales;
      },
      setLocale: h.setLocale,
    },
  }),
}));

const getStarterPacks = vi.fn();

/** What the OS reports as its preferred languages (`navigator.languages`). */
let systemLanguages: string[] = [];

beforeEach(() => {
  // No OS match by default, so most tests below exercise the full list, which
  // is what a user sees on an OS language we do not offer. The "system
  // language" block sets this.
  systemLanguages = [];
  vi.spyOn(window.navigator, 'languages', 'get').mockImplementation(() => systemLanguages);
  vi.spyOn(window.navigator, 'language', 'get').mockImplementation(() => systemLanguages[0] ?? '');
  h.strings = {};
  h.docsUrl = undefined;
  window.localStorage.clear();
  useOnboardingStore.setState({ languageChosen: false });
  h.setLocale.mockClear();
  h.current = 'en';
  h.locales = [...BUILT_IN, ...USER_SUPPLIED];
  getStarterPacks.mockReset();
  getStarterPacks.mockResolvedValue({ ok: true, value: [] });
  // No `network` bridge by default, matching most of these tests: the store
  // never loads, so the network step is skipped exactly as it always was
  // before that step existed (see `useNetworkStore`'s doc comment).
  useNetworkStore.setState({ allowWebRequests: false, loaded: false });
  (window as unknown as { electron?: unknown }).electron = {
    moduleManager: { getStarterPacks },
  };
  // The readiness signal is a one-shot module singleton with no reset, so the
  // "waits for catalogs" path cannot be exercised per-test here; it is covered
  // by `localeCatalogsReady.test.ts`. Open the gate so these tests can get at
  // the dialog at all.
  markLocaleCatalogsReady();
});

describe('LanguageFirstRun', () => {
  it('opens on a fresh install', async () => {
    render(<LanguageFirstRun />);
    expect(await screen.findByTestId('first-run-language-dialog')).toBeInTheDocument();
  });

  it('makes the app behind the dialog inert while open and restores it after', async () => {
    const { rerender } = render(
      <div data-testid="root">
        <main data-testid="app-behind"><button>behind</button></main>
        <LanguageFirstRun />
      </div>,
    );
    await screen.findByTestId('first-run-language-dialog');
    await waitFor(() => expect(screen.getByTestId('app-behind')).toHaveAttribute('inert'));
    expect(screen.getByTestId('first-run-language-backdrop')).not.toHaveAttribute('inert');
    // Closing (unmounting) the dialog must give the page back.
    rerender(
      <div data-testid="root">
        <main data-testid="app-behind"><button>behind</button></main>
      </div>,
    );
    expect(screen.getByTestId('app-behind')).not.toHaveAttribute('inert');
  });

  it('renders nothing once the language question has been answered', () => {
    useOnboardingStore.setState({ languageChosen: true });
    render(<LanguageFirstRun />);
    expect(screen.queryByTestId('first-run-language-dialog')).not.toBeInTheDocument();
  });

  it('offers English but none of the other shipped catalogs', async () => {
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');

    expect(screen.getByTestId('first-run-language-en')).toBeInTheDocument();
    // Machine-drafted catalogs that ship with the app are withheld until a
    // native speaker has reviewed them.
    for (const code of ['es', 'hi', 'zh-Hans', 'ru']) {
      expect(screen.queryByTestId(`first-run-language-${code}`)).not.toBeInTheDocument();
    }
  });

  it("keeps a user's own dropped-in locale reachable behind the disclosure", async () => {
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');

    // Not a supported *content* language, so it is not in the headline list...
    expect(screen.queryByTestId('first-run-language-fr')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('first-run-language-more'));
    // ...but hiding a translation the user installed themselves would be a
    // regression, so it must still be there.
    expect(screen.getByTestId('first-run-language-fr')).toBeInTheDocument();
    expect(screen.getByTestId('first-run-language-de')).toBeInTheDocument();
  });

  it('moves focus to the first revealed language when "More languages" is used', async () => {
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');

    await userEvent.click(screen.getByTestId('first-run-language-more'));

    expect(screen.queryByTestId('first-run-language-more')).not.toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    const radios = screen.getAllByRole('radio');
    const firstNew = radios.find((r) => r.getAttribute('data-testid') === 'first-run-language-fr' || r.getAttribute('data-testid') === 'first-run-language-de');
    expect(document.activeElement).toBe(firstNew);
  });

  it('is a single Tab stop and moves between languages with the arrow keys', async () => {
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');
    await userEvent.click(screen.getByTestId('first-run-language-more'));

    const radios = screen.getAllByRole('radio');
    expect(radios.length).toBeGreaterThan(2);
    expect(radios.filter((r) => r.getAttribute('tabindex') === '0')).toHaveLength(1);
    expect(screen.getByTestId('first-run-language-en')).toHaveAttribute('tabindex', '0');

    screen.getByTestId('first-run-language-en').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');
    expect(radios[1]).toHaveAttribute('tabindex', '0');
    expect(screen.getByTestId('first-run-language-en')).toHaveAttribute('tabindex', '-1');
  });

  it('marks draft translations so we never imply a review that did not happen', async () => {
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');
    await userEvent.click(screen.getByTestId('first-run-language-more'));

    expect(screen.getByTestId('first-run-language-fr')).toHaveTextContent('Preview');
    expect(screen.getByTestId('first-run-language-de')).not.toHaveTextContent('Preview');
    expect(screen.getByTestId('first-run-language-en')).not.toHaveTextContent('Preview');
  });

  it('marks a beta locale with the same Preview label as a draft one', async () => {
    h.locales = [
      ...BUILT_IN,
      { code: 'pt-BR', name: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)', status: 'beta', direction: 'ltr' },
    ];
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');
    // `pt` is a supported content language, so pt-BR is headlined, not hidden.
    expect(screen.getByTestId('first-run-language-pt-BR')).toHaveTextContent('Preview');
  });

  it('switches locale and records the answer on continue', async () => {
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');

    await userEvent.click(screen.getByTestId('first-run-language-more'));
    await userEvent.click(screen.getByTestId('first-run-language-fr'));
    await userEvent.click(screen.getByTestId('first-run-language-continue'));

    await waitFor(() => expect(h.setLocale).toHaveBeenCalledWith('fr'));
    expect(useOnboardingStore.getState().languageChosen).toBe(true);
    expect(window.localStorage.getItem(LANGUAGE_CHOSEN_STORAGE_KEY)).toBe('true');
  });

  it('does not call setLocale when the highlighted language is already active', async () => {
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');
    await userEvent.click(screen.getByTestId('first-run-language-continue'));
    await waitFor(() => expect(useOnboardingStore.getState().languageChosen).toBe(true));
    expect(h.setLocale).not.toHaveBeenCalled();
  });

  it('still records the answer when switching locale throws', async () => {
    // A failed switch must not trap the user inside the dialog.
    h.setLocale.mockRejectedValueOnce(new Error('catalog missing'));
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');
    await userEvent.click(screen.getByTestId('first-run-language-more'));
    await userEvent.click(screen.getByTestId('first-run-language-de'));
    await userEvent.click(screen.getByTestId('first-run-language-continue'));
    await waitFor(() => expect(useOnboardingStore.getState().languageChosen).toBe(true));
  });

  describe('when English is the only language on offer', () => {
    beforeEach(() => {
      // No user-supplied catalogs: the shipped set collapses to `en` alone.
      h.locales = [...BUILT_IN];
    });

    it('skips the dead one-item question and opens on the content step', async () => {
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');

      // No radio group at all - not a group with a single, unanswerable row.
      expect(screen.queryByTestId('first-run-language-en')).not.toBeInTheDocument();
      expect(screen.queryByTestId('first-run-language-continue')).not.toBeInTheDocument();
      expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
    });

    it('still commits the answer and asks for that language’s content', async () => {
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-packs-empty');

      await waitFor(() => expect(useOnboardingStore.getState().languageChosen).toBe(true));
      expect(getStarterPacks).toHaveBeenCalledWith('en');
      // Already the active locale; there is nothing to switch to.
      expect(h.setLocale).not.toHaveBeenCalled();
    });
  });

  describe('the content step', () => {
    it('shows the honest empty state when the language has no packs', async () => {
      // The expected case for most languages: no translation confirmed to be
      // public domain.
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
    });

    it('lists the packs offered for the chosen language', async () => {
      getStarterPacks.mockResolvedValue({
        ok: true,
        value: [
          {
            pack_id: 'starter-fr',
            languages: ['fr'],
            name: 'French Starter',
            description: 'Louis Segond 1910.',
            version: '1.0.0',
            module_ids: ['ls1910', 'strongsgreek'],
            source: { catalogId: 1, catalogName: 'Official', verifiedOfficial: true },
          },
        ],
      });
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await userEvent.click(screen.getByTestId('first-run-language-more'));
      await userEvent.click(screen.getByTestId('first-run-language-fr'));
      await userEvent.click(screen.getByTestId('first-run-language-continue'));

      expect(await screen.findByTestId('first-run-pack-starter-fr')).toHaveTextContent('French Starter');
      expect(getStarterPacks).toHaveBeenCalledWith('fr');
    });

    it('offers the Russian starter pack in a ru UI while English stays in the language list', async () => {
      h.locales = [
        { code: 'en', name: 'English', nativeName: 'English', status: 'complete', direction: 'ltr' },
        { code: 'ru', name: 'Russian', nativeName: 'Русский', status: 'beta', direction: 'ltr' },
        { code: 'pt-BR', name: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)', status: 'beta', direction: 'ltr' },
      ];
      h.current = 'ru';
      getStarterPacks.mockImplementation(async (code: string) => ({
        ok: true,
        value:
          code === 'ru'
            ? [{
                pack_id: 'starter-ru',
                languages: ['ru'],
                name: 'Russian Starter',
                description: 'Synodal Bible.',
                version: '1.0.0',
                module_ids: ['synodal'],
                source: { catalogId: 2, catalogName: 'Official (ru)', verifiedOfficial: true },
              }]
            : [],
      }));
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      // English is still a row in the list; pt-BR is headlined as the pt content language.
      expect(screen.getByTestId('first-run-language-en')).toBeInTheDocument();
      expect(screen.getByTestId('first-run-language-pt-BR')).toBeInTheDocument();
      expect(screen.queryByTestId('first-run-language-more')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      expect(await screen.findByTestId('first-run-pack-starter-ru')).toHaveTextContent('Russian Starter');
      expect(getStarterPacks).toHaveBeenCalledWith('ru');
    });

    describe('when the catalog has no starter packs', () => {
      const searchModules = vi.fn();
      const RECOMMENDED = [
        { module_id: 'strongs', module_type: 'dictionary', name: "Strong's", license: 'Public Domain', download_size_bytes: 1_000_000 },
        { module_id: 'kjv', module_type: 'bible', name: 'King James Version', license: 'Public Domain', download_size_bytes: 5_000_000 },
      ];

      beforeEach(() => {
        searchModules.mockReset().mockResolvedValue({ ok: true, value: [] });
        (window as unknown as { electron?: unknown }).electron = {
          moduleManager: { getStarterPacks, searchModules },
        };
      });

      async function continueWithDefaultLanguage() {
        render(<LanguageFirstRun />);
        await screen.findByTestId('first-run-language-dialog');
        await userEvent.click(screen.getByTestId('first-run-language-continue'));
      }

      it('offers the recommended modules for the language, Bible first', async () => {
        searchModules.mockResolvedValue({ ok: true, value: RECOMMENDED });
        await continueWithDefaultLanguage();

        const card = await screen.findByTestId('first-run-pack-recommended');
        expect(screen.queryByTestId('first-run-packs-empty')).not.toBeInTheDocument();
        expect(searchModules).toHaveBeenCalledWith({ languageCode: 'en', recommended: true });
        const rows = card.querySelectorAll('li[data-testid^="first-run-pack-module-"]');
        expect(Array.from(rows).map((r) => r.getAttribute('data-testid'))).toEqual([
          'first-run-pack-module-kjv',
          'first-run-pack-module-strongs',
        ]);
        // Not from a signed pack, so it must not claim the verified badge.
        expect(screen.queryByTestId('first-run-pack-verified-recommended')).not.toBeInTheDocument();
      });

      it('installs them through the same Install flow', async () => {
        const installModule = vi.fn().mockResolvedValue(true);
        const loadInstalledModules = vi.fn().mockResolvedValue(undefined);
        useModuleStore.setState({ installModule, loadInstalledModules });
        searchModules.mockResolvedValue({ ok: true, value: RECOMMENDED });
        await continueWithDefaultLanguage();

        await userEvent.click(await screen.findByTestId('first-run-pack-install-recommended'));

        await waitFor(() => expect(installModule).toHaveBeenCalledTimes(2));
        expect(installModule).toHaveBeenNthCalledWith(1, 'kjv', undefined);
        expect(installModule).toHaveBeenNthCalledWith(2, 'strongs', undefined);
        expect(await screen.findByTestId('first-run-pack-installed-recommended')).toBeInTheDocument();
      });

      it('lets the reader untick modules, and installs only the ticked ones', async () => {
        const installModule = vi.fn().mockResolvedValue(true);
        const loadInstalledModules = vi.fn().mockResolvedValue(undefined);
        useModuleStore.setState({ installModule, loadInstalledModules });
        searchModules.mockResolvedValue({ ok: true, value: RECOMMENDED });
        await continueWithDefaultLanguage();

        // Everything starts ticked, so the one-click path still works.
        const strongs = await screen.findByTestId('first-run-pack-module-check-strongs');
        expect(strongs).toBeChecked();
        expect(screen.getByTestId('first-run-pack-summary-recommended')).toHaveTextContent('2 of 2 selected');

        await userEvent.click(strongs);
        expect(strongs).not.toBeChecked();
        expect(screen.getByTestId('first-run-pack-summary-recommended')).toHaveTextContent('1 of 2 selected');

        await userEvent.click(screen.getByTestId('first-run-pack-install-recommended'));
        await waitFor(() => expect(installModule).toHaveBeenCalledTimes(1));
        expect(installModule).toHaveBeenCalledWith('kjv', undefined);
      });

      it('disables Install when nothing is ticked, and Select all brings everything back', async () => {
        searchModules.mockResolvedValue({ ok: true, value: RECOMMENDED });
        await continueWithDefaultLanguage();

        await userEvent.click(await screen.findByTestId('first-run-pack-toggle-all-recommended'));
        expect(screen.getByTestId('first-run-pack-install-recommended')).toBeDisabled();
        expect(screen.getByTestId('first-run-pack-summary-recommended')).toHaveTextContent('0 of 2 selected');

        await userEvent.click(screen.getByTestId('first-run-pack-toggle-all-recommended'));
        expect(screen.getByTestId('first-run-pack-install-recommended')).toBeEnabled();
        expect(screen.getByTestId('first-run-pack-summary-recommended')).toHaveTextContent('2 of 2 selected');
      });

      it('shows the honest empty state only when the modules are empty too', async () => {
        await continueWithDefaultLanguage();
        expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
        expect(screen.queryByTestId('first-run-pack-recommended')).not.toBeInTheDocument();
        expect(searchModules).toHaveBeenCalled();
      });

      it('shows the empty state when the module lookup fails', async () => {
        searchModules.mockRejectedValue(new Error('offline'));
        await continueWithDefaultLanguage();
        expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
      });

      it('prefers packs over recommended modules when both exist', async () => {
        getStarterPacks.mockResolvedValue({
          ok: true,
          value: [
            {
              pack_id: 'starter-en',
              languages: ['en'],
              name: 'English Starter',
              description: 'KJV.',
              version: '1.0.0',
              module_ids: ['kjv'],
              source: { catalogId: 1, catalogName: 'Official', verifiedOfficial: true },
            },
          ],
        });
        searchModules.mockResolvedValue({ ok: true, value: RECOMMENDED });
        await continueWithDefaultLanguage();

        expect(await screen.findByTestId('first-run-pack-starter-en')).toBeInTheDocument();
        expect(screen.queryByTestId('first-run-pack-recommended')).not.toBeInTheDocument();
        expect(searchModules).not.toHaveBeenCalled();
      });
    });

    describe('with a regional locale', () => {
      it('falls back from en-US to en for both lookups', async () => {
        const searchModules = vi.fn().mockImplementation(async (filter: { languageCode: string }) => ({
          ok: true,
          value:
            filter.languageCode === 'en'
              ? [{ module_id: 'kjv', module_type: 'bible', name: 'King James Version', license: 'Public Domain', download_size_bytes: 1 }]
              : [],
        }));
        (window as unknown as { electron?: unknown }).electron = {
          moduleManager: { getStarterPacks, searchModules },
        };
        h.locales = [
          { code: 'en-US', name: 'English (US)', nativeName: 'English (US)', status: 'complete', direction: 'ltr' },
          ...BUILT_IN,
        ];
        h.current = 'en-US';

        render(<LanguageFirstRun />);
        await screen.findByTestId('first-run-language-dialog');
        await userEvent.click(screen.getByTestId('first-run-language-continue'));

        expect(await screen.findByTestId('first-run-pack-recommended')).toBeInTheDocument();
        // Packs: full code first, then the base language.
        expect(getStarterPacks.mock.calls.map((c) => c[0])).toEqual(['en-US', 'en']);
        expect(searchModules.mock.calls.map((c) => c[0].languageCode)).toEqual(['en-US', 'en']);
      });
    });

    it('falls back to the empty state when the pack lookup fails', async () => {
      // Offline, no catalog configured, IPC unavailable - all the same to the
      // user, and none of them is an error worth showing.
      getStarterPacks.mockRejectedValue(new Error('offline'));
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
    });

    it('falls back to the empty state when there is no IPC bridge at all', async () => {
      (window as unknown as { electron?: unknown }).electron = undefined;
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
    });

    it('records the answer once the flow is closed', async () => {
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      await screen.findByTestId('first-run-packs-empty');
      await userEvent.click(screen.getByTestId('first-run-language-done'));
      await waitFor(() =>
        expect(screen.queryByTestId('first-run-language-dialog')).not.toBeInTheDocument()
      );
    });
  });

  describe('the network step', () => {
    const getAllowWebRequests = vi.fn();
    const setAllowWebRequests = vi.fn();
    const refreshAllCatalogs = vi.fn();

    beforeEach(() => {
      getAllowWebRequests.mockReset().mockResolvedValue({ ok: true, value: false });
      setAllowWebRequests.mockReset();
      refreshAllCatalogs.mockReset().mockResolvedValue({ ok: true, value: [] });
      (window as unknown as { electron?: unknown }).electron = {
        moduleManager: { getStarterPacks, refreshAllCatalogs },
        network: { getAllowWebRequests, setAllowWebRequests },
      };
    });

    /** Render, answer the language question, and wait for the store's `load()`
     * (fired on mount) to resolve before the language step's Continue click -
     * otherwise the decision reads an unresolved store and (correctly, per its
     * own fail-safe) skips straight to content. */
    async function continueToNetworkStep() {
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await waitFor(() => expect(useNetworkStore.getState().loaded).toBe(true));
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      await screen.findByTestId('first-run-network-body');
    }

    it('is shown when the network is confirmed off', async () => {
      await continueToNetworkStep();
      expect(screen.getByTestId('first-run-network-body')).toBeInTheDocument();
    });

    it('is skipped when the network is already on', async () => {
      getAllowWebRequests.mockResolvedValue({ ok: true, value: true });
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await waitFor(() => expect(useNetworkStore.getState().loaded).toBe(true));
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
      expect(screen.queryByTestId('first-run-network-body')).not.toBeInTheDocument();
    });

    it('going online with a confirmed dialog refreshes the catalog, then shows content', async () => {
      setAllowWebRequests.mockResolvedValue({ ok: true, value: true });
      await continueToNetworkStep();

      await userEvent.click(screen.getByTestId('first-run-network-go-online'));

      expect(setAllowWebRequests).toHaveBeenCalledWith(true);
      await waitFor(() => expect(refreshAllCatalogs).toHaveBeenCalled());
      expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
    });

    it('a cancelled confirmation dialog leaves the step exactly as it was', async () => {
      setAllowWebRequests.mockResolvedValue({ ok: true, value: false });
      await continueToNetworkStep();

      await userEvent.click(screen.getByTestId('first-run-network-go-online'));

      expect(setAllowWebRequests).toHaveBeenCalledWith(true);
      expect(refreshAllCatalogs).not.toHaveBeenCalled();
      expect(screen.getByTestId('first-run-network-body')).toBeInTheDocument();
    });

    it('"Stay offline" ends the first-run flow without a third dialog', async () => {
      await continueToNetworkStep();

      await userEvent.click(screen.getByTestId('first-run-network-stay-offline'));

      await waitFor(() => expect(screen.queryByTestId('first-run-network-body')).not.toBeInTheDocument());
      expect(screen.queryByTestId('first-run-packs-offline-body')).not.toBeInTheDocument();
      expect(screen.queryByTestId('first-run-packs-go-online')).not.toBeInTheDocument();
      expect(setAllowWebRequests).not.toHaveBeenCalled();
    });

    describe('installing from files instead', () => {
      const installFromFile = vi.fn();
      const invoke = vi.fn();

      beforeEach(() => {
        installFromFile.mockReset();
        invoke.mockReset().mockResolvedValue(undefined);
        h.docsUrl = 'https://docs.example.org/desktop/';
        (window as unknown as { electron?: unknown }).electron = {
          moduleManager: { getStarterPacks, refreshAllCatalogs, installFromFile },
          network: { getAllowWebRequests, setAllowWebRequests },
          ipcRenderer: { invoke },
        };
      });

      it('is offered beside Go online / Stay offline, without touching the network', async () => {
        await continueToNetworkStep();
        expect(screen.getByTestId('first-run-network-files')).toBeInTheDocument();
        expect(screen.getByTestId('first-run-network-install-from-files')).toHaveTextContent('Install from files instead…');
        expect(screen.getByTestId('first-run-network-stay-offline')).toBeInTheDocument();
        expect(screen.getByTestId('first-run-network-go-online')).toBeInTheDocument();
        expect(setAllowWebRequests).not.toHaveBeenCalled();
      });

      it('points at the docs site download page, opened in the browser', async () => {
        await continueToNetworkStep();
        const link = screen.getByTestId('first-run-network-files-link');
        expect(link).toHaveAttribute('href', 'https://docs.example.org/download/#offline-downloads');
        await userEvent.click(link);
        expect(invoke).toHaveBeenCalledWith('app:open-external', 'https://docs.example.org/download/#offline-downloads');
      });

      it('drops the link, but keeps the explanation, when no docs site is configured', async () => {
        h.docsUrl = undefined;
        await continueToNetworkStep();
        expect(screen.getByTestId('first-run-network-files-body')).toBeInTheDocument();
        expect(screen.queryByTestId('first-run-network-files-link')).not.toBeInTheDocument();
      });

      it('runs the module install-from-file flow and reports a pack install', async () => {
        const loadInstalledModules = vi.fn().mockResolvedValue(undefined);
        useModuleStore.setState({ loadInstalledModules });
        installFromFile.mockResolvedValue({
          ok: true,
          value: {
            kind: 'batch',
            summary: { found: 3, installed: [{}, {}, {}], failed: [], skipped: [], upToDate: [] },
          },
        });
        await continueToNetworkStep();

        await userEvent.click(screen.getByTestId('first-run-network-install-from-files'));

        expect(installFromFile).toHaveBeenCalledTimes(1);
        expect(await screen.findByTestId('first-run-network-install-from-files-result')).toHaveTextContent(
          'Installed 3 module(s).'
        );
        expect(loadInstalledModules).toHaveBeenCalled();
        // Still on the network step, and still offline.
        expect(screen.getByTestId('first-run-network-body')).toBeInTheDocument();
        expect(setAllowWebRequests).not.toHaveBeenCalled();
      });

      it('says nothing when the picker is cancelled', async () => {
        installFromFile.mockResolvedValue({ ok: true, value: null });
        await continueToNetworkStep();
        await userEvent.click(screen.getByTestId('first-run-network-install-from-files'));
        await waitFor(() => expect(installFromFile).toHaveBeenCalled());
        await waitFor(() => expect(screen.getByTestId('first-run-network-install-from-files')).toBeEnabled());
        expect(screen.queryByTestId('first-run-network-install-from-files-result')).not.toBeInTheDocument();
      });

      it('shows a failed install as an error', async () => {
        installFromFile.mockResolvedValue({ ok: false, error: { message: 'Not a module file' } });
        await continueToNetworkStep();
        await userEvent.click(screen.getByTestId('first-run-network-install-from-files'));
        const result = await screen.findByTestId('first-run-network-install-from-files-result');
        expect(result).toHaveTextContent('Could not install: Not a module file');
        expect(result).toHaveClass('text-danger');
      });
    });
  });

  describe('installing a starter pack', () => {
    const getStarterPackModules = vi.fn();
    const installModule = vi.fn();
    const loadInstalledModules = vi.fn();

    const PACK = {
      pack_id: 'starter-fr',
      languages: ['fr'],
      name: 'French Starter',
      description: 'Louis Segond 1910.',
      version: '1.0.0',
      module_ids: ['ls1910', 'strongsgreek'],
      source: { catalogId: 1, catalogName: 'Official', verifiedOfficial: true },
    };
    const MODULES = [
      { module_id: 'ls1910', abbreviation: 'LS1910', name: 'Louis Segond 1910', license: 'Public Domain', download_size_bytes: 5_000_000 },
      { module_id: 'strongsgreek', abbreviation: 'StrongsGreek', name: "Strong's Greek", license: 'Public Domain', download_size_bytes: 1_000_000 },
    ];

    beforeEach(async () => {
      getStarterPacks.mockResolvedValue({ ok: true, value: [PACK] });
      getStarterPackModules.mockReset().mockResolvedValue({ ok: true, value: { pack: PACK, modules: MODULES } });
      installModule.mockReset().mockResolvedValue(true);
      loadInstalledModules.mockReset().mockResolvedValue(undefined);
      useModuleStore.setState({ installModule, loadInstalledModules, installedModules: [] });
      (window as unknown as { electron?: unknown }).electron = {
        moduleManager: { getStarterPacks, getStarterPackModules },
      };
    });

    async function openPackList() {
      render(<LanguageFirstRun />);
      await screen.findByTestId('first-run-language-dialog');
      await userEvent.click(screen.getByTestId('first-run-language-more'));
      await userEvent.click(screen.getByTestId('first-run-language-fr'));
      await userEvent.click(screen.getByTestId('first-run-language-continue'));
      await screen.findByTestId('first-run-pack-starter-fr');
    }

    it('shows the verified badge, since every offered pack comes from the verified official catalog', async () => {
      await openPackList();
      expect(screen.getByTestId('first-run-pack-verified-starter-fr')).toHaveTextContent(
        'Verified: signed by Keep Thy Heart'
      );
    });

    it('shows every module’s licence and size before the Install click', async () => {
      await openPackList();

      const row = await screen.findByTestId('first-run-pack-module-ls1910');
      expect(row).toHaveTextContent('Louis Segond 1910');
      expect(row).toHaveTextContent('Public Domain');
      expect(installModule).not.toHaveBeenCalled();
    });

    it('the Install button installs every module in the pack', async () => {
      await openPackList();
      await screen.findByTestId('first-run-pack-module-ls1910');

      await userEvent.click(screen.getByTestId('first-run-pack-install-starter-fr'));

      await waitFor(() => expect(installModule).toHaveBeenCalledTimes(2));
      // Scoped to the pack's own catalog id, not resolved across every
      // enabled catalog - see `ModuleCatalogService.getModuleInfo`'s doc.
      expect(installModule).toHaveBeenNthCalledWith(1, 'ls1910', 1);
      expect(installModule).toHaveBeenNthCalledWith(2, 'strongsgreek', 1);
      expect(await screen.findByTestId('first-run-pack-installed-starter-fr')).toBeInTheDocument();
      expect(loadInstalledModules).toHaveBeenCalled();
    });

    it('lists a partial failure and points at the Module Manager', async () => {
      installModule.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      await openPackList();
      await screen.findByTestId('first-run-pack-module-ls1910');

      await userEvent.click(screen.getByTestId('first-run-pack-install-starter-fr'));

      const failed = await screen.findByTestId('first-run-pack-failed-starter-fr');
      expect(failed).toHaveTextContent("Strong's Greek");
      expect(failed).not.toHaveTextContent('Louis Segond 1910');
    });

    it('shows a module that is already installed, but does not install it again', async () => {
      useModuleStore.setState({
        installedModules: [{ module_id: 7, abbreviation: 'ls1910' } as never],
      });
      await openPackList();

      const row = await screen.findByTestId('first-run-pack-module-ls1910');
      expect(row).toHaveTextContent('Already installed');
      expect(screen.getByTestId('first-run-pack-module-check-ls1910')).not.toBeChecked();
      expect(screen.getByTestId('first-run-pack-module-check-ls1910')).toBeDisabled();

      await userEvent.click(screen.getByTestId('first-run-pack-install-starter-fr'));

      await waitFor(() => expect(installModule).toHaveBeenCalledTimes(1));
      expect(installModule).toHaveBeenCalledWith('strongsgreek', 1);
      expect(await screen.findByTestId('first-run-pack-installed-starter-fr')).toBeInTheDocument();
    });

    it('holds "Start reading" while installing, with a link to start now', async () => {
      const pending: Array<(ok: boolean) => void> = [];
      installModule.mockImplementation(() => new Promise<boolean>((resolve) => pending.push(resolve)));
      await openPackList();
      await screen.findByTestId('first-run-pack-module-ls1910');

      await userEvent.click(screen.getByTestId('first-run-pack-install-starter-fr'));

      const busy = await screen.findByTestId('first-run-language-installing');
      expect(busy).toBeDisabled();
      expect(busy).toHaveTextContent('Installing… (1 of 2)');
      expect(screen.queryByTestId('first-run-language-done')).not.toBeInTheDocument();
      expect(screen.getByTestId('first-run-start-reading-now')).toHaveTextContent(
        'Start reading now — the rest will keep installing in the background'
      );

      pending[0](true);
      await waitFor(() => expect(screen.getByTestId('first-run-language-installing')).toHaveTextContent('Installing… (2 of 2)'));
      pending[1](true);

      // Finished: the ordinary way out comes back.
      expect(await screen.findByTestId('first-run-language-done')).toBeEnabled();
      expect(screen.queryByTestId('first-run-start-reading-now')).not.toBeInTheDocument();
    });

    it('"Start reading now" closes the dialog and the install carries on', async () => {
      const pending: Array<(ok: boolean) => void> = [];
      installModule.mockImplementation(() => new Promise<boolean>((resolve) => pending.push(resolve)));
      await openPackList();
      await screen.findByTestId('first-run-pack-module-ls1910');
      await userEvent.click(screen.getByTestId('first-run-pack-install-starter-fr'));

      await userEvent.click(await screen.findByTestId('first-run-start-reading-now'));

      expect(screen.queryByTestId('first-run-language-dialog')).not.toBeInTheDocument();
      expect(useOnboardingStore.getState().languageChosen).toBe(true);

      pending[0](true);
      await waitFor(() => expect(installModule).toHaveBeenCalledTimes(2));
      expect(installModule).toHaveBeenLastCalledWith('strongsgreek', 1);
      pending[1](true);
      await waitFor(() => expect(loadInstalledModules).toHaveBeenCalled());
    });
  });
});

describe('LanguageFirstRun - system language', () => {
  it('switches to the OS language at once and asks only to confirm it', async () => {
    systemLanguages = ['de-DE', 'en-US'];
    render(<LanguageFirstRun />);

    const card = await screen.findByTestId('first-run-language-suggested');
    expect(card).toHaveTextContent('Deutsch');
    expect(h.setLocale).toHaveBeenCalledWith('de');
    // One obvious action, already focused so Enter accepts it.
    const confirm = screen.getByTestId('first-run-language-continue');
    expect(confirm).toHaveTextContent('Continue in Deutsch');
    await waitFor(() => expect(confirm).toHaveFocus());
    // The list is not on screen until the user asks for it.
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

    await userEvent.click(confirm);
    expect(useOnboardingStore.getState().languageChosen).toBe(true);
    expect(await screen.findByTestId('first-run-packs-empty')).toBeInTheDocument();
  });

  it('keeps a different language one deliberate step away', async () => {
    systemLanguages = ['de-DE'];
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-suggested');

    await userEvent.click(screen.getByTestId('first-run-language-change'));

    // The full list, with the detected language marked, selected and focused
    // (revealed even though it sits behind "More languages").
    const de = screen.getByTestId('first-run-language-de');
    expect(de).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('first-run-language-system-badge-de')).toHaveTextContent('System language');
    await waitFor(() => expect(de).toHaveFocus());
    expect(screen.getByTestId('first-run-language-continue')).toHaveTextContent(/^Continue$/);

    // The UI is in German now.
    h.current = 'de';
    h.setLocale.mockClear();
    await userEvent.click(screen.getByTestId('first-run-language-en'));
    await userEvent.click(screen.getByTestId('first-run-language-continue'));
    expect(h.setLocale).toHaveBeenCalledWith('en');
    expect(useOnboardingStore.getState().languageChosen).toBe(true);
  });

  it('labels the way out in English too when the UI is not in English', async () => {
    systemLanguages = ['de-DE'];
    h.current = 'de';
    h.strings['onboarding.language.chooseDifferent'] = 'Andere Sprache wählen';
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-suggested');
    const change = screen.getByTestId('first-run-language-change');
    expect(change.querySelector('[lang="en"]')).toHaveTextContent('Choose a different language');
  });

  it('suggests English on an English system, without switching anything', async () => {
    systemLanguages = ['en-GB'];
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-suggested');
    expect(screen.getByTestId('first-run-language-continue')).toHaveTextContent('Continue in English');
    expect(h.setLocale).not.toHaveBeenCalled();
  });

  it('shows the full list when the OS language is not offered', async () => {
    systemLanguages = ['ja-JP'];
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');
    expect(screen.queryByTestId('first-run-language-suggested')).not.toBeInTheDocument();
    expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    expect(h.setLocale).not.toHaveBeenCalled();
  });

  it('never suggests a withheld machine-drafted catalog', async () => {
    // `es` ships but is a built-in draft, so it is not offered at all.
    systemLanguages = ['es-MX'];
    render(<LanguageFirstRun />);
    await screen.findByTestId('first-run-language-dialog');
    expect(screen.queryByTestId('first-run-language-suggested')).not.toBeInTheDocument();
  });

  it('prefers a language already saved over the OS language', async () => {
    systemLanguages = ['de-DE'];
    window.localStorage.setItem('bible.ui.locale', 'fr');
    render(<LanguageFirstRun />);
    expect(await screen.findByTestId('first-run-language-suggested')).toHaveTextContent('Français');
    expect(h.setLocale).toHaveBeenCalledWith('fr');
  });
});
