/**
 * Error identity across the worker RPC. `ServiceErrorCode` has no `quota` or `unsupported`, so the worker tags the
 * message instead and the UI side (PoolAssetStore, importModule) maps the tag back. The tag is stripped for display.
 */
export const QUOTA_TAG = '[quota] ';
export const UNSUPPORTED_TAG = '[unsupported] ';

export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { name?: unknown; message?: unknown };
  if (err.name === 'QuotaExceededError') return true;
  const msg = typeof err.message === 'string' ? err.message : '';
  return msg.startsWith(QUOTA_TAG) || /quota ?exceeded|no space left|disk is full|SQLITE_FULL/i.test(msg);
}

export const hasTag = (e: unknown, tag: string): boolean => !!e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' && (e as { message: string }).message.startsWith(tag);
export const stripTag = (message: string): string => message.replace(/^\[(quota|unsupported)\] /, '');
