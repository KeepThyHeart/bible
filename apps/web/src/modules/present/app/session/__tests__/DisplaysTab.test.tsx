import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/preact';

const h = vi.hoisted(() => ({
  store: { session: null as null | { sessionId: string; joinCode: string; controlToken: string }, leave: vi.fn(), rotateCode: vi.fn() },
  view: { connection: 'live', viewers: 2 },
  status: { phase: 'idle', error: null as string | null },
  retry: vi.fn(),
  end: vi.fn(),
  link: vi.fn(),
  ensure: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string; count?: unknown }) =>
      o?.defaultValue ? o.defaultValue.replace('{count}', String(o.count)) : key,
  }),
}));
vi.mock('../../../../../hooks/useStore', () => ({ useStore: (_s: unknown, sel: () => unknown) => sel() }));
vi.mock('../../../stores/presentStore', () => ({ presentStore: h.store }));
vi.mock('../../../study/usePresenter', () => ({ usePresenter: () => h.view }));
vi.mock('../../control/sections', () => ({
  JoinSection: () => <div id="join" />,
  HandoffSection: () => <div id="handoff" />,
  useCopy: () => ({ copied: null, copy: vi.fn() }),
}));
vi.mock('../ensureSession', () => ({
  useSessionStatus: () => h.status,
  retryControllerSession: h.retry,
  endPresentation: h.end,
  ensureControllerSession: h.ensure,
}));
vi.mock('../../../lib/screenLink', () => ({
  normalizePairCode: (v: string) => (/^[A-Z0-9]{6}$/i.test(v.replace(/[\s-]/g, '')) ? v.replace(/[\s-]/g, '').toUpperCase() : null),
  linkScreen: h.link,
}));

import { DisplaysTab, HOWTO_SEEN_KEY } from '../DisplaysTab';

const byText = (root: Element, text: string) =>
  Array.from(root.querySelectorAll('button')).find(b => b.textContent?.trim() === text) as HTMLButtonElement;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  h.store.session = { sessionId: 's', joinCode: 'ABCD2345', controlToken: 't' };
  h.status.phase = 'idle';
  h.status.error = null;
  h.view.viewers = 2;
});

describe('DisplaysTab', () => {
  it('shows the screens count, the join section and the how-to until dismissed', () => {
    const { container } = render(<DisplaysTab />);
    expect(container.textContent).toContain('Screens connected: 2');
    expect(container.querySelector('#join')).not.toBeNull();
    expect(container.querySelector('.pz-howto')).not.toBeNull();
    fireEvent.click(byText(container, 'Got it'));
    expect(container.querySelector('.pz-howto')).toBeNull();
    expect(localStorage.getItem(HOWTO_SEEN_KEY)).toBe('1');
  });

  it('opens a screen window on the join code', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { container } = render(<DisplaysTab />);
    fireEvent.click(byText(container, 'Open a screen window'));
    expect(open).toHaveBeenCalledWith('/present/screen?join=ABCD2345', '_blank', 'noopener');
    open.mockRestore();
  });

  it('links a screen by its typed code, and rejects a malformed one without a request', async () => {
    h.link.mockResolvedValue('ok');
    const { container } = render(<DisplaysTab />);
    const input = container.querySelector('input.pz-link-input') as HTMLInputElement;
    await act(async () => { fireEvent.input(input, { target: { value: 'abc 123' } }); });
    await act(async () => { fireEvent.submit(input.closest('form')!); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(h.link).toHaveBeenCalledWith(h.store.session, 'ABC123');
    expect(container.textContent).toContain('Screen linked');

    await act(async () => { fireEvent.input(input, { target: { value: 'zz' } }); });
    await act(async () => { fireEvent.submit(input.closest('form')!); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(h.link).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('That code did not work');
  });

  it('starts a fresh session and links again when the saved one has ended', async () => {
    h.link.mockResolvedValueOnce('ended').mockResolvedValueOnce('ok');
    const { container } = render(<DisplaysTab />);
    const input = container.querySelector('input.pz-link-input') as HTMLInputElement;
    await act(async () => { fireEvent.input(input, { target: { value: 'abc123' } }); });
    await act(async () => { fireEvent.submit(input.closest('form')!); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(h.store.leave).toHaveBeenCalledTimes(1);
    expect(h.retry).toHaveBeenCalledTimes(1);
    expect(h.link).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('Screen linked');
  });

  it('asks before ending the presentation', async () => {
    const { container } = render(<DisplaysTab />);
    fireEvent.click(byText(container, 'End presentation'));
    expect(h.end).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(byText(container, 'present.endYes')); });
    expect(h.end).toHaveBeenCalledTimes(1);
  });

  it('starts or restores the session when it opens', () => {
    render(<DisplaysTab />);
    expect(h.ensure).toHaveBeenCalledTimes(1);
  });

  it('gives each linking failure its own message', async () => {
    const { container } = render(<DisplaysTab />);
    const input = container.querySelector('input.pz-link-input') as HTMLInputElement;
    const submit = async (outcome: string): Promise<void> => {
      h.link.mockResolvedValue(outcome);
      await act(async () => { fireEvent.input(input, { target: { value: 'abc123' } }); });
      await act(async () => { fireEvent.submit(input.closest('form')!); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    };
    await submit('unknown');
    expect(container.textContent).toContain('That code is unknown or has expired');
    await submit('ended');
    expect(container.textContent).toContain('This presentation has ended');
    await submit('throttled');
    expect(container.textContent).toContain('Too many tries');
    await submit('error');
    expect(container.textContent).toContain('Could not reach the server');
  });

  it('moves focus into the End confirmation, Escape cancels, and focus returns to End', async () => {
    const { container } = render(<DisplaysTab />);
    fireEvent.click(byText(container, 'End presentation'));
    await act(async () => {});
    const cancel = byText(container, 'common.cancel');
    expect(document.activeElement).toBe(cancel);
    await act(async () => { fireEvent.keyDown(cancel, { key: 'Escape' }); });
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(byText(container, 'End presentation'));
  });

  it('offers a new presentation when there is no session', () => {
    h.store.session = null;
    h.status.phase = 'ended';
    const { container } = render(<DisplaysTab />);
    fireEvent.click(byText(container, 'Start a new presentation'));
    expect(h.retry).toHaveBeenCalled();
  });

  it('shows a failed start with Try again', () => {
    h.store.session = null;
    h.status.phase = 'failed';
    h.status.error = 'Could not reach the server.';
    const { container } = render(<DisplaysTab />);
    expect(container.textContent).toContain('Could not reach the server.');
    fireEvent.click(byText(container, 'Try again'));
    expect(h.retry).toHaveBeenCalled();
  });

  it('New code asks the store for a fresh code, and says so when it fails', async () => {
    h.store.rotateCode.mockResolvedValueOnce(false);
    const { container } = render(<DisplaysTab />);
    await act(async () => { fireEvent.click(byText(container, 'New code')); });
    expect(h.store.rotateCode).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Could not make a new code');
    h.store.rotateCode.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(byText(container, 'New code')); });
    expect(container.textContent).not.toContain('Could not make a new code');
  });
});
