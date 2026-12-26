/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { menuDropdown, panelDropdown } from '../src/ui/dropdown';

let container: HTMLElement;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => { container.remove(); });

const trigger = () => {
  const b = document.createElement('button');
  b.textContent = 'Open';
  return b;
};
const panelOf = (root: Element) => root.querySelector('.sm-dd-panel');
const items = (root: Element) => Array.from(root.querySelectorAll<HTMLButtonElement>('.sm-dd-item'));
const key = (target: Element, k: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

describe('menuDropdown', () => {
  function make(onClick = vi.fn(), over: Partial<Parameters<typeof menuDropdown>[0]> = {}) {
    const dd = menuDropdown({
      trigger: trigger(),
      label: 'Things',
      items: () => [{ label: 'One', onClick, checked: false }, { label: 'Two', onClick: () => undefined, checked: true }],
      ...over,
    });
    container.appendChild(dd.root);
    return dd;
  }

  it('is closed at first, and the trigger announces a menu', () => {
    const dd = make();
    expect(panelOf(dd.root)).toBeNull();
    expect(dd.trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(dd.trigger.getAttribute('aria-expanded')).toBe('false');
    expect(dd.isOpen()).toBe(false);
  });

  it('opens on click as a labelled role=menu with menuitems', () => {
    const dd = make();
    dd.trigger.click();
    const panel = panelOf(dd.root)!;
    expect(panel.getAttribute('role')).toBe('menu');
    expect(panel.getAttribute('aria-label')).toBe('Things');
    expect(items(dd.root).map((b) => [b.textContent, b.getAttribute('role')])).toEqual([['One', 'menuitem'], ['Two', 'menuitem']]);
    expect(dd.trigger.getAttribute('aria-expanded')).toBe('true');
    expect(dd.isOpen()).toBe(true);
  });

  it('a second click on the trigger closes it', () => {
    const dd = make();
    dd.trigger.click();
    dd.trigger.click();
    expect(panelOf(dd.root)).toBeNull();
    expect(dd.trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('pressing an item closes the menu, then runs it', () => {
    let openWhenRun: boolean | null = null;
    const dd = make(vi.fn(() => { openWhenRun = dd.isOpen(); }));
    dd.trigger.click();
    items(dd.root)[0]!.click();
    expect(openWhenRun).toBe(false);
    expect(panelOf(dd.root)).toBeNull();
  });

  it('builds the items fresh each time it opens', () => {
    let n = 0;
    const dd = make(vi.fn(), { items: () => [{ label: `Item ${++n}`, onClick: () => undefined }] });
    dd.trigger.click();
    expect(items(dd.root)[0]!.textContent).toBe('Item 1');
    dd.close();
    dd.open();
    expect(items(dd.root)[0]!.textContent).toBe('Item 2');
  });

  it('Escape closes it and returns focus to the trigger, without leaving the page', () => {
    const dd = make();
    const outer = vi.fn();
    container.addEventListener('keydown', outer);
    dd.trigger.click();
    key(items(dd.root)[0]!, 'Escape');
    expect(panelOf(dd.root)).toBeNull();
    expect(document.activeElement).toBe(dd.trigger);
    expect(outer).not.toHaveBeenCalled();
  });

  it('a pointerdown outside closes it; inside does not', () => {
    const dd = make();
    dd.trigger.click();
    items(dd.root)[0]!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(dd.isOpen()).toBe(true);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(dd.isOpen()).toBe(false);
  });

  it('radio menus mark the checked item and put focus on it', () => {
    const dd = make(vi.fn(), { radio: true });
    dd.trigger.click();
    const [one, two] = items(dd.root);
    expect(one!.getAttribute('role')).toBe('menuitemradio');
    expect(one!.getAttribute('aria-checked')).toBe('false');
    expect(two!.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(two);
    expect(two!.tabIndex).toBe(0);
  });

  it('arrow keys move between the items', () => {
    const dd = make();
    dd.trigger.click();
    const [one, two] = items(dd.root);
    one!.focus();
    key(one!, 'ArrowDown');
    expect(document.activeElement).toBe(two);
  });

  it('align end adds the end class and onClose runs on close', () => {
    const onClose = vi.fn();
    const dd = make(vi.fn(), { align: 'end', onClose });
    dd.open();
    expect(panelOf(dd.root)!.classList.contains('sm-dd-end')).toBe(true);
    dd.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('panelDropdown', () => {
  it('opens a labelled role=dialog filled by fill, with a close function', () => {
    const input = document.createElement('input');
    let close!: () => void;
    const dd = panelDropdown({
      trigger: trigger(),
      label: 'Choose',
      fill: (panel, c) => { close = c; panel.appendChild(input); return input; },
    });
    container.appendChild(dd.root);
    expect(dd.trigger.getAttribute('aria-haspopup')).toBe('dialog');
    dd.trigger.click();
    const panel = panelOf(dd.root)!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-label')).toBe('Choose');
    expect(panel.contains(input)).toBe(true);
    expect(document.activeElement).toBe(input);
    close();
    expect(dd.isOpen()).toBe(false);
    expect(document.activeElement).toBe(dd.trigger);
  });

  it('Escape inside closes it, returns focus, and does not bubble', () => {
    const input = document.createElement('input');
    const dd = panelDropdown({ trigger: trigger(), label: 'Choose', fill: (p) => { p.appendChild(input); return input; } });
    container.appendChild(dd.root);
    const outer = vi.fn();
    container.addEventListener('keydown', outer);
    dd.open();
    key(input, 'Escape');
    expect(dd.isOpen()).toBe(false);
    expect(document.activeElement).toBe(dd.trigger);
    expect(outer).not.toHaveBeenCalled();
  });
});
