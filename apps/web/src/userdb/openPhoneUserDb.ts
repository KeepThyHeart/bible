import type { HostCall } from './handler';
import type { OpenedUserDb } from './openUserDb';

/**
 * Phone build open: the native SQLCipher database, with one narrow fallback. The main thread registers the
 * `native.userdb` host API only inside the Android app (Capacitor native platform + plugin). When the API does not
 * exist at all (`host_api_unavailable`: this is a plain browser, e.g. the on-device browser test) the web copy is
 * opened instead. Any other failure (the plugin exists but errors, times out, ...) is surfaced: falling back then
 * would split a real user's data between two stores.
 */
export async function openPhoneUserDb(
  hostCall: HostCall,
  openers: { native(hostCall: HostCall): Promise<OpenedUserDb>; web(): Promise<OpenedUserDb> },
): Promise<OpenedUserDb> {
  try {
    return await openers.native(hostCall);
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === 'host_api_unavailable') return openers.web();
    throw e;
  }
}
