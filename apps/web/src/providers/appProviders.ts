import type { IDataProviders } from './interfaces';
import { createServerProviders } from './ServerDataProvider';
import { API_BASE } from '../utils/apiUrl';

/**
 * The app-wide provider bag, for the few components that have no `providers` prop of their own
 * (settings, the present view, the reader's chapter prefetch). Until a host installs one with
 * {@link setAppProviders} it is the server-backed bag on the page's own origin, so the web build
 * needs no wiring; the phone build installs its on-device bag at boot.
 */
let current: IDataProviders | null = null;

export function getAppProviders(): IDataProviders {
  return (current ??= createServerProviders(API_BASE));
}

/** Install the host's providers (pass null to go back to the server-backed default). */
export function setAppProviders(providers: IDataProviders | null): void {
  current = providers;
}
