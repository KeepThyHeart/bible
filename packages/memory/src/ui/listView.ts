/**
 * A list's page (task 0287): the Start practicing card for just this list beside a large ring with the
 * counts (learned, learning, not started), then "Verses in this list". The shell draws the back button, the
 * breadcrumb and Options. A paused list says so and can still be practiced here.
 */

import { listStatus } from '../core/listStatus';
import { countStartedToday, verseStatus } from '../core/today';
import type { ListSummary, PlanView } from '../core/types';
import { el } from './dom';
import type { PanelHost } from './host';
import { learnedPercent } from './homeView';
import { tr } from './i18n';
import { progressRing } from './progressTile';
import { renderStartCard } from './startCard';
import { renderVersesSection } from './versesSection';
import './styles/listPage.css';

export function renderListPage(host: PanelHost, plan: PlanView, list: ListSummary, extras: { highlight?: number } = {}): HTMLElement {
  const now = host.now();
  const passages = plan.passages.filter((pv) => pv.passage.collectionId === list.id);
  const st = listStatus(passages, now);
  let learned = 0;
  let learning = 0;
  let fresh = 0;
  for (const pv of passages) {
    const status = verseStatus(pv, now).status;
    const n = pv.passage.verseCount;
    if (status === 'known') learned += n;
    else if (status === 'learning') learning += n;
    else fresh += n;
  }
  const pct = learnedPercent(st.versesLearned, st.verses);
  const count = (n: number, label: string, kind: string): HTMLElement =>
    el('li', { class: `sm-listhero-count sm-listhero-${kind}` }, [
      el('span', { class: 'sm-listhero-n', text: String(n) }),
      el('span', { text: label }),
    ]);

  const hero = el('div', { class: 'sm-listhero' }, [
    renderStartCard(host, plan, { list, startedToday: countStartedToday(plan.passages, now) }),
    el('div', { class: 'sm-listhero-side' }, [
      progressRing({
        value: pct,
        label: tr('memory.ui.home.listRingLabel', '{name}: progress', { name: list.name }),
        ...(pct === 100 ? { tone: 'success' as const } : {}),
      }),
      el('ul', { class: 'sm-listhero-counts', attrs: { 'aria-label': tr('memory.ui.list.countsLabel', 'Verses by progress') } }, [
        count(learned, tr('memory.ui.list.learned', 'learned'), 'learned'),
        count(learning, tr('memory.ui.list.learning', 'learning'), 'learning'),
        count(fresh, tr('memory.ui.list.notStarted', 'not started'), 'new'),
      ]),
    ]),
  ]);

  const root = el('section', { class: 'sm-screen sm-listpage' });
  if (list.pausedAt != null) {
    root.appendChild(el('p', { class: 'sm-hint sm-listpage-paused', text: tr('memory.ui.list.pausedNote', 'This list is paused. It is left out of practice and reminders on Home.') }));
  }
  root.append(hero, renderVersesSection(host, plan, { listId: list.id, ...(extras.highlight !== undefined ? { highlight: extras.highlight } : {}) }));
  return root;
}
