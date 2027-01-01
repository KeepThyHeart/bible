/** What the Study sheet shows for a section: the outline, the passage in parts, the key verses. No Bible text: that is fetched when a part is opened. */
import type { ExploreBadge, ListItem, SectionContent } from './content';
import type { SectionDef, VerseRange } from './types';

export interface StudyPart { key: string; title?: string; ranges: VerseRange[]; /** The part the open step is about. */ current: boolean }
export interface StudyModel {
  listType: 'events' | 'thoughts';
  /** The outline: parts with their lines. One part without a title when the list has none. Empty: no list in this language. */
  outline: Array<{ key: string; title?: string; items: Array<Pick<ListItem, 'key' | 'verseStart' | 'verseEnd'> & { text: string }> }>;
  parts: StudyPart[];
  keyVerses: VerseRange[];
  /** Passages elsewhere that the Connections step asks about. */
  connected: VerseRange[];
  /** The open step asks about those passages. */
  connectedCurrent: boolean;
}

export function buildStudy(b: ExploreBadge, sec: SectionDef, content: SectionContent | null, step?: string): StudyModel {
  const items = (content?.list?.items ?? []).filter((i): i is ListItem & { text: string } => !!i.text);
  const groups = content?.list?.groups;
  const pick = (i: ListItem & { text: string }) => ({ key: i.key, text: i.text, verseStart: i.verseStart, verseEnd: i.verseEnd });
  const outline = groups
    ? groups.map((g) => ({ key: g.key, title: g.title, items: items.filter((i) => i.group === g.key).map(pick) }))
    : items.length ? [{ key: 'all', items: items.map(pick) }] : [];
  const know = (sec.steps ?? []).filter((s) => s.stage === 'know').sort((a, c) => a.sortOrder - c.sortOrder);
  const parts: StudyPart[] = know.length
    ? know.map((s) => { const title = b.strings.steps[`${sec.key}/${s.key}`]?.title; return { key: s.key, ...(title ? { title } : {}), ranges: s.ranges, current: s.key === step }; })
    : sec.ranges.map((r, i) => ({ key: `p${i}`, ranges: [r], current: false }));
  const connected = sec.connected ?? [];
  const connectedCurrent = connected.length > 0 && (sec.steps ?? []).some((s) => s.key === step && s.stage === 'connect');
  return { listType: content?.list?.type ?? 'events', outline, parts, keyVerses: sec.keyVerses, connected, connectedCurrent };
}
