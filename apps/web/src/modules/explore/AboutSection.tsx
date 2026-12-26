import { useEffect, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore, ReadingPlans } from '@bible/core/browser';
import { BottomSheet, Dialog } from '@bible/ui';
import { useIsMobile } from '../../host/useIsMobile';
import { getLocalizedBookName } from '../../utils/bookNames';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';

export interface AboutSectionProps {
  ctl: Explore.ExploreController;
  nav: ExploreNav;
  badgeKey: string;
  sectionKey: string;
  /** The shell closes About with `nav.back()`. */
  onClose: () => void;
  /** About was opened from the badge page: offer "Open section". Default false. */
  fromBadge?: boolean;
}

const bn = getLocalizedBookName;
const book = (id: number) => Math.floor(id / 1_000_000);
const chapter = (id: number) => Math.floor((id % 1_000_000) / 1000);

/** Chapters lit per book by the section's ranges (a range may span chapters and books), in book order. */
export function litChapters(ranges: readonly Explore.VerseRange[]): Array<{ book: number; lit: Set<number> }> {
  const map = new Map<number, Set<number>>();
  for (const r of ranges) {
    for (let b = book(r.start); b <= book(r.end); b++) {
      const max = ReadingPlans.chapterCount(b);
      if (max === 0) continue;
      const from = b === book(r.start) ? chapter(r.start) : 1;
      const to = Math.min(max, b === book(r.end) ? chapter(r.end) : max);
      const set = map.get(b) ?? new Set<number>();
      for (let c = Math.max(1, from); c <= to; c++) set.add(c);
      map.set(b, set);
    }
  }
  return [...map].sort((a, b2) => a[0] - b2[0]).map(([b, lit]) => ({ book: b, lit }));
}

/** "6-9, 12" from a set of chapter numbers. */
export function runsLabel(lit: Set<number>): string {
  const s = [...lit].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j]! + 1) j++;
    out.push(j > i ? `${s[i]}-${s[j]}` : `${s[i]}`);
    i = j + 1;
  }
  return out.join(', ');
}

const KIND_KEY: Record<string, string> = { order: 'order', blanks: 'blanks', odd: 'odd', who_said: 'odd' };

export function AboutSection({ ctl, nav, badgeKey, sectionKey, onClose, fromBadge = false }: AboutSectionProps) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const b = ctl.badge(badgeKey);
  const section = b?.def.sections.find((s) => s.key === sectionKey);
  const [texts, setTexts] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    setTexts({});
    ctl.pointTexts(badgeKey, sectionKey).then((r) => { if (live) setTexts(r); }).catch(() => {});
    return () => { live = false; };
  }, [ctl, badgeKey, sectionKey, ctl.settings.bible]);
  if (!b || !section) return null;

  const title = Explore.sectionTitle(b, section, bn);
  const summary = Explore.sectionSummary(b, section);
  const strips = litChapters(section.ranges);
  const kinds = [...new Set(section.activities.map((a) => KIND_KEY[a.kind]).filter((k): k is string => !!k))];
  const refOf = (r: Explore.VerseRange) => Explore.sectionRef({ ...section, ranges: [r] }, bn);

  const body = (
    <div class="explore-about">
      {summary ? <p class="explore-about__summary">{summary}</p> : null}

      {strips.length > 0 ? (
        <div class="explore-about__block">
          <h3 class="explore-h3">{t('explore.about.where')}</h3>
          {strips.map(({ book: bk, lit }) => {
            const total = ReadingPlans.chapterCount(bk);
            const name = bn(bk);
            const passage = `${name} ${runsLabel(lit)}`;
            return (
              <div key={bk} class="explore-strip">
                <div
                  class="explore-strip__bar" role="img"
                  aria-label={t('explore.about.stripLabel', { passage, book: name, total })}
                >
                  {Array.from({ length: total }, (_, i) => <i key={i} class={lit.has(i + 1) ? 'explore-strip__on' : ''} />)}
                </div>
                <div class="explore-strip__ends explore-small explore-muted" aria-hidden="true">
                  <span>1</span><b>{passage}</b><span>{total}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {section.points.length > 0 ? (
        <div class="explore-about__block">
          <h3 class="explore-h3">{t('explore.about.points')}</h3>
          <ol class="explore-path">
            {section.points.map((p) => {
              const label = Explore.pointLabel(b, section, p.key, bn, texts[p.key]);
              const ref = refOf(p.range);
              return (
                <li key={p.key}>
                  <span class="explore-path__label">{label}</span>
                  {label !== ref ? <span class="explore-small explore-muted"> {ref}</span> : null}
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}

      {kinds.length > 0 ? (
        <div class="explore-about__block">
          <h3 class="explore-h3">{t('explore.about.activities')}</h3>
          <ul class="explore-chips">{kinds.map((k) => <li key={k}>{t(`explore.about.kind.${k}`)}</li>)}</ul>
        </div>
      ) : null}

      <div class="explore-row">
        {fromBadge ? (
          <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={() => nav.replace(routeTo.section(badgeKey, sectionKey))}>
            {t('explore.about.openSection')}
          </button>
        ) : null}
        <button type="button" class="kth-btn explore-btn" onClick={onClose}>{t('explore.about.close')}</button>
      </div>
    </div>
  );

  return mobile
    ? <BottomSheet open onClose={onClose} title={title} maxHeight="85dvh" className="explore-about-sheet">{body}</BottomSheet>
    : <Dialog open onClose={onClose} title={title} size="md" showClose={false} className="explore-about-dialog">{body}</Dialog>;
}
