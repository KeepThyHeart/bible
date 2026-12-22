import { Store } from '../../../stores/Store';
import type { PresentItem } from '../lib/protocol';
import { describeItem } from '../study/usePresenter';

/**
 * The history of everything shown, from anywhere (command box, item dialog,
 * notes, plan), newest first, so one can be shown again or added to the notes.
 * Memory only; capped; de-duplicated by item (showing it again moves it to the top).
 */
export interface ShownEntry { id: string; item: PresentItem; label: string; /** Where it was shown (a verse of a whole-chapter item), if said. */ index?: number }

const CAP = 20;

function itemKey(item: PresentItem): string {
  return JSON.stringify(item);
}

function defaultLabel(item: PresentItem, at?: number): string {
  // A whole chapter shown at a verse ("John 3:16" from the command box) reads as that verse.
  const index = item.kind === 'passage' ? item.verseStart ?? at ?? 0 : 0;
  return describeItem(item, index) || (item.kind === 'quote' ? 'Quote' : item.kind);
}

class ShownStore extends Store {
  items: ShownEntry[] = [];

  record(item: PresentItem, label?: string, index?: number): void {
    const id = itemKey(item);
    const entry: ShownEntry = { id, item, label: label || defaultLabel(item, index), ...(index !== undefined ? { index } : {}) };
    this.items = [entry, ...this.items.filter((e) => e.id !== id)].slice(0, CAP);
    this.notify();
  }

  remove(id: string): void {
    if (!this.items.some((e) => e.id === id)) return;
    this.items = this.items.filter((e) => e.id !== id);
    this.notify();
  }

  clear(): void {
    if (this.items.length === 0) return;
    this.items = [];
    this.notify();
  }
}

export const shownStore = new ShownStore();
