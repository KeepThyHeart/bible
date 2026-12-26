// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanelHost } from '../src/ui/host';
import { createShell, focusedHeader } from '../src/ui/shell';

function host(over: Record<string, unknown> = {}) {
  return { go: vi.fn(), reload: vi.fn(), announce: vi.fn(), request: vi.fn(async () => ({ ok: true, data: {} })), fail: vi.fn(), ...over } as unknown as PanelHost;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('createShell', () => {
  const byText = (root: Element, text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text);

  it('Home header: one h1 "Memory", Settings and the host actions, no tabs', () => {
    const onSettings = vi.fn();
    const onClick = vi.fn();
    const shell = createShell(host(), { onSettings, actions: [{ label: 'Back to Study', onClick }] });
    const root = shell.root;
    expect(root.classList.contains('kth-app-page')).toBe(true);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('.kth-app-page__column > .kth-app-page__header > h1.kth-app-page__title')!.textContent).toBe('Memory');
    expect(root.querySelector('h1')!.getAttribute('tabindex')).toBe('-1');
    expect(shell.heading()).toBe(root.querySelector('h1'));
    expect(root.querySelector('[role="tab"], [role="tablist"], .sm-shell-chip')).toBeNull();
    expect(shell.panel.classList.contains('kth-app-page__body')).toBe(true);
    byText(root, 'Settings')!.click();
    expect(onSettings).toHaveBeenCalledTimes(1);
    byText(root, 'Back to Study')!.click();
    expect(onClick).toHaveBeenCalled();
  });

  it('takes a title', () => {
    const shell = createShell(host(), { title: 'Scripture Memory' });
    expect(shell.root.querySelector('h1')!.textContent).toBe('Scripture Memory');
  });

  it('list header: back button, breadcrumb with the list name as h1, Options and Settings, no host actions', () => {
    const onBack = vi.fn();
    const onSettings = vi.fn();
    const onClick = vi.fn();
    const shell = createShell(host(), { onSettings, actions: [{ label: 'Back to Study', onClick }] });
    const options = document.createElement('button');
    options.textContent = 'Options';
    const h1 = shell.setHeader({ kind: 'list', name: 'Psalms', options, onBack });
    const root = shell.root;
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(h1).toBe(root.querySelector('h1'));
    expect(h1.textContent).toBe('Psalms');
    expect(h1.getAttribute('tabindex')).toBe('-1');
    expect(shell.heading()).toBe(h1);
    byText(root, '\u2190 Back to all lists')!.click();
    expect(onBack).toHaveBeenCalledTimes(1);
    const nav = root.querySelector('nav[aria-label="Breadcrumb"]')!;
    const memory = byText(nav as HTMLElement, 'Memory')!;
    memory.click();
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(nav.querySelector('li[aria-current="page"]')!.contains(h1)).toBe(true);
    expect(root.contains(options)).toBe(true);
    byText(root, 'Settings')!.click();
    expect(onSettings).toHaveBeenCalledTimes(1);
    expect(byText(root, 'Back to Study')).toBeUndefined();
  });

  it('returning to the Home header restores the host actions and drops the breadcrumb', () => {
    const shell = createShell(host(), { actions: [{ label: 'Back to Study', onClick: () => {} }] });
    shell.setHeader({ kind: 'list', name: 'Psalms', options: null, onBack: () => {} });
    shell.setHeader({ kind: 'home' });
    expect(shell.root.querySelector('nav')).toBeNull();
    expect(byText(shell.root, 'Back to Study')).toBeDefined();
    expect(shell.heading().textContent).toBe('Memory');
  });

  it('setContent fills the panel; null leaves it empty and aria-busy', () => {
    const shell = createShell(host());
    shell.setContent(null);
    expect(shell.panel.getAttribute('aria-busy')).toBe('true');
    expect(shell.panel.children).toHaveLength(0);
    const p = document.createElement('p');
    shell.setContent(p);
    expect(shell.panel.hasAttribute('aria-busy')).toBe(false);
    expect(shell.panel.firstElementChild).toBe(p);
    const q = document.createElement('p');
    shell.setContent(q);
    expect([...shell.panel.children]).toEqual([q]);
  });
});

describe('focusedHeader', () => {
  it('has an h2 title and a labelled close button', () => {
    const onClose = vi.fn();
    const menuEl = document.createElement('span');
    const metaEl = document.createElement('span');
    const head = focusedHeader({ title: 'John 3:16', onClose, closeLabel: 'Close practice', menu: menuEl, meta: metaEl });
    expect(head.querySelector('h1')).toBeNull();
    expect(head.querySelector('h2')!.textContent).toBe('John 3:16');
    const close = head.querySelector<HTMLButtonElement>('button')!;
    expect(close.getAttribute('aria-label')).toBe('Close practice');
    close.click();
    expect(onClose).toHaveBeenCalled();
    expect(head.contains(menuEl)).toBe(true);
    expect(head.contains(metaEl)).toBe(true);
  });

  it('defaults the close label', () => {
    const head = focusedHeader({ title: 'x', onClose: () => {} });
    expect(head.querySelector('button')!.getAttribute('aria-label')).toBe('Close');
  });
});
