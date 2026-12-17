/** TalkBack pass (0279 r3 N3): the unverified-pack prompt is a modal alert dialog with managed focus, and import results are announced. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/preact';

const importPackFromBlob = vi.fn();
vi.mock('./importPack', () => ({
  importPackFromBlob: (...a: unknown[]) => importPackFromBlob(...a),
  PackImportError: class PackImportError extends Error { code = 'declined'; },
}));
vi.mock('./importModule', () => ({
  importModuleFromUrl: vi.fn(),
  ImportError: class ImportError extends Error { code = 'read'; },
}));
vi.mock('../i18n', () => ({ default: { t: (_k: string, o: { defaultValue: string }) => o.defaultValue } }));

import { PhoneImportButton } from './PhoneImportButton';
import { PackImportError } from './importPack';

beforeEach(() => {
  (globalThis as unknown as { Capacitor: unknown }).Capacitor = {
    isNativePlatform: () => true,
    registerPlugin: () => ({
      pick: async () => ({ id: '1', url: 'blob:x', name: 'a.biblepack', size: 1 }),
      release: async () => undefined,
    }),
  };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) })));
});
afterEach(() => {
  delete (globalThis as unknown as { Capacitor?: unknown }).Capacitor;
  vi.unstubAllGlobals();
  importPackFromBlob.mockReset();
});

describe('PhoneImportButton accessibility', () => {
  it('keeps an always-mounted polite status region', () => {
    const { container } = render(<PhoneImportButton />);
    const live = container.querySelector('[role="status"]')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
  });

  it('the unverified prompt is a modal alertdialog: focus goes to Cancel, Tab wraps, Escape cancels and focus returns', async () => {
    let decision: Promise<boolean> | undefined;
    importPackFromBlob.mockImplementation(async (_b: Blob, deps: { confirmUnverified: (i: { message: string }) => Promise<boolean> }) => {
      decision = deps.confirmUnverified({ message: 'Not signed.' });
      if (!(await decision)) throw new PackImportError('declined', 'Installation cancelled.');
      return { status: 'unverified', name: 'a', modules: ['X'] };
    });
    const { container, getByText } = render(<PhoneImportButton />);
    const opener = getByText('Import a module file');
    fireEvent.click(opener);
    const dialog = await waitFor(() => {
      const d = container.querySelector<HTMLElement>('[role="alertdialog"]');
      if (!d) throw new Error('no dialog');
      return d;
    });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toContain('Not signed.');
    const [install, cancel] = Array.from(dialog.querySelectorAll('button'));
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement).toBe(install);
    fireEvent.keyDown(install, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('[role="alertdialog"]')).toBeNull());
    expect(await decision).toBe(false);
    expect(document.activeElement).toBe(opener);
    await waitFor(() => expect(container.querySelector('[role="status"]')!.textContent).toBe('Installation cancelled.'));
  });
});
