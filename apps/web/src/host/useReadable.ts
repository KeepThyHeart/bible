import { useEffect, useRef, useState } from 'preact/hooks';

interface Readable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

/** Subscribe a component to a core `ReadableStore`. */
export function useReadable<T>(store: Readable<T>): T {
  const [, force] = useState(0);
  const snapshot = store.getSnapshot();
  // What this render showed. Compared on subscribing too: a store that changed between the render and the
  // effect (a cached app activating in the same tick as the shell's first render) must still re-render, or the
  // stage stays empty until something else changes.
  const shown = useRef(snapshot);
  shown.current = snapshot;
  useEffect(() => {
    const check = () => {
      if (store.getSnapshot() !== shown.current) force((n) => n + 1);
    };
    check();
    return store.subscribe(check);
  }, [store]);
  return snapshot;
}
