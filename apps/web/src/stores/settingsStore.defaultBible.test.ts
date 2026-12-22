/**
 * Which Bible the app opens when nothing more specific names one.
 *
 * The server's `ui.defaultModule` is a preference, not a guarantee: a fresh
 * install may not have that translation at all. The default has to land on
 * something that is actually installed, or the first chapter the reader sees
 * is "Failed to load chapter". And while the module list has not loaded yet
 * (early in boot, or offline) nothing can be ruled out, so the configured
 * value is trusted rather than second-guessed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { settingsStore } from './settingsStore';
import { moduleStore } from './moduleStore';
import i18n from '../i18n';
import type { ModuleInfo } from '../types';

function module(abbreviation: string, type = 'bible'): ModuleInfo {
  return { module_id: 0, abbreviation, name: abbreviation, type, language_code: 'en' };
}

function install(...modules: ModuleInfo[]): void {
  moduleStore.availableModules = modules;
  moduleStore.loaded = true;
}

beforeEach(() => {
  settingsStore.serverDefaultModule = null;
  moduleStore.availableModules = [];
  moduleStore.loaded = false;
});

describe('settingsStore.getDefaultBible', () => {
  it('uses the configured default when it is installed', () => {
    settingsStore.serverDefaultModule = 'KJV';
    install(module('ASV'), module('KJV'));
    expect(settingsStore.getDefaultBible()).toBe('KJV');
  });

  it('matches the configured default case-insensitively, returning the installed spelling', () => {
    settingsStore.serverDefaultModule = 'kjv';
    install(module('ASV'), module('KJV'));
    expect(settingsStore.getDefaultBible()).toBe('KJV');
  });

  it('falls back to the first installed Bible when the configured default is not installed', () => {
    settingsStore.serverDefaultModule = 'KJV';
    install(module('ASV'), module('WEB'));
    expect(settingsStore.getDefaultBible()).toBe('ASV');
  });

  it('uses the first installed Bible when no default is configured', () => {
    install(module('ASV'), module('WEB'));
    expect(settingsStore.getDefaultBible()).toBe('ASV');
  });

  it('prefers KJV over the first installed Bible when none is configured', () => {
    install(module('ASV'), module('KJV'), module('WEB'));
    expect(settingsStore.getDefaultBible()).toBe('KJV');
  });

  it('prefers KJV when the configured default is not installed', () => {
    settingsStore.serverDefaultModule = 'NOPE';
    install(module('ASV'), module('KJV'));
    expect(settingsStore.getDefaultBible()).toBe('KJV');
  });

  it('keeps an installed configured default over KJV', () => {
    settingsStore.serverDefaultModule = 'ASV';
    install(module('ASV'), module('KJV'));
    expect(settingsStore.getDefaultBible()).toBe('ASV');
  });

  it('never picks a module that is not a Bible', () => {
    install(module('Barnes', 'commentary'), module('ASV'));
    expect(settingsStore.getDefaultBible()).toBe('ASV');
  });

  it('trusts the configured default before the module list has loaded', () => {
    settingsStore.serverDefaultModule = 'NET';
    expect(settingsStore.getDefaultBible()).toBe('NET');
  });

  it('keeps the configured default when the list loaded but holds no Bible', () => {
    settingsStore.serverDefaultModule = 'NET';
    install(module('Barnes', 'commentary'));
    expect(settingsStore.getDefaultBible()).toBe('NET');
  });

  it('falls back to KJV only when nothing else is known', () => {
    expect(settingsStore.getDefaultBible()).toBe('KJV');
  });
});

describe('settingsStore.resolveInstalledBible', () => {
  it('keeps a translation that is installed, in the installed spelling', () => {
    install(module('ASV'), module('KJV'));
    expect(settingsStore.resolveInstalledBible('kjv')).toBe('KJV');
  });

  it('replaces a translation that is not installed with the default', () => {
    settingsStore.serverDefaultModule = 'WEB';
    install(module('ASV'), module('WEB'));
    expect(settingsStore.resolveInstalledBible('KJV')).toBe('WEB');
  });

  it('leaves the translation alone while the module list is unknown', () => {
    settingsStore.serverDefaultModule = 'ASV';
    expect(settingsStore.resolveInstalledBible('KJV')).toBe('KJV');
  });
});

describe('settingsStore.getDefaultBible - UI language', () => {
  const inLang = (abbreviation: string, language_code: string): ModuleInfo => ({
    module_id: 0, abbreviation, name: abbreviation, type: 'bible', language_code,
  });
  const original = i18n.language;
  beforeEach(() => {
    settingsStore.serverDefaultModule = 'KJV';
  });
  it('prefers an installed Bible in the UI language over the configured default', async () => {
    await i18n.changeLanguage('ru');
    install(module('KJV'), inLang('Synodal', 'ru'));
    expect(settingsStore.getDefaultBible()).toBe('Synodal');
    await i18n.changeLanguage('pt-BR');
    install(module('KJV'), inLang('Almeida', 'pt'));
    expect(settingsStore.getDefaultBible()).toBe('Almeida');
    await i18n.changeLanguage(original);
  });

  it('keeps the configured default when no Bible in the UI language is installed', async () => {
    await i18n.changeLanguage('ru');
    install(module('KJV'), module('ASV'));
    expect(settingsStore.getDefaultBible()).toBe('KJV');
    await i18n.changeLanguage(original);
  });

  it('keeps KJV for an English UI even with other-language Bibles installed', async () => {
    await i18n.changeLanguage('en');
    install(module('KJV'), inLang('Synodal', 'ru'));
    expect(settingsStore.getDefaultBible()).toBe('KJV');
  });

  it('getUiLanguageBible is unknown until modules load, then names the UI-language Bible', async () => {
    await i18n.changeLanguage('es');
    moduleStore.availableModules = [module('KJV'), inLang('RV1909', 'es')];
    moduleStore.loaded = false;
    expect(settingsStore.getUiLanguageBible()).toBeUndefined();
    moduleStore.loaded = true;
    expect(settingsStore.getUiLanguageBible()).toBe('RV1909');
    await i18n.changeLanguage(original);
  });
});
