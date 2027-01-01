import { Explore } from '@bible/core/browser';
import type { WaitingT } from './waitingText';

/**
 * What a level needs, in one plain sentence ("The overview and 5 more sections of your choice, at least 2 from each
 * group, and a 20 minute review."). `groupName` words a group's key.
 */
export function needsSentence(t: WaitingT, def: Explore.BadgeDef, n: Explore.LevelNeeds, groupName: (key: string) => string): string {
  const req = n.required.length;
  const overview = req === 1 && def.sections.some((s) => s.key === n.required[0]!.section && Explore.isOverviewSection(s));
  let head = '';
  if (req === 0) head = n.choose > 0 ? t('explore.badge.need.chooseOnly', { choose: n.choose }) : '';
  else if (overview) head = n.choose > 0 ? t('explore.badge.need.overviewAnd', { choose: n.choose }) : t('explore.badge.need.overviewOnly');
  else head = n.choose > 0 ? t('explore.badge.need.requiredAnd', { required: req, choose: n.choose }) : t('explore.badge.need.requiredOnly', { required: req });
  let groups = '';
  if (n.choose > 0 && n.groups.length) {
    groups = n.groups.length > 1 && n.groups.every((g) => g.min === n.groups[0]!.min)
      ? t('explore.badge.need.eachGroup', { min: n.groups[0]!.min })
      : n.groups.map((g) => t('explore.badge.need.group', { min: g.min, group: groupName(g.key) })).join('');
  }
  const review = n.review ? t('explore.badge.need.review', { minutes: n.review.minutes }) : '';
  return t('explore.badge.need.sentence', { head, groups, review });
}
