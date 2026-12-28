import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { Crumbs } from './Crumbs';
import { Patch } from './Patch';
import { VersionPicker } from './VersionPicker';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';
import { useController } from './useController';
import { useSignInOffer } from './signIn';
import { BadgeSteppedPage } from './BadgeStepped';
import { isStepped } from './HomeText';

/** "A, B and C" in the UI language. */
function listOf(items: string[], lang: string): string {
  try { return new (Intl as unknown as { ListFormat: new (l: string, o: object) => { format(i: string[]): string } }).ListFormat(lang, { style: 'long', type: 'conjunction' }).format(items); } catch { return items.join(', '); }
}

export interface BadgePageProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string }

const bn = getLocalizedBookName;

function StateIcon({ state }: { state: 'done' | 'inProgress' | 'notStarted' }) {
  return (
    <svg class={`explore-sec__icon explore-sec__icon--${state}`} viewBox="0 0 34 34" width="34" height="34" aria-hidden="true" focusable="false">
      {state === 'done' ? (
        <>
          <circle cx="17" cy="17" r="16" fill="currentColor" />
          <path d="M9.5 17.5l5 5 10-11" fill="none" stroke="var(--kth-surface)" stroke-width="3.6" />
        </>
      ) : state === 'inProgress' ? (
        <>
          <circle cx="17" cy="17" r="14.5" fill="none" stroke="currentColor" stroke-width="3" />
          <path d="M17 17V7a10 10 0 0 1 0 20Z" fill="currentColor" />
        </>
      ) : <circle cx="17" cy="17" r="14.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3" />}
    </svg>
  );
}

interface Bucket { id: string; group?: string; heading: string; sections: Explore.ExploreBadge['def']['sections'] }

function buckets(b: Explore.ExploreBadge, t: (k: string, o?: Record<string, unknown>) => string): Bucket[] {
  const def = b.def;
  const groups = [...def.groups].sort((x, y) => x.sortOrder - y.sortOrder || x.key.localeCompare(y.key));
  const bySort = (x: { sortOrder: number; key: string }, y: { sortOrder: number; key: string }) => x.sortOrder - y.sortOrder || x.key.localeCompare(y.key);
  const partName = (g: string) => Explore.groupTitle(b, g) ?? t('explore.badge.part', { n: groups.findIndex((x) => x.key === g) + 1 });
  const out: Bucket[] = [];
  const required = def.sections.filter((s) => s.required).sort(bySort);
  if (required.length) {
    const gs = new Set(required.map((s) => s.group ?? ''));
    const only = gs.size === 1 ? [...gs][0]! : '';
    const electivesInIt = only !== '' && def.sections.some((s) => !s.required && s.group === only);
    out.push({
      id: 'required', ...(only && !electivesInIt ? { group: only } : {}), sections: required,
      heading: only && !electivesInIt ? partName(only) : t('explore.badge.required'),
    });
  }
  for (const g of groups) {
    const list = def.sections.filter((s) => !s.required && s.group === g.key).sort(bySort);
    if (list.length) out.push({ id: g.key, group: g.key, heading: partName(g.key), sections: list });
  }
  const loose = def.sections.filter((s) => !s.required && (!s.group || !groups.some((g) => g.key === s.group))).sort(bySort);
  if (loose.length) out.push({ id: '', heading: t('explore.badge.sections'), sections: loose });
  return out;
}

function LegacyBadgePage({ ctl, nav, badgeKey }: BadgePageProps) {
  const { t, i18n } = useTranslation();
  useController(ctl);
  const signIn = useSignInOffer();
  const b = ctl.badge(badgeKey);
  if (!b) {
    return (
      <div class="explore-page">
        <p>{t('explore.notFound.badge')}</p>
        <button type="button" class="kth-btn explore-btn" onClick={() => nav.go(routeTo.home())}>{t('explore.notFound.home')}</button>
      </div>
    );
  }
  const def = b.def;
  const name = Explore.badgeTitle(b, bn);
  const sum = Explore.summarize(def, ctl.progress);
  const awarded = Explore.awardedLevels(def.key, ctl.progress);
  const top = awarded.reduce((m, l) => Math.max(m, l), 0);
  const levelsLeft = Explore.nextLevel(def, ctl.progress) !== null;
  const working = Explore.isWorkingOn(def.key, ctl.progress);
  const action = ctl.action(def.key);
  const readyLevel = ctl.reviewReady(def.key);
  const levelName = (n: number) => Explore.levelTitle(b, n) ?? t(`explore.badge.level${n}`);
  const sectionName = (key: string) => {
    const s = def.sections.find((x) => x.key === key);
    return s ? Explore.sectionTitle(b, s, bn) : key;
  };
  const groupsSorted = [...def.groups].sort((x, y) => x.sortOrder - y.sortOrder || x.key.localeCompare(y.key));
  const groupName = (g: string) => Explore.groupTitle(b, g) ?? t('explore.badge.part', { n: groupsSorted.findIndex((x) => x.key === g) + 1 });
  const requiredCount = def.sections.filter((s) => s.required).length;

  const levelNeeds = (l: Explore.LevelDef) => {
    const parts = [t('explore.badge.levelNeeds', { count: l.electives })];
    const mins = groupsSorted.map((g) => ({ g, m: g.minimum[l.level] ?? 0 })).filter((x) => x.m > 0);
    if (mins.length > 1 && mins.every((x) => x.m === mins[0]!.m)) {
      parts.push(t('explore.badge.levelEachGroup', { min: mins[0]!.m })); // the same minimum everywhere: say it once
    } else {
      for (const x of mins) parts.push(t('explore.badge.levelGroup', { min: x.m, group: groupName(x.g.key) }));
    }
    return parts.join(', ');
  };

  const actionLabel = (a: NonNullable<Explore.BadgeAction['primary']>) => {
    if (a.type === 'review') return t('explore.badge.startReview');
    const title = sectionName(a.section ?? '');
    return t(a.type === 'continue' ? 'explore.badge.continue' : 'explore.badge.next', { title });
  };
  const actionGo = (a: NonNullable<Explore.BadgeAction['primary']>) => {
    if (a.type === 'review' && a.level) nav.go(routeTo.review(def.key, a.level));
    else if (a.section) nav.go(routeTo.section(def.key, a.section));
  };

  const reviewLine = () => {
    if (!readyLevel) return null;
    const lv = def.levels.find((l) => l.level === readyLevel);
    if (!lv) return null;
    const r = Explore.reviewSettings(def, lv);
    return t('explore.badge.reviewReady', { questions: r.questions, pass: r.pass, level: levelName(readyLevel) });
  };

  const card = (s: Explore.ExploreBadge['def']['sections'][number]) => {
    const st = ctl.sectionState(def.key, s);
    const title = Explore.sectionTitle(b, s, bn);
    const real = !!b.strings.sections[s.key]?.title;
    const summary = Explore.sectionSummary(b, s);
    const locked = Explore.isLocked(def, s, sum);
    const lockedBy = locked ? s.after.find((a) => a.locked && sum.sections.has(a.section) && sum.sections.get(a.section)?.state !== 'done') : undefined;
    const best = locked ? [] : Explore.bestAfter(s, sum);
    const noPlay = st.unplayable;
    const disabled = locked || noPlay;
    const id = `explore-sec-${def.key}-${s.key}`;
    const status = noPlay ? t('explore.badge.needsNewer')
      : st.state === 'done' ? t('explore.badge.done')
        : st.state === 'inProgress' ? t('explore.badge.inProgressCount', { done: st.finished, total: st.total })
          : t('explore.badge.notStarted');
    return (
      <li key={s.key} class={`explore-sec explore-sec--${st.state}${disabled ? ' explore-sec--disabled' : ''}`}>
        <StateIcon state={st.state} />
        <b class="explore-sec__title" id={`${id}-t`}>{title}</b>
        {real ? <span class="explore-small explore-muted">{Explore.sectionRef(s, bn)}</span> : null}
        {summary ? <span class="explore-small">{summary}</span> : null}
        <span class="explore-small explore-sec__state" id={`${id}-s`}>{status}</span>
        {st.state === 'inProgress' && st.total > 0 ? (
          <span class="explore-sec__bar" aria-hidden="true"><i style={{ inlineSize: `${(st.finished / st.total) * 100}%` }} /></span>
        ) : null}
        {lockedBy ? <span class="explore-small explore-muted" id={`${id}-l`}>{t('explore.badge.opensAfter', { section: sectionName(lockedBy.section) })}</span> : null}
        {best.length > 0 ? <span class="explore-small explore-muted" id={`${id}-l`}>{t('explore.badge.bestAfter', { section: sectionName(best[0]!) })}</span> : null}
        <button
          type="button" class="explore-sec__go" data-fk={`s:${s.key}`} aria-disabled={disabled ? 'true' : undefined}
          aria-labelledby={`${id}-t`} aria-describedby={`${id}-s${lockedBy || best.length ? ` ${id}-l` : ''}`}
          onClick={() => { if (!disabled) nav.go(routeTo.section(def.key, s.key)); }}
        />
        <button type="button" class="explore-sec__info" data-fk={`i:${s.key}`} aria-label={t('explore.badge.aboutAria', { title })} onClick={() => nav.go(routeTo.aboutOnBadge(def.key, s.key))}>
          <span aria-hidden="true">i</span>
        </button>
      </li>
    );
  };

  const primary = action?.primary ?? null;
  const secondary = action?.secondary ?? null;
  const review = reviewLine();

  return (
    <div class="explore-page">
      <div class="explore-top">
        <Crumbs nav={nav} items={[{ label: t('explore.home.title'), route: routeTo.home() }, { label: name }]} />
        <VersionPicker ctl={ctl} />
      </div>

      <div class="explore-hero">
        <Patch badge={b} level={top} size={240} art={720} eager name={name} class="explore-hero__patch" />
        <div class="explore-hero__body">
          <ul class="explore-levels">
            {[...def.levels].sort((x, y) => x.level - y.level).map((l) => {
              const got = awarded.includes(l.level);
              return (
                <li key={l.level} class={got ? 'explore-levels__got' : ''}>
                  <span class="explore-levels__mark" aria-hidden="true">{got ? '\u2713' : '\u25CB'}</span>
                  <span>
                    <b>{levelName(l.level)}</b>
                    <span class="explore-sr">{t(got ? 'explore.badge.earnedSr' : 'explore.badge.notEarnedSr')}</span>
                    {': '}{levelNeeds(l)}
                  </span>
                </li>
              );
            })}
          </ul>
          {requiredCount > 0 ? <p class="explore-small explore-muted">{t('explore.badge.requiredWith', { count: requiredCount, titles: listOf(def.sections.filter((x) => x.required).map((x) => Explore.sectionTitle(b, x, bn)), i18n.language) })}</p> : null}
          <p>{t('explore.home.progress', { done: sum.electivesDone, total: sum.electivesTotal })}</p>
          {review ? <p>{review}</p> : null}
          <div class="explore-row">
            {primary ? <button type="button" class="kth-btn kth-btn--primary explore-btn" data-fk="act1" onClick={() => actionGo(primary)}>{actionLabel(primary)}</button>
              : <p class="explore-ok">{t('explore.badge.allDone')}</p>}
            {secondary ? <button type="button" class="kth-btn explore-btn" data-fk="act2" onClick={() => actionGo(secondary)}>{actionLabel(secondary)}</button> : null}
          </div>
          {levelsLeft ? (
            <div class="explore-row">
              {working ? (
                <>
                  <span class="explore-ok"><span aria-hidden="true">{'\u2713 '}</span>{t('explore.badge.workingOnThis')}</span>
                  <button type="button" class="kth-btn explore-btn" onClick={() => void ctl.stop(def.key)}>{t('explore.home.stop')}</button>
                </>
              ) : <button type="button" class="kth-btn explore-btn" onClick={() => void ctl.workOn(def.key)}>{t('explore.home.workOn')}</button>}
            </div>
          ) : null}
          {signIn.available ? (
            awarded.length > 0 && signIn.open
              ? <button type="button" class="kth-btn explore-btn" onClick={signIn.open}>{t('explore.badge.signInKeep')}</button>
              : <p class="explore-small explore-muted">{t('explore.badge.staysHere')}</p>
          ) : null}
        </div>
      </div>

      {buckets(b, t).map((bk) => {
        const secs = bk.sections.map((s) => sum.sections.get(s.key));
        const done = secs.filter((x) => x?.state === 'done').length;
        const prog = secs.filter((x) => x?.state === 'inProgress').length;
        return (
          <section key={bk.id} class="explore-sec-list" aria-labelledby={`explore-g-${bk.id || 'loose'}`}>
            <div class="explore-gh">
              <h2 class="explore-h2" id={`explore-g-${bk.id || 'loose'}`}>{bk.heading}</h2>
              <span class="explore-small explore-muted">
                {prog > 0 ? t('explore.badge.groupCountsActive', { done, total: bk.sections.length, inProgress: prog }) : t('explore.badge.groupCounts', { done, total: bk.sections.length })}
              </span>
            </div>
            <ul class="explore-secs">{bk.sections.map(card)}</ul>
          </section>
        );
      })}
    </div>
  );
}

/** A badge with steps gets the new page (size, path, stages, scores, clear); an older module keeps the page it had. */
export function BadgePage(props: BadgePageProps) {
  const b = props.ctl.badge(props.badgeKey);
  return b && isStepped(b.def) ? <BadgeSteppedPage {...props} /> : <LegacyBadgePage {...props} />;
}
