/**
 * Share-in and widget taps (task 0279, P5.1): the native `IntentIn` plugin hands over `{kind:'ref'|'text', value}`,
 * on a cold start through `takePending()` and later through the `intentIn` event. A reference opens that passage;
 * any other text opens keyword search for it. A no-op outside the native app.
 */
import type { ParsedReference } from '@bible/core/browser';

export const MAX_SHARED_TEXT = 500;
/** Shared text longer than this is never taken for a reference (a sentence can fuzzy-match a book name). */
const MAX_REF_TEXT = 80;

export interface IntentPayload {
  kind?: 'ref' | 'text';
  value?: string;
}

export type IntentRoute =
  | { type: 'ref'; ref: ParsedReference }
  | { type: 'search'; query: string }
  | { type: 'none' };

export interface IntentInPlugin {
  takePending(): Promise<IntentPayload | Record<string, never>>;
  addListener(event: 'intentIn', cb: (p: IntentPayload) => void): unknown;
}

export interface IntentInDeps {
  parser: { parse(text: string): ParsedReference };
  openRef(ref: ParsedReference): void;
  openSearch(query: string): void;
}

/** Decides what a payload means. Pure. */
export function routeIntent(payload: IntentPayload | null | undefined, parser: IntentInDeps['parser']): IntentRoute {
  const value = typeof payload?.value === 'string' ? payload.value.trim().slice(0, MAX_SHARED_TEXT).trim() : '';
  if (!value || (payload?.kind !== 'ref' && payload?.kind !== 'text')) return { type: 'none' };
  const tryRef = payload.kind === 'ref' || value.length <= MAX_REF_TEXT;
  if (tryRef) {
    let ref: ParsedReference | null = null;
    try {
      ref = parser.parse(value);
    } catch {
      ref = null;
    }
    if (ref?.isValid && ref.book && (payload.kind === 'ref' || !ref.fuzzyMatch)) return { type: 'ref', ref };
  }
  return { type: 'search', query: value };
}

export function handleIntent(payload: IntentPayload | null | undefined, deps: IntentInDeps): IntentRoute {
  const route = routeIntent(payload, deps.parser);
  if (route.type === 'ref') deps.openRef(route.ref);
  else if (route.type === 'search') deps.openSearch(route.query);
  return route;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
  isPluginAvailable?: (name: string) => boolean;
}

export function getIntentInPlugin(): IntentInPlugin | null {
  const c = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!c?.isNativePlatform?.() || !c.registerPlugin) return null;
  if (c.isPluginAvailable && !c.isPluginAvailable('IntentIn')) return null;
  return c.registerPlugin<IntentInPlugin>('IntentIn');
}

/** Consumes the cold-start intent and listens for later ones. Returns a disposer. */
export function installIntentIn(deps: IntentInDeps, plugin: IntentInPlugin | null = getIntentInPlugin()): () => void {
  if (!plugin) return () => {};
  let disposed = false;
  let handle: unknown;
  try {
    handle = plugin.addListener('intentIn', (p) => { if (!disposed) handleIntent(p, deps); });
  } catch { /* no events: the cold-start read still works */ }
  void plugin.takePending().then((p) => { if (!disposed) handleIntent(p as IntentPayload, deps); }).catch(() => {});
  return () => {
    disposed = true;
    void Promise.resolve(handle).then((h) => (h as { remove?: () => void } | undefined)?.remove?.());
  };
}
