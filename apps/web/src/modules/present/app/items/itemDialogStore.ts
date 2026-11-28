import { Store } from '../../../../stores/Store';
import type { ItemDialogTarget, ItemKind } from './types';

const KEY = 'present-last-item-kind';
const KINDS: readonly ItemKind[] = ['passage', 'hymn', 'quote'];

function readLastKind(): ItemKind {
  try {
    const v = localStorage.getItem(KEY);
    if (v && (KINDS as readonly string[]).includes(v)) return v as ItemKind;
  } catch { /* private mode: the default is fine */ }
  return 'passage';
}

/**
 * The one open item dialog. The plan, the notes auto-links, the selection popup and the Control
 * tab all call `open`; `PresenterApp` renders the dialog once. The last-used kind is remembered
 * per device so "+ Add" reopens where the presenter left off.
 */
class ItemDialogStore extends Store {
  target: ItemDialogTarget | null = null;
  lastKind: ItemKind = readLastKind();

  open(target: ItemDialogTarget): void {
    this.target = target;
    this.notify();
  }

  close(): void {
    if (!this.target) return;
    this.target = null;
    this.notify();
  }

  setLastKind(kind: ItemKind): void {
    if (kind === this.lastKind) return;
    this.lastKind = kind;
    try { localStorage.setItem(KEY, kind); } catch { /* not remembered */ }
    this.notify();
  }
}

export const itemDialogStore = new ItemDialogStore();
