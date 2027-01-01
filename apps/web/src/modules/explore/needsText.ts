import { Explore } from '@bible/core/browser';
import type { WaitingT } from './waitingText';

/**
 * What a level needs, in one plain sentence ("The overview and 5 more sections of your choice, at least 2 from each
 * group, and a 20 minute review."). `groupName` words a group's key.
 */
/** What is still to be chosen for the level, in one plain sentence ("Choose 2 more, at least 1 from Chapters 1-6."); '' when no section is left to do for it. */
export function choiceSentence(t: WaitingT, def: Explore.BadgeDef, c: Explore.NextChoice, groupName: (key: string) => string): string {
  const groupsWithMinimum = def.groups.filter((g) => (g.minimum[c.level] ?? 0) > 0).length;
  const overview = c.required.length === 1 && def.sections.some((s) => s.key === c.required[0] && Explore.isOverviewSection(s));
  const first = c.required.length === 0 ? '' : overview ? t('explore.badge.choice.overview') : t('explore.badge.choice.required', { n: c.required.length });
  let choose = '';
  if (c.choose > 0) {
    if (c.all) choose = t('explore.badge.choice.all', { n: c.choose });
    else if (c.groups.length === 1 && c.free === 0) choose = t('explore.badge.choice.onlyFrom', { n: c.choose, group: groupName(c.groups[0]!.key) });
    else choose = t('explore.badge.choice.choose', { n: c.choose, groups: c.groups.length > 1 && c.groups.every((g) => g.more === c.groups[0]!.more) && c.groups.length === groupsWithMinimum ? t('explore.badge.need.eachGroup', { min: c.groups[0]!.more }) : c.groups.map((g) => t('explore.badge.choice.atLeast', { min: g.more, group: groupName(g.key) })).join('') });
  }
  return [first, choose].filter(Boolean).join(' ');
}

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
