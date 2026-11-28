import { useEffect, useState } from 'preact/hooks';
import { UnauthorizedError } from './api';

export interface Loaded<T> { data: T | null; error: string | null; loading: boolean }

/** Run `load` whenever `key` changes; stale answers are dropped. A 401 calls `onUnauthorized`. */
export function useData<T>(load: () => Promise<T>, key: string, onUnauthorized: () => void, enabled = true): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null, loading: enabled });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState((s) => ({ data: s.data, error: null, loading: true }));
    load().then(
      (data) => { if (live) setState({ data, error: null, loading: false }); },
      (e: unknown) => {
        if (!live) return;
        if (e instanceof UnauthorizedError) { onUnauthorized(); return; }
        setState({ data: null, error: e instanceof Error ? e.message : 'Request failed', loading: false });
      },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return state;
}
