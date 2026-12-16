import { create } from 'zustand';
import type { UpdatesState } from './useUpdatesStore';

/**
 * The "updates are available" banner across the top of the window (task 0254).
 *
 * Only the opt-in startup check raises it. Dismissing remembers which update
 * versions were on offer, so the same app / module versions never nag again in
 * the same session; a later check that finds a newer version (or a new item)
 * shows it again. Not persisted: a new launch checks again.
 */

type PendingSource = Pick<UpdatesState, 'app' | 'modules'>;

/** One id per pending update, including its target version ("app@2", "module:x@3"). */
export function pendingUpdateIds(state: PendingSource): string[] {
  const ids: string[] = [];
  const open = (status: string) => status === 'available' || status === 'failed';
  if (state.app && open(state.app.status)) ids.push(`app@${state.app.toVersion}`);
  for (const m of state.modules) {
    if (open(m.status)) ids.push(`${m.key}@${m.toVersion}`);
  }
  return ids;
}

interface UpdateBannerState {
  visible: boolean;
  count: number;
  /** Ids on offer in the latest announcement. */
  pending: string[];
  /** Ids the user already dismissed this session. */
  dismissed: string[];
  /** Offer the pending updates; shows the banner only when something in them is new to the user. */
  announce: (state: PendingSource) => boolean;
  /** Close (x): remember what was on offer so it is not shown again this session. */
  dismiss: () => void;
  /** Hide without remembering (the user opened the updates view). */
  hide: () => void;
}

export const useUpdateBannerStore = create<UpdateBannerState>((set, get) => ({
  visible: false,
  count: 0,
  pending: [],
  dismissed: [],
  announce: (state) => {
    const pending = pendingUpdateIds(state);
    const fresh = pending.some((id) => !get().dismissed.includes(id));
    set({ visible: fresh, count: pending.length, pending });
    return fresh;
  },
  dismiss: () => set((s) => ({ visible: false, dismissed: [...new Set([...s.dismissed, ...s.pending])] })),
  hide: () => set({ visible: false }),
}));
