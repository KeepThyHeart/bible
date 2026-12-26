/**
 * The Start practicing card (task 0287), on Home and on a list page.
 *
 * A heading, the counts, one solid Start button and two plain indicators beside it: how long (a menu of
 * 5 to 30 minutes) and what to practice (Auto, or Custom with its own panel). Both choices are saved
 * (`PlanView.practice`, by list name) and shared by Home and the list pages. After a chunk the card reads
 * "{n} minutes done" with Practice more and Done for today; that state is for the session only.
 */

import { reciteEnabled } from '../core/features';
import { PRACTICE_ACTIVITIES, PRACTICE_MINUTES, practiceBlocked, resolvePracticeLists } from '../core/practiceSettings';
import type { PracticeSettings, VerseMix } from '../core/practiceSettings';
import { runCounts, runQueue } from '../core/today';
import type { ListSummary, PlanView, Rung } from '../core/types';
import { countStartedToday, todayQueue } from '../core/today';
import { button, el } from './dom';
import { menuDropdown, panelDropdown } from './dropdown';
import { calendarDaysBetween, formatShortDate, RUNG_LABEL } from './format';
import type { PanelHost } from './host';
import { tr } from './i18n';
import { PracticeClock } from './practiceClock';
import { startReciteRun } from './activities';
import { clearChunks, minutesDone, runScope } from './runState';
import './styles/startCard.css';

const SVG = 'http://www.w3.org/2000/svg';

function icon(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '22');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'sm-ind-icon');
  for (const d of paths) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function clockIcon(): SVGSVGElement {
  const svg = icon(['M12 7v5l3.5 2']);
  const c = document.createElementNS(SVG, 'circle');
  c.setAttribute('cx', '12');
  c.setAttribute('cy', '12');
  c.setAttribute('r', '9');
  svg.prepend(c);
  return svg;
}
const shuffleIcon = (): SVGSVGElement =>
  icon(['M3 7h3.5c5 0 6 10 11 10H21', 'M3 17h3.5c1.8 0 3-1.3 4-2.9', 'M13.5 9.9c1-1.6 2.2-2.9 4-2.9H21', 'M18 4l3 3-3 3', 'M18 14l3 3-3 3']);
const slidersIcon = (): SVGSVGElement => icon(['M3 7h9', 'M18 7h3', 'M3 17h3', 'M12 17h9', 'M15 4.5v5', 'M9 14.5v5']);
function chevron(): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'sm-ind-chev');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', 'M2.5 4.5 6 8l3.5-3.5');
  svg.appendChild(p);
  return svg;
}

export interface StartCardOptions {
  /** A list page: practice just this list (a paused list too), and no Lists part in Custom. */
  list?: ListSummary;
  /** Verses started today across all lists (the new-verse cap). */
  startedToday?: number;
}

/** "Custom", "Custom: Review only", "Custom: Review only, First letters, Psalms", "Custom: 4 activities, 2 lists". */
export function modeLabel(settings: PracticeSettings, lists: readonly ListSummary[], onListPage: boolean, reciteShown: boolean): string {
  if (settings.mode !== 'custom') return tr('memory.ui.card.modeAuto', 'Auto');
  const parts: string[] = [];
  if (settings.verses === 'review') parts.push(tr('memory.ui.card.verseReview', 'Review only'));
  else if (settings.verses === 'new') parts.push(tr('memory.ui.card.verseNew', 'New verses only'));
  const all = reciteShown ? [...PRACTICE_ACTIVITIES, 'recite' as Rung] : PRACTICE_ACTIVITIES;
  const acts = settings.activities.filter((a) => all.includes(a));
  const narrowed = acts.length !== PRACTICE_ACTIVITIES.length || settings.activities.includes('recite');
  if (acts.length === 0) parts.push(tr('memory.ui.card.activitiesCount', '{count, plural, one {# activity} other {# activities}}', { count: 0 }));
  else if (narrowed || acts.length !== all.length) {
    parts.push(acts.length === 1 ? RUNG_LABEL[acts[0]!] : tr('memory.ui.card.activitiesCount', '{count, plural, one {# activity} other {# activities}}', { count: acts.length }));
  }
  if (!onListPage) {
    const ids = resolvePracticeLists(settings, lists);
    const everyActive = lists.filter((l) => l.pausedAt == null).map((l) => l.id);
    const isDefault = settings.lists === null || (ids.size === everyActive.length && everyActive.every((id) => ids.has(id)));
    if (!isDefault) {
      const chosen = lists.filter((l) => ids.has(l.id));
      parts.push(chosen.length === 1 ? chosen[0]!.name : tr('memory.ui.card.listsCount', '{count, plural, one {# list} other {# lists}}', { count: chosen.length }));
    }
  }
  const head = tr('memory.ui.card.modeCustom', 'Custom');
  return parts.length === 0 ? head : `${head}: ${parts.join(', ')}`;
}

export function renderStartCard(host: PanelHost, plan: PlanView, opts: StartCardOptions = {}): HTMLElement {
  const list = opts.list;
  const lists = plan.lists;
  const scope = runScope(list?.id);
  let settings: PracticeSettings = { ...(plan.practice ?? defaultSettings()) };
  const reciteShown = reciteEnabled() && plan.speech.state === 'ready' && plan.speech.unknown !== true;
  const now = host.now();

  const root = el('section', { class: 'sm-card sm-start', attrs: { 'aria-label': tr('memory.ui.card.heading', 'Start practicing') } });
  const body = el('div', { class: 'sm-start-body' });
  root.appendChild(body);

  const startedToday = opts.startedToday ?? countStartedToday(plan.passages, now);

  function queueOpts(s: PracticeSettings) {
    return {
      settings: s,
      ...(list ? { listId: list.id } : {}),
      ...(s.mode === 'custom' && !list ? { lists: resolvePracticeLists(s, lists) } : {}),
      paused: new Set(lists.filter((l) => l.pausedAt != null).map((l) => l.id)),
      startedToday,
    };
  }

  function save(next: PracticeSettings): void {
    const before = settings;
    settings = next;
    // The cache is patched at once, so the card (and a redraw) shows the choice; undone if it is not saved.
    Object.assign(plan, { practice: next });
    paint();
    void host.request({ type: 'setPracticeSettings', settings: next }).then((reply) => {
      if (reply.ok) return;
      settings = before;
      Object.assign(plan, { practice: before });
      (host.fail ?? host.announce).call(host, reply.error);
      paint();
    });
  }

  function countsText(s: PracticeSettings): { text: string; empty: boolean } {
    const c = runCounts(plan.passages, now, queueOpts(s));
    const review = c.review;
    const fresh = c.new;
    const both = s.mode === 'auto' || s.verses === 'both';
    const auto = s.mode === 'auto';
    if (both && review > 0 && fresh > 0) {
      if (auto) return { text: tr('memory.ui.card.countsBothToday', '{review, plural, one {# verse} other {# verses}} to review, {fresh} new today', { review, fresh }), empty: false };
      return { text: tr('memory.ui.card.countsBoth', '{review, plural, one {# verse} other {# verses}} to review, {fresh} new', { review, fresh }), empty: false };
    }
    if ((both || s.verses === 'review') && review > 0) {
      return { text: tr('memory.ui.card.countsReview', '{review, plural, one {# verse} other {# verses}} to review', { review }), empty: false };
    }
    if ((both || s.verses === 'new') && fresh > 0) {
      if (auto) return { text: tr('memory.ui.card.countsNewToday', '{fresh, plural, one {# new verse} other {# new verses}} today', { fresh }), empty: false };
      return { text: tr('memory.ui.card.countsNew', '{fresh, plural, one {# new verse} other {# new verses}}', { fresh }), empty: false };
    }
    if (c.more > 0 && s.mode === 'custom' && review === 0 && fresh === 0) {
      return { text: tr('memory.ui.card.countsMore', '{more, plural, one {# verse} other {# verses}} to practice', { more: c.more }), empty: false };
    }
    return { text: '', empty: true };
  }

  /** Where the next review is, when nothing is due: "Next review tomorrow: 3 verses". */
  function upcomingText(): string | null {
    const pool = list ? plan.passages.filter((pv) => pv.passage.collectionId === list.id) : plan.passages.filter((pv) => !lists.find((l) => l.id === pv.passage.collectionId)?.pausedAt);
    const up = todayQueue(pool, now, { startedToday }).upcoming;
    if (!up) return null;
    if (calendarDaysBetween(now, up.day) <= 1) {
      return tr('memory.ui.today.upcomingTomorrow', '{count, plural, one {Next review tomorrow: # verse} other {Next review tomorrow: # verses}}', { count: up.count });
    }
    return tr('memory.ui.today.upcomingOn', '{count, plural, one {Next review {date}: # verse} other {Next review {date}: # verses}}', { count: up.count, date: formatShortDate(up.day, now) });
  }

  function startRun(btn: HTMLButtonElement): void {
    btn.disabled = true;
    const clock = new PracticeClock(settings.minutes * 60_000);
    void host
      .startFlow({ kind: 'run', settings, done: [], clock, ...(list ? { list: list.id } : {}) })
      .finally(() => {
        btn.disabled = false;
      });
  }

  // Built once: the indicators keep their place (and an open panel) while the choices change.
  const heading = el('h2', { class: 'sm-start-title' });
  const lineEl = el('p', { class: 'sm-start-line', attrs: { role: 'status' } });
  const upcomingEl = el('p', { class: 'sm-start-meta' });
  const startBtn = button('', () => startRun(startBtn), { class: 'sm-btn sm-btn-primary sm-start-btn' });

  const lenText = el('span');
  const lenBtn = button('', () => undefined, { class: 'sm-ind' });
  lenBtn.append(clockIcon(), lenText, chevron());
  const len = menuDropdown({
    trigger: lenBtn,
    label: tr('memory.ui.card.lengthLabel', 'How long to practice'),
    radio: true,
    items: () =>
      PRACTICE_MINUTES.map((m) => ({
        label: tr('memory.ui.card.minutes', '{minutes} minutes', { minutes: m }),
        checked: m === settings.minutes,
        onClick: () => save({ ...settings, minutes: m }),
      })),
  });

  const modeText = el('span');
  const modeBtn = button('', () => undefined, { class: 'sm-ind sm-ind-mode' });
  let modeIcon: SVGSVGElement = shuffleIcon();
  modeBtn.append(modeIcon, modeText, chevron());
  const mode = panelDropdown({
    trigger: modeBtn,
    label: tr('memory.ui.card.modeLabel', 'What to practice'),
    fill: (panel, close) => fillModePanel(panel, close),
  });

  const doneBtn = button(tr('memory.ui.card.doneForToday', 'Done for today'), () => {
    clearChunks(scope);
    paint();
  }, { class: 'sm-btn sm-btn-quiet sm-start-done' });
  const handsFree = button(tr('memory.ui.card.handsFree', 'Recite hands-free'), () => void startReciteRun(host, { kind: 'due' }, 'handsfree'), {
    class: 'sm-btn sm-btn-quiet sm-start-handsfree',
  });
  body.append(heading, lineEl, upcomingEl, el('div', { class: 'sm-start-actions' }, [startBtn, len.root, mode.root, doneBtn]), handsFree);

  function paint(): void {
    const doneMinutes = minutesDone(scope);
    const blocked = practiceBlocked(settings);
    const counts = countsText(settings);
    const hasItems = !counts.empty && blocked === null && runQueue(plan.passages, now, queueOpts(settings)).length > 0;

    heading.textContent =
      doneMinutes > 0
        ? tr('memory.ui.card.minutesDone', '{minutes, plural, one {# minute done} other {# minutes done}}', { minutes: doneMinutes })
        : tr('memory.ui.card.heading', 'Start practicing');
    if (doneMinutes > 0 && !hasItems && blocked === null) lineEl.textContent = tr('memory.ui.card.ranOut', 'That is everything for now. Nothing more is due.');
    else if (doneMinutes > 0) lineEl.textContent = tr('memory.ui.card.keepGoing', 'Keep going, or stop here for today.');
    else if (blocked === 'activities') lineEl.textContent = tr('memory.ui.card.chooseActivity', 'Choose at least one activity.');
    else if (blocked === 'lists') lineEl.textContent = tr('memory.ui.card.chooseList', 'Choose at least one list.');
    else if (hasItems) lineEl.textContent = counts.text;
    else lineEl.textContent = tr('memory.ui.card.nothingNow', 'Nothing to practice right now.');
    const upcoming = !hasItems && blocked === null ? upcomingText() : null;
    upcomingEl.textContent = upcoming ?? '';
    upcomingEl.hidden = upcoming === null;

    startBtn.textContent = doneMinutes > 0 ? tr('memory.ui.card.practiceMore', 'Practice more') : tr('memory.ui.card.start', 'Start');
    startBtn.disabled = blocked !== null || !hasItems;

    const minutesText = tr('memory.ui.card.minutes', '{minutes} minutes', { minutes: settings.minutes });
    lenText.textContent = minutesText;
    lenBtn.setAttribute('aria-label', tr('memory.ui.card.lengthAria', 'How long to practice: {minutes} minutes', { minutes: settings.minutes }));

    const label = modeLabel(settings, lists, list !== undefined, reciteShown);
    modeText.textContent = label;
    modeBtn.setAttribute('aria-label', tr('memory.ui.card.modeAria', 'What to practice: {label}', { label }));
    const wantIcon = settings.mode === 'custom' ? slidersIcon() : shuffleIcon();
    modeIcon.replaceWith(wantIcon);
    modeIcon = wantIcon;

    doneBtn.hidden = doneMinutes === 0;
    handsFree.hidden = !(reciteShown && plan.speech.handsFree && plan.reciteDueCount > 0 && !list);
  }

  /** The Custom panel; stays open while choices change (only its own parts and the card line update). */
  function fillModePanel(panel: HTMLElement, close: () => void): HTMLElement | null {
    const radios = (
      [
        ['auto', tr('memory.ui.card.modeAuto', 'Auto'), tr('memory.ui.card.modeAutoHint', 'Reviews and new verses, whatever needs it most.')],
        ['custom', tr('memory.ui.card.modeCustom', 'Custom'), tr('memory.ui.card.modeCustomHint', 'Choose the verses, activities and lists.')],
      ] as const
    ).map(([value, name, hint]) => {
      const input = el('input', { type: 'radio', class: 'kth-check__input', attrs: { name: 'sm-mode', 'data-mode': value } });
      input.checked = settings.mode === value;
      input.addEventListener('change', () => {
        save({ ...settings, mode: value });
        reopen();
      });
      return el('label', { class: 'kth-check sm-dd-radio' }, [
        input,
        el('span', { class: 'kth-check__label' }, [el('b', { text: name }), el('br'), el('span', { class: 'kth-check__hint', text: hint })]),
      ]);
    });
    panel.append(...radios);

    if (settings.mode === 'custom') {
      const group = (legend: string, children: HTMLElement[]): HTMLElement =>
        el('fieldset', { class: 'sm-dd-group' }, [el('legend', { text: legend }), ...children]);
      const check = (text: string, on: boolean, change: (v: boolean) => void, extra?: string): HTMLElement => {
        const input = el('input', { type: 'checkbox', class: 'kth-check__input' });
        input.checked = on;
        input.addEventListener('change', () => change(input.checked));
        return el('label', { class: 'kth-check sm-dd-check' }, [input, el('span', { class: 'kth-check__label', text: extra ? `${text} (${extra})` : text })]);
      };
      const radio = (text: string, value: VerseMix): HTMLElement => {
        const input = el('input', { type: 'radio', class: 'kth-check__input', attrs: { name: 'sm-verses' } });
        input.checked = settings.verses === value;
        input.addEventListener('change', () => save({ ...settings, verses: value }));
        return el('label', { class: 'kth-check sm-dd-check' }, [input, el('span', { class: 'kth-check__label', text })]);
      };
      panel.appendChild(
        group(tr('memory.ui.card.groupVerses', 'Verses'), [
          radio(tr('memory.ui.card.verseBoth', 'Review and new'), 'both'),
          radio(tr('memory.ui.card.verseReview', 'Review only'), 'review'),
          radio(tr('memory.ui.card.verseNew', 'New verses only'), 'new'),
        ]),
      );
      const rungs: Rung[] = reciteShown ? [...PRACTICE_ACTIVITIES, 'recite'] : [...PRACTICE_ACTIVITIES];
      panel.appendChild(
        group(
          tr('memory.ui.card.groupActivities', 'Activities'),
          rungs.map((r) =>
            check(RUNG_LABEL[r], settings.activities.includes(r), (on) => {
              const set = new Set(settings.activities);
              if (on) set.add(r);
              else set.delete(r);
              save({ ...settings, activities: [...set] as Rung[] });
            }),
          ),
        ),
      );
      if (!list) {
        const chosen = resolvePracticeLists(settings, lists);
        panel.appendChild(
          group(
            tr('memory.ui.card.groupLists', 'Lists'),
            lists.map((l) =>
              check(
                l.name,
                chosen.has(l.id),
                (on) => {
                  const ids = resolvePracticeLists(settings, lists);
                  if (on) ids.add(l.id);
                  else ids.delete(l.id);
                  save({ ...settings, lists: lists.filter((x) => ids.has(x.id)).map((x) => x.name) });
                },
                l.pausedAt != null ? tr('memory.ui.card.paused', 'Paused') : undefined,
              ),
            ),
          ),
        );
      }
    }
    panel.appendChild(button(tr('memory.ui.card.panelDone', 'Done'), close, { class: 'sm-btn sm-btn-primary sm-dd-done' }));

    function reopen(): void {
      // Rebuild the panel in place for the new mode (the trigger keeps its place in the card).
      const keep = panel.querySelector<HTMLInputElement>(`input[data-mode="${settings.mode}"]`);
      panel.replaceChildren();
      fillModePanel(panel, close);
      panel.querySelector<HTMLInputElement>(`input[data-mode="${settings.mode}"]`)?.focus({ preventScroll: true });
      void keep;
    }
    return panel.querySelector<HTMLInputElement>(`input[data-mode="${settings.mode}"]`);
  }

  paint();
  return root;
}

function defaultSettings(): PracticeSettings {
  return { minutes: 10, mode: 'auto', verses: 'both', activities: [...PRACTICE_ACTIVITIES], lists: null };
}
