import { vi } from 'vitest';
vi.mock('../../contexts/useI18n', async () => {
  const en = (await import('../../../../locales/en/ui.json')).default as Record<string, string>;
  return { useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (en[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p?.[n] ?? '')) }) };
});
import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TextSizeChooser } from './TextSizeChooser';
import { usePreferencesStore } from '../../stores/usePreferencesStore';

describe('TextSizeChooser', () => {
  beforeEach(() => usePreferencesStore.setState({ globalFontScale: 1 }));

  it('selects Normal at 100% and sets the scale on click', () => {
    render(<TextSizeChooser />);
    expect(screen.getByTestId('text-size-normal').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('text-size-large'));
    expect(usePreferencesStore.getState().globalFontScale).toBe(1.2);
    expect(screen.getByTestId('text-size-large').getAttribute('aria-checked')).toBe('true');
  });

  it('keeps a custom scale untouched and shows no selection', () => {
    usePreferencesStore.setState({ globalFontScale: 1.05 });
    render(<TextSizeChooser />);
    expect(usePreferencesStore.getState().globalFontScale).toBe(1.05);
    expect(screen.getAllByRole('radio').every(r => r.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(screen.getByTestId('text-size-custom')).toBeTruthy();
  });
});
