import { describe, expect, it } from 'vitest';
import { render, screen, act } from '@testing-library/preact';
import { useReadable } from './useReadable';

function store(initial: number) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); },
    set(v: number) { value = v; listeners.forEach((l) => l()); },
  };
}

function Show({ s }: { s: ReturnType<typeof store> }) {
  return <p>value {useReadable(s)}</p>;
}

describe('useReadable', () => {
  it('follows changes after subscribing', async () => {
    const s = store(1);
    render(<Show s={s} />);
    await act(async () => { s.set(2); });
    expect(screen.getByText('value 2')).toBeTruthy();
  });

  it('catches a change made between the render and the subscription (the empty-stage race on a cached app)', async () => {
    const s = store(1);
    // The store changes right after the first render, before the effect that subscribes has run.
    const origRender = render;
    await act(async () => {
      origRender(<Show s={s} />);
      s.set(2);
    });
    expect(screen.getByText('value 2')).toBeTruthy();
  });
});
