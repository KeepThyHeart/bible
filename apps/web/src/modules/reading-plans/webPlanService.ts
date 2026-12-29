/**
 * The web's one reading-plan service: the shared engine over the local user database (`user_data_item`, owner
 * `app:reading-plans`). That table syncs, so a reading ticked on another device arrives through `onRemoteChange`; the
 * screens are told through `onPlansChanged` when changes arrive from elsewhere; the service's own changes come through
 * `service.subscribe`.
 */
import { ReadingPlans } from '@bible/core/browser';
import { getUserData } from '../../userdata/userData';
import type { UserDataChange } from '../../userdata/types';

export interface WebPlans {
  service: ReadingPlans.ReadingPlanService;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let opening: Promise<WebPlans> | null = null;

/** Be told when plan data changed here or arrived from elsewhere. */
export function onPlansChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function fire(): void {
  for (const l of [...listeners]) {
    try { l(); } catch { /* a listener never breaks the others */ }
  }
}

/** True when a user-data change belongs to reading plans (and not to notes, memory or anything else). */
export function isPlansChange(c: UserDataChange): boolean {
  if (c.type === 'item:put') return c.row.owner_uuid === ReadingPlans.READING_PLANS_OWNER;
  if (c.type === 'item:delete') return c.ownerUuid === ReadingPlans.READING_PLANS_OWNER;
  return false;
}

export function getWebPlans(): Promise<WebPlans> {
  opening ??= (async () => {
    const data = await getUserData();
    const service = new ReadingPlans.ReadingPlanService(
      new ReadingPlans.UserDataReadingPlanStore(data.items),
      { rolloverHour: () => ReadingPlans.DEFAULT_ROLLOVER_HOUR },
    );
    data.onRemoteChange((changes) => { if (changes.some(isPlansChange)) fire(); });
    return { service };
  })();
  opening.catch(() => { opening = null; });
  return opening;
}

/** Tests only. */
export function resetWebPlansForTests(): void {
  opening = null;
  listeners.clear();
}
