import { useEffect, useState } from 'preact/hooks';
import { Explore } from '@bible/core/browser';
import { stepTitleKey } from './questionPrompts';
import type { WaitingT } from './waitingText';

export type ListType = 'events' | 'thoughts' | undefined;

/** The kind of list (events or thoughts) the section's outline has: it names the first step. */
export function useListType(ctl: Explore.ExploreController, badgeKey: string, sectionKey: string): ListType {
  const [type, setType] = useState<ListType>(undefined);
  useEffect(() => {
    let live = true;
    void ctl.sectionContent(badgeKey, sectionKey).then((c) => { if (live) setType(c?.list?.type); }, () => undefined);
    return () => { live = false; };
  }, [ctl, badgeKey, sectionKey]);
  return type;
}

/** A step's name: its written title, else the app's own name for its kind (the app-made sections), else "Step n". */
export function stepName(t: WaitingT, b: Explore.ExploreBadge, section: Explore.SectionDef, step: Explore.StepDef, listType: ListType): string {
  const written = b.strings.steps?.[`${section.key}/${step.key}`]?.title;
  if (written) return written;
  const made = (section.steps ?? []).every((s) => s.fill.length === 0);
  const k = made ? (Explore.titleKeyOf({ stage: step.stage, ...(step.recipe ? { recipe: step.recipe } : {}) }, listType) as { titleKey?: string }).titleKey : undefined;
  if (k) return t(stepTitleKey(k));
  return t('explore.section.stepFallback', { n: (section.steps ?? []).findIndex((s) => s.key === step.key) + 1 });
}

/** The line under a step's name: what it is for. */
export function stepPurposeKey(stage: Explore.StepDef['stage'], listType: ListType): string | null {
  switch (stage) {
    case 'outline': return listType === 'thoughts' ? 'explore.step.purpose.outlineThoughts' : 'explore.step.purpose.outline';
    case 'know': case 'understand': return 'explore.step.purpose.know';
    case 'connect': return 'explore.step.purpose.connect';
    case 'verses': return 'explore.step.purpose.verses';
    case 'check': return 'explore.step.purpose.check';
    default: return null;
  }
}
