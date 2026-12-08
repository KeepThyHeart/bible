/** What the item dialog is asked to do. See design section 6. */
export type ItemKind = 'passage' | 'hymn' | 'quote';

export type ItemDialogTarget =
  | { mode: 'new'; destination: 'plan' | 'display'; kind: ItemKind; query?: string }
  /** A notes/plan item (`notesStore.itemById`). */
  | { mode: 'edit'; itemId: string }
  /** "Make a hymn/verse/quote item" on a text selection: Save pins `from`..`to`. */
  | { mode: 'selection'; from: number; to: number; query: string; kind: ItemKind };

import type { PresentItem } from '../../lib/protocol';

/** What a panel reports upward: the item to use, the index to show it at, and its plan label. */
export interface PanelOutput {
  item: PresentItem;
  index: number;
  label: string;
}
