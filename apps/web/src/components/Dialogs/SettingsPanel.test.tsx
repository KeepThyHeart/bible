/**
 * Component tests for SettingsPanel.
 *
 * Pattern: Store-connected settings panel with multiple tabs.
 * All stores (settingsStore, offlineStore, moduleStore, bibleStore) are mocked.
 * useStore is mocked to call the selector immediately (no subscription).
 * fetch is stubbed to avoid real network calls.
 */
import { featureFlags } from '../../utils/featureFlags';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import { webSettings } from '../../stores/settingsRegistry';

// ---- i18n ----------------------------------------------------------------
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));

const mockServerOffline = vi.hoisted(() => ({ value: false }));
const mockLocales = vi.hoisted(() => ({
  value: [
    { code: 'en', name: 'English', nativeName: 'English', status: 'complete', direction: 'ltr' },
  ] as Array<{ code: string; name: string; nativeName: string; status: string; direction: string }>,
}));

// ---- Store mock ----------------------------------------------------------
vi.mock('../../hooks/useStore', () => ({
  useStore: (_store: unknown, selector: () => unknown) => selector(),
}));

// ---- i18n module ---------------------------------------------------------
vi.mock('../../i18n', () => ({
  default: { language: 'en', changeLanguage: vi.fn() },
  syncDocumentLang: vi.fn(),
  changeLocale: vi.fn(),
  selectableLocaleInfos: () => mockLocales.value,
}));

// ---- Settings store -------------------------------------------------------
const mockAdjustAllFontSizes = vi.fn();
const mockSetFontSize = vi.fn();
const mockSetTheme = vi.fn();
const mockSetFontScheme = vi.fn();
const mockSetWordsOfChristInRed = vi.fn();
const mockSetShowCommentaryOverview = vi.fn();
const mockToggleTopicalModule = vi.fn();
const mockSetSwipeChaptersEnabled = vi.fn();
const mockSetSwipeChapterThresholdPx = vi.fn();
const mockSetSwipeCommentaryVerseThresholdPx = vi.fn();
const mockResetToDefaults = vi.fn();
const mockResetTextSettings = vi.fn();
const mockSetStudyFontSize = vi.fn();
const mockSetStudyLineHeight = vi.fn();

vi.mock('../../stores/settingsStore', () => ({
  FONT_SCHEMES: [
    { id: 'classic', label: 'Classic', headingFont: 'Georgia', contentFont: 'Georgia', group: 'recommended' },
  ],
  settingsStore: {
    get theme() { return 'light'; },
    get fontSize() { return 18; },
    get lineHeight() { return 1.8; },
    get studyLineHeight() { return 1.6; },
    get studyFontSize() { return 15; },
    get uiFontSize() { return 14; },
    get fontSchemeId() { return 'classic'; },
    get wordsOfChristInRed() { return true; },
    get excludedTopicalModules() { return []; },
    get showCommentaryOverview() { return true; },
    get swipeChaptersEnabled() { return true; },
    get swipeChapterThresholdPx() { return 100; },
    get swipeCommentaryVerseThresholdPx() { return 100; },
    get serverOfflineDownloads() { return mockServerOffline.value; },
    get leftHandedMode() { return false; },
    adjustAllFontSizes: (...args: unknown[]) => mockAdjustAllFontSizes(...args),
    setFontSize: (...args: unknown[]) => mockSetFontSize(...args),
    setTheme: (...args: unknown[]) => mockSetTheme(...args),
    setFontScheme: (...args: unknown[]) => mockSetFontScheme(...args),
    setWordsOfChristInRed: (...args: unknown[]) => mockSetWordsOfChristInRed(...args),
    setShowCommentaryOverview: (...args: unknown[]) => mockSetShowCommentaryOverview(...args),
    toggleTopicalModule: (...args: unknown[]) => mockToggleTopicalModule(...args),
    setSwipeChaptersEnabled: (...args: unknown[]) => mockSetSwipeChaptersEnabled(...args),
    setSwipeChapterThresholdPx: (...args: unknown[]) => mockSetSwipeChapterThresholdPx(...args),
    setSwipeCommentaryVerseThresholdPx: (...args: unknown[]) => mockSetSwipeCommentaryVerseThresholdPx(...args),
    resetToDefaults: () => mockResetToDefaults(),
    resetTextSettings: () => mockResetTextSettings(),
    setStudyFontSize: (...args: unknown[]) => mockSetStudyFontSize(...args),
    setUiFontSize: vi.fn(),
    setLineHeight: vi.fn(),
    setStudyLineHeight: (...args: unknown[]) => mockSetStudyLineHeight(...args),
    setLeftHandedMode: vi.fn(),
  },
}));

vi.mock('../../stores/offlineStore', () => ({
  offlineStore: {
    get enabled() { return false; },
    get downloadedModules() { return []; },
    get isOnline() { return true; },
    get storageUsed() { return 0; },
    get activeDownloads() { return new Map(); },
    setEnabled: vi.fn(),
    updateStorageInfo: vi.fn(),
    isModuleDownloaded: () => false,
  },
}));

vi.mock('../../stores/moduleStore', () => ({
  moduleStore: {
    get availableModules() { return []; },
    getSemanticIndexInfo: () => Promise.resolve({ available: false, sizeBytes: 0 }),
  },
}));

vi.mock('../../stores/bibleStore', () => ({
  bibleStore: {
    get tabs() { return []; },
  },
}));

vi.mock('../../offline/sharedInstances', () => ({
  offlineStorageManager: {
    getStorageInfo: () => Promise.resolve({ used: 0, quota: 0 }),
    downloadModule: vi.fn(),
    removeModule: vi.fn(),
    downloadSemanticIndex: vi.fn(),
  },
}));

vi.mock('../../utils/apiUrl', () => ({
  API_BASE: '',
}));

vi.mock('../../themes/themeRegistry', () => ({
  THEME_LIST: [
    { id: 'light', name: 'Light', swatch: { bg: '#fff', fg: '#000', accent: '#00f' } },
    { id: 'dark', name: 'Dark', swatch: { bg: '#000', fg: '#fff', accent: '#0ff' } },
  ],
}));

// Stub fetch
global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve([]) })) as unknown as typeof fetch;

import { SettingsPanel } from './SettingsPanel';
import { addBuiltinModule, reconcileModules } from '../../modules/moduleHost';
import { hostUiManifest } from '../../modules/host/ui';
import { downloadsManifest } from '../../modules/downloads/manifest';

// The tabs/tiles come from the host-ui manifest (production registers it via BUILTIN_MODULES).
addBuiltinModule(hostUiManifest);
addBuiltinModule(downloadsManifest); // the 'offline' tab comes from the downloads module
reconcileModules();

describe('SettingsPanel', () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ------------------------------------------------------------------
  // Open / closed state
  // ------------------------------------------------------------------
  it('renders nothing when isOpen is false', () => {
    const { container } = render(<SettingsPanel isOpen={false} onClose={onClose} />);
    expect(container.querySelector('.settings-panel')).toBeNull();
  });

  it('renders the panel when isOpen is true', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    expect(container.querySelector('.settings-panel')).toBeTruthy();
  });

  // ------------------------------------------------------------------
  // Close interactions
  // ------------------------------------------------------------------
  it('calls onClose when the close button is clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const closeBtn = container.querySelector<HTMLElement>('.settings-panel__close')!;
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalled();
  });

  it('calls onClose when the overlay is clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const overlay = container.querySelector<HTMLElement>('.settings-panel-overlay')!;
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not call onClose when clicking inside the panel', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const panel = container.querySelector<HTMLElement>('.settings-panel')!;
    fireEvent.click(panel);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('calls onClose when Escape key is pressed', () => {
    render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  // ------------------------------------------------------------------
  // Tab navigation
  // ------------------------------------------------------------------
  it('renders the sidebar tabs', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const tabs = container.querySelectorAll('.settings-panel__tab');
    expect(tabs.length).toBeGreaterThan(0);
  });

  it('shows text-size section by default', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    expect(container.querySelector('[data-section="text-size"]')).toBeTruthy();
  });

  it('switches to theme tab when clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const themeTab = container.querySelector<HTMLElement>('[data-tab="theme"]')!;
    fireEvent.click(themeTab);
    expect(container.querySelector('[data-section="theme"]')).toBeTruthy();
  });

  it('switches to modules tab when clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const modulesTab = container.querySelector<HTMLElement>('[data-tab="modules"]')!;
    fireEvent.click(modulesTab);
    expect(container.querySelector('[data-section="modules"]')).toBeTruthy();
  });

  it('switches to gestures tab when clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const gesturesTab = container.querySelector<HTMLElement>('[data-tab="gestures"]')!;
    fireEvent.click(gesturesTab);
    expect(container.querySelector('[data-section="gestures"]')).toBeTruthy();
  });

  it('renders gestures from the settings registry and writes changes back to it', () => {
    webSettings.reset();
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-tab="gestures"]')!);
    const swipe = screen.getByLabelText('settings.gestures.swipeChaptersEnabled') as HTMLInputElement;
    expect(swipe.checked).toBe(true);
    fireEvent.click(swipe);
    expect(webSettings.get('swipeChaptersEnabled')).toBe(false);
    expect((screen.getByLabelText('settings.gestures.swipeChaptersEnabled') as HTMLInputElement).checked).toBe(false);
    const threshold = screen.getByLabelText(/settings.gestures.swipeChapterThreshold/) as HTMLInputElement;
    expect(threshold.type).toBe('range');
    fireEvent.input(threshold, { target: { value: '250' } });
    expect(webSettings.get('swipeChapterThresholdPx')).toBe(250);
    webSettings.reset();
  });

  it('switches to about tab when clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const aboutTab = container.querySelector<HTMLElement>('[data-tab="about"]')!;
    fireEvent.click(aboutTab);
    expect(container.querySelector('[data-section="about"]')).toBeTruthy();
  });

  it('credits DB-IP in About only when usageStats is on', () => {
    const spy = vi.spyOn(featureFlags, 'isEnabled').mockImplementation((n: string) => n === 'usageStats');
    const { container, unmount } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-tab="about"]')!);
    const a = container.querySelector<HTMLAnchorElement>('[data-testid="about-geoip-credit"] a')!;
    expect(a.href).toContain('https://db-ip.com');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.target).toBe('_blank');
    unmount();
    spy.mockImplementation(() => false);
    const r2 = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.click(r2.container.querySelector<HTMLElement>('[data-tab="about"]')!);
    expect(r2.container.querySelector('[data-testid="about-geoip-credit"]')).toBeNull();
    spy.mockRestore();
  });

  it('renders the language picker from selectableLocaleInfos(), not a hard-coded option', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-tab="language"]')!);
    const options = container.querySelectorAll('.settings-select option');
    expect(options.length).toBe(1);
    expect(options[0].getAttribute('value')).toBe('en');
  });

  it('labels every non-complete locale "Preview" from its meta status, and English never', () => {
    const original = mockLocales.value;
    mockLocales.value = [
      ...original,
      { code: 'es', name: 'Spanish', nativeName: 'Español', status: 'beta', direction: 'ltr' },
      { code: 'ar', name: 'Arabic', nativeName: 'العربية', status: 'draft', direction: 'rtl' },
      { code: 'fr', name: 'French', nativeName: 'Français', status: 'complete', direction: 'ltr' },
    ];
    try {
      const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
      fireEvent.click(container.querySelector<HTMLElement>('[data-tab="language"]')!);
      const text = (code: string) =>
        container.querySelector(`.settings-select option[value="${code}"]`)!.textContent;
      // `t` is mocked to echo the key, so the key proves the Preview label is used.
      expect(text('es')).toBe('Español (settings.language.localePreviewBadge)');
      expect(text('ar')).toBe('العربية (settings.language.localePreviewBadge)');
      expect(text('en')).not.toContain('localePreviewBadge');
      // A reviewed language is unbadged once its status is `complete`.
      expect(text('fr')).toBe('Français');
    } finally {
      mockLocales.value = original;
    }
  });

  // ------------------------------------------------------------------
  // scrollToSection prop
  // ------------------------------------------------------------------
  it('opens on the theme tab when scrollToSection is "theme"', () => {
    const { container } = render(
      <SettingsPanel isOpen={true} onClose={onClose} scrollToSection="theme" />
    );
    expect(container.querySelector('[data-section="theme"]')).toBeTruthy();
  });

  it('opens on the text-size tab when scrollToSection is "bible-font"', () => {
    const { container } = render(
      <SettingsPanel isOpen={true} onClose={onClose} scrollToSection="bible-font" />
    );
    expect(container.querySelector('[data-section="text-size"]')).toBeTruthy();
  });

  // ------------------------------------------------------------------
  // Text size controls
  // ------------------------------------------------------------------
  it('renders the font size decrease button', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const fontSizeBtns = container.querySelectorAll<HTMLButtonElement>('.font-size-control__btn');
    expect(fontSizeBtns.length).toBeGreaterThan(0);
  });

  it('calls adjustAllFontSizes(-2) when the decrease button is clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const [decreaseBtn] = container.querySelectorAll<HTMLButtonElement>('.font-size-control__btn');
    fireEvent.click(decreaseBtn);
    expect(mockAdjustAllFontSizes).toHaveBeenCalledWith(-2);
  });

  it('calls adjustAllFontSizes(2) when the increase button is clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const btns = container.querySelectorAll<HTMLButtonElement>('.font-size-control__btn');
    fireEvent.click(btns[1]);
    expect(mockAdjustAllFontSizes).toHaveBeenCalledWith(2);
  });

  it('shows the advanced toggle button', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    expect(container.querySelector('.settings-panel__advanced-toggle')).toBeTruthy();
  });

  it('expands advanced section when the toggle is clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const toggle = container.querySelector<HTMLElement>('.settings-panel__advanced-toggle')!;
    fireEvent.click(toggle);
    expect(container.querySelector('.settings-panel__advanced-section')).toBeTruthy();
  });

  it('resets only the text settings from the Text Size tab', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const resetBtn = container.querySelector<HTMLElement>('[data-section="text-size"] .settings-panel__reset-btn')!;
    fireEvent.click(resetBtn);
    expect(mockResetTextSettings).toHaveBeenCalled();
    expect(mockResetToDefaults).not.toHaveBeenCalled();
  });

  // ------------------------------------------------------------------
  // Advanced +/- steppers
  // ------------------------------------------------------------------
  function openAdvanced(container: Element) {
    fireEvent.click(container.querySelector<HTMLElement>('.settings-panel__advanced-toggle')!);
    return container.querySelectorAll<HTMLElement>('.settings-panel__stepper');
  }

  it('gives every advanced slider a minus and a plus button', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const rows = openAdvanced(container);
    expect(rows.length).toBe(5);
    for (const row of Array.from(rows)) {
      expect(row.querySelectorAll('.settings-panel__stepper-btn').length).toBe(2);
      expect(row.querySelector('input[type="range"]')).toBeTruthy();
    }
  });

  it('steps the Study Text size by 1px per click', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const rows = openAdvanced(container);
    const [minus, plus] = Array.from(
      rows[1].querySelectorAll<HTMLButtonElement>('.settings-panel__stepper-btn')
    );
    fireEvent.click(plus);
    expect(mockSetStudyFontSize).toHaveBeenLastCalledWith(16); // 15 + 1
    fireEvent.click(minus);
    expect(mockSetStudyFontSize).toHaveBeenLastCalledWith(14); // 15 - 1
  });

  it('steps a line height by 0.1 without floating-point drift', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const rows = openAdvanced(container);
    const [, plus] = Array.from(
      rows[4].querySelectorAll<HTMLButtonElement>('.settings-panel__stepper-btn')
    );
    fireEvent.click(plus);
    expect(mockSetStudyLineHeight).toHaveBeenLastCalledWith(1.7); // 1.6 + 0.1
  });

  it('keeps the stepper value in a fixed-width cell so the buttons cannot move', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const rows = openAdvanced(container);
    for (const row of Array.from(rows)) {
      expect(row.querySelector('.settings-panel__stepper-value')).toBeTruthy();
      // The value lives in the label, never between the two buttons.
      expect(row.querySelector('.settings-panel__stepper-row .settings-panel__stepper-value')).toBeNull();
    }
  });

  // ------------------------------------------------------------------
  // Theme tab content
  // ------------------------------------------------------------------
  it('renders theme swatches when on theme tab', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const themeTab = container.querySelector<HTMLElement>('[data-tab="theme"]')!;
    fireEvent.click(themeTab);
    expect(container.querySelectorAll('.settings-panel__theme-swatch').length).toBeGreaterThan(0);
  });

  it('calls setTheme when a theme swatch is clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const themeTab = container.querySelector<HTMLElement>('[data-tab="theme"]')!;
    fireEvent.click(themeTab);
    const swatch = container.querySelector<HTMLElement>('.settings-panel__theme-swatch')!;
    fireEvent.click(swatch);
    expect(mockSetTheme).toHaveBeenCalled();
  });

  it('calls resetToDefaults when the reset button is clicked', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const themeTab = container.querySelector<HTMLElement>('[data-tab="theme"]')!;
    fireEvent.click(themeTab);
    const resetBtn = container.querySelector<HTMLElement>('.settings-panel__reset-btn')!;
    fireEvent.click(resetBtn);
    expect(mockResetToDefaults).toHaveBeenCalled();
  });

  // ------------------------------------------------------------------
  // Offline tab hidden when serverOfflineDownloads is false
  // ------------------------------------------------------------------
  it('does not render the offline tab when serverOfflineDownloads is false', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const offlineTab = container.querySelector('[data-tab="offline"]');
    expect(offlineTab).toBeNull();
  });

  // 0209 W3: accessible names and state.
  it('marks the active left-nav tab with aria-current and no other', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    expect(container.querySelector('[data-tab="text-size"]')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('[data-tab="theme"]')!.hasAttribute('aria-current')).toBe(false);
    fireEvent.click(container.querySelector<HTMLElement>('[data-tab="theme"]')!);
    expect(container.querySelector('[data-tab="theme"]')!.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('[data-tab="text-size"]')!.hasAttribute('aria-current')).toBe(false);
  });

  it('reports the Advanced toggle as expanded or collapsed', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    const toggle = container.querySelector<HTMLElement>('.settings-panel__advanced-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('gives colour-theme and font-scheme buttons a pressed state', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-tab="theme"]')!);
    expect(container.querySelector('[data-theme-id="light"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-theme-id="dark"]')!.getAttribute('aria-pressed')).toBe('false');
    const scheme = container.querySelector('.settings-panel__scheme-card')!;
    expect(scheme.getAttribute('aria-pressed')).toBe('true');
  });

  it('names the Language select after its visible section heading', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-tab="language"]')!);
    expect(screen.getByRole('combobox', { name: 'settings.language.title' })).toBeTruthy();
  });
});

describe('SettingsPanel sections with a parent tab (module fields inside Theme)', () => {
  const onClose = vi.fn();
  beforeAll(() => {
    addBuiltinModule({
      id: 'fixture-theme-child',
      platforms: ['web'],
      contributes: {
        settings: [{
          id: 'fixtureTheme',
          defs: [{
            key: 'fixtureThemeFlag', type: 'boolean', default: true, scope: 'device', group: 'fixtureTheme', order: 1,
            labelKey: 'fixture.themeFlag', label: 'Fixture theme flag',
          }],
        }],
        preferencesSections: [
          { id: 'fixture-child', title: { key: 'fixture.childTitle', fallback: 'Fixture child' }, order: 150, parent: 'theme', settingsGroup: 'fixtureTheme' },
        ],
      },
    });
    reconcileModules();
  });

  it('does not add a tab of its own', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    expect(container.querySelector('[data-tab="fixture-child"]')).toBeNull();
  });

  it('renders inside the Theme tab, with its heading and fields', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-tab="theme"]')!);
    const theme = container.querySelector('[data-section="theme"]')!;
    expect(theme.textContent).toContain('fixture.childTitle');
    expect(theme.querySelector('#settings-fixture-child-fixtureThemeFlag, [id^="settings-fixture-child"]')).toBeTruthy();
  });

  it('a deep link to the section opens the Theme tab', () => {
    const { container } = render(<SettingsPanel isOpen={true} onClose={onClose} scrollToSection="fixture-child" />);
    expect(container.querySelector('[data-section="theme"]')).toBeTruthy();
  });
});

describe('SettingsPanel reference numbering control', () => {
  it('is hidden in English and shown in Russian', async () => {
    const i18nMod = (await import('../../i18n')).default as { language: string };
    const { SettingsPanel } = await import('./SettingsPanel');
    const open = () => {
      const r = render(<SettingsPanel isOpen={true} onClose={() => {}} />);
      fireEvent.click(r.container.querySelector<HTMLElement>('[data-tab="language"]')!);
      return r.container;
    };
    expect(open().querySelector('#settings-reference-numbering')).toBeNull();
    i18nMod.language = 'ru';
    try {
      expect(open().querySelector('#settings-reference-numbering')).toBeTruthy();
    } finally {
      i18nMod.language = 'en';
    }
  });
});
