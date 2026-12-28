/** Which questions a replay asks (design section 4). Free practice: pair with `StepSession({ replay: true })`. */
import { mulberry32, shuffled } from '../../Exercises/rng';
import { MAX_STEP_QUESTIONS } from './composer';

export interface ReplayItem {
  /** Written key ('q058'). */
  id: string;
  tier: number;
  /** Has a harder form (typed answers, 4+ items). */
  hasHarder?: boolean;
}

export interface ReplayInput {
  written: ReplayItem[];
  /** Asked in replays only. */
  spare: ReplayItem[];
  /** How many times made questions were already made with a new seed. */
  madeSeedsUsed: number;
  /** Ids of the last run. */
  lastRunIds: string[];
  seed: number;
  limit?: number;
}

export interface ReplayPool {
  /** Written ids to ask, in preference order (the composer orders the run itself). */
  ids: string[];
  /** Ids to ask in their harder form. */
  harder: string[];
  /** Seed variant for made questions: other verses than last time. */
  madeVariant: number;
}

export function chooseReplayPool(i: ReplayInput): ReplayPool {
  const rng = mulberry32(i.seed);
  const last = new Set(i.lastRunIds);
  const all = [...i.spare, ...i.written];
  const unused = shuffled(all.filter((x) => !last.has(x.id)), rng);
  // Spare questions are fresh by nature: they lead among the unused ones.
  unused.sort((a, b) => Number(i.spare.includes(b)) - Number(i.spare.includes(a)));
  const used = shuffled(all.filter((x) => last.has(x.id)), rng);
  used.sort((a, b) => Number(!!b.hasHarder) - Number(!!a.hasHarder));
  const ids = [...unused, ...used].slice(0, i.limit ?? MAX_STEP_QUESTIONS).map((x) => x.id);
  const harder = used.filter((x) => x.hasHarder && ids.includes(x.id)).map((x) => x.id);
  return { ids, harder, madeVariant: i.madeSeedsUsed + 1 };
}
