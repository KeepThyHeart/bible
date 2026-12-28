import type { Explore } from '@bible/core/browser';
import { routeTo } from './routes';
import type { WaitingT } from './waitingText';

/** "easy", "easier", "medium", "hard", "harder" from the data to the three words; other values show nothing. */
export function difficultyKey(d: string | undefined): 'easier' | 'medium' | 'harder' | null {
  const v = (d ?? '').toLowerCase();
  if (v === 'easy' || v === 'easier') return 'easier';
  if (v === 'medium') return 'medium';
  if (v === 'hard' || v === 'harder') return 'harder';
  return null;
}

/** "Easier" (short, for cards). */
export function difficultyWord(t: WaitingT, d: string | undefined): string | null {
  const k = difficultyKey(d);
  return k ? t(`explore.home.difficulty.${k}`) : null;
}

/** "About 7 hours over 2 weeks". */
export function sizeText(t: WaitingT, size: Explore.SizeLine): string {
  return t('explore.home.size.line', { hours: size.shown.hours, weeks: size.shown.weeks });
}

/** A badge with at least one section that has steps. Other badges keep the old cards and page. */
export function isStepped(def: Explore.BadgeDef): boolean {
  return def.sections.some((s) => !!s.steps?.length);
}

/** Where a Continue target goes. */
export function routeForTarget(badge: string, target: Explore.ContinueTarget): string {
  switch (target.type) {
    case 'step': return routeTo.step(badge, target.section, target.step);
    case 'section': return routeTo.section(badge, target.section);
    case 'review': return routeTo.sectionReview(badge, target.section);
    case 'stage': return routeTo.stage(badge, target.level, target.stage);
  }
}
