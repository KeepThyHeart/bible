import { describe, expect, it, vi } from 'vitest';
vi.mock('../../contexts/useI18n', async () => {
  const en = (await import('../../../../locales/en/ui.json')).default as Record<string, string>;
  return { useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (en[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p?.[n] ?? '')) }) };
});

import { render, screen, fireEvent } from '@testing-library/react';
import { ModuleMissingNotice } from './ModuleMissingNotice';

describe('ModuleMissingNotice', () => {
  it('hides the raw error behind Details and offers the Module Manager and retry', () => {
    const onRetry = vi.fn();
    const seen: unknown[] = [];
    const h = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener('command:module:openManager', h);
    render(<ModuleMissingNotice kind="book" detail="ENOENT: /home/x/mod.db" onRetry={onRetry} />);
    const details = screen.getByTestId('module-error-details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('ENOENT');
    // The visible message (outside Details) must not contain the raw path.
    expect(screen.getByRole('alert').firstElementChild!.textContent).not.toContain('ENOENT');
    fireEvent.click(screen.getByRole('button', { name: /Open Module Manager/i }));
    expect(seen).toEqual([{ moduleType: 'book' }]);
    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    expect(onRetry).toHaveBeenCalled();
    window.removeEventListener('command:module:openManager', h);
  });
});
