import type { Providers } from '@bible/core/browser';
import { DictionaryDataProvider } from './ServerDataProvider';

/**
 * The app-wide dictionary provider. Boot installs one (`dictionaryStore.init`); until then,
 * and in tests, it is the server-backed provider on the page's own origin. The phone build
 * installs its on-device provider through {@link setDictionaryProvider}.
 */
let current: Providers.IDictionaryDataProvider | null = null;

export function getDictionaryProvider(): Providers.IDictionaryDataProvider {
  return (current ??= new DictionaryDataProvider(''));
}

/** Replace the provider (pass null to go back to the server-backed default). */
export function setDictionaryProvider(provider: Providers.IDictionaryDataProvider | null): void {
  current = provider;
}
