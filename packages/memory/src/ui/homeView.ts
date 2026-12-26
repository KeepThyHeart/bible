/**
 * Home (task 0287): one screen, no tabs. Top to bottom: the offer and reminder rows, the Start practicing
 * card, "Active lists" (a card per list, a dashed "Add list" card), "Paused lists" when there are any, and
 * "All verses" (filter, list picker, table). First open shows the add form and the starter sets instead.
 *
 * Returns the screen content only; the shell draws the page h1 and the buttons beside it.
 */

import type { AddVersesOutcome } from '../core/api';
import type { ListSummary, PassageView, PlanView } from '../core/types';
import { listStatus } from '../core/listStatus';
import { countStartedToday } from '../core/today';
import { renderAddAndStart } from './addAndStart';
import { openAddVerseDialog } from './addVerseDialog';
import { button, el } from './dom';
import { menuDropdown } from './dropdown';
import { calendarDaysBetween } from './format';
import type { PanelHost } from './host';
import { tr } from './i18n';
import { createList, deleteList, renameList } from './listActions';
import { renderListOrder } from './listsView';
import { progressRing } from './progressTile';
import { renderStartCard } from './startCard';
import { showModal } from './verseActions';
import { renderVersesSection } from './versesSection';
import './styles/home.css';

export interface HomeExtras {
  /** A verse just added from the Bible. */
  justAdded?: { passageId: number; reference: string; outcome?: AddVersesOutcome } | null;
  /** Reminder cards waiting to be answered. */
  reminders?: { waiting: number } | null;
  /** The just-added verse of the Home table (highlighted with "Practice now"). */
  highlight?: number;
}

export function renderHome(host: PanelHost, plan: PlanView, extras: HomeExtras = {}): HTMLElement {
  const root = el('section', { class: 'sm-screen sm-home' });

  const offer = renderOfferRow(host, extras.justAdded ?? null);
  if (offer) root.appendChild(offer);
  const reminders = renderRemindersRow(host, extras.reminders?.waiting ?? 0);
  if (reminders) root.appendChild(reminders);

  if (plan.passages.length === 0) {
    root.appendChild(renderFirstOpen(host));
    return root;
  }

  root.appendChild(renderStartCard(host, plan, { startedToday: countStartedToday(plan.passages, host.now()) }));

  const active = plan.lists.filter((l) => l.pausedAt == null);
  const paused = plan.lists.filter((l) => l.pausedAt != null);
  root.appendChild(renderActiveLists(host, plan, active));
  if (paused.length > 0) root.appendChild(renderPausedLists(host, plan, paused));
  root.appendChild(renderVersesSection(host, plan, extras.highlight !== undefined ? { highlight: extras.highlight } : {}));
  return root;
}

// ---------------------------------------------------------------------------
// Offer and reminders rows
// ---------------------------------------------------------------------------

function renderOfferRow(host: PanelHost, added: HomeExtras['justAdded']): HTMLElement | null {
  if (!added) return null;
  const startBtn = button(
    tr('memory.ui.today.practiceNow', 'Practice now'),
    () => {
      startBtn.disabled = true;
      void host.startSession(added.passageId).finally(() => {
        startBtn.disabled = false;
      });
    },
    { class: 'sm-btn sm-btn-primary sm-btn-small' },
  );
  return el('div', { class: 'sm-home-row sm-home-offer', attrs: { role: 'status' } }, [
    el('span', { class: 'sm-home-row-text', text: offerText(added) }),
    startBtn,
  ]);
}

function offerText(added: NonNullable<HomeExtras['justAdded']>): string {
  const params = { reference: added.reference };
  switch (added.outcome) {
    case 'revived':
      return tr('memory.ui.today.justRevived', 'Restored {reference} to Memory.', params);
    case 'exists':
      return tr('memory.ui.today.alreadyAdded', '{reference} is already in Memory.', params);
    default:
      return tr('memory.ui.today.justAdded', 'Added {reference} to Memory.', params);
  }
}

function renderRemindersRow(host: PanelHost, waiting: number): HTMLElement | null {
  if (!Number.isFinite(waiting) || waiting <= 0) return null;
  const label = tr('memory.ui.today.remindersWaiting', '{count, plural, one {# reminder waiting} other {# reminders waiting}}', { count: waiting });
  return el('div', { class: 'sm-home-row sm-home-reminders' }, [
    el('span', { class: 'sm-home-row-text', text: label }),
    button(
      tr('memory.ui.today.reviewReminders', 'Review'),
      () => host.go({ type: 'goCard' }),
      {
        class: 'sm-btn sm-btn-small',
        attrs: { 'aria-label': tr('memory.ui.today.reviewRemindersAria', '{label}. Review them.', { label }) },
      },
    ),
  ]);
}

// ---------------------------------------------------------------------------
// List cards
// ---------------------------------------------------------------------------

/** Share of verses learned, rounded down; 100 only when every verse is learned. */
export function learnedPercent(versesLearned: number, verses: number): number {
  if (verses <= 0) return 0;
  if (versesLearned >= verses) return 100;
  return Math.min(99, Math.floor((100 * versesLearned) / verses));
}

/** The items of a list's Options menu (Home cards and the list page). `onGone` runs after a delete. */
export function listOptionItems(host: PanelHost, plan: PlanView, list: ListSummary, onGone?: () => void) {
  const paused = list.pausedAt != null;
  return [
    {
      label: tr('memory.ui.lists.addVerse', 'Add verse'),
      onClick: () =>
        openAddVerseDialog(host, {
          lists: plan.lists,
          listId: list.id,
          onAdded: () => host.reload(),
        }),
    },
    { label: tr('memory.ui.lists.changeOrder', 'Change verse order'), onClick: () => openOrderDialog(host, plan, list) },
    { label: tr('memory.ui.verses.rename', 'Rename'), onClick: () => renameList(host, list) },
    {
      label: paused ? tr('memory.ui.lists.resume', 'Resume') : tr('memory.ui.lists.pause', 'Pause'),
      onClick: () => {
        void host.request({ type: 'setListPaused', id: list.id, paused: !paused }).then((reply) => {
          if (!reply.ok) {
            (host.fail ?? host.announce).call(host, reply.error);
            return;
          }
          host.announce(
            paused
              ? tr('memory.ui.lists.resumed', 'Resumed {name}.', { name: list.name })
              : tr('memory.ui.lists.pausedNote', 'Paused {name}. Its verses are left out of practice and reminders.', { name: list.name }),
          );
          host.reload();
        });
      },
    },
    {
      label: tr('memory.ui.verses.deleteList', 'Delete'),
      onClick: () => {
        deleteList(host, list, plan.lists);
        onGone?.();
      },
    },
  ];
}

function openOrderDialog(host: PanelHost, plan: PlanView, list: ListSummary): void {
  const body = renderListOrder(host, plan, list);
  const handle = showModal(host, {
    title: tr('memory.ui.lists.orderTitle', 'Verse order in {name}', { name: list.name }),
    body: [body],
    actions: [button(tr('memory.ui.card.panelDone', 'Done'), () => handle.close(), { class: 'sm-btn sm-btn-primary' })],
    onClose: () => host.reload(),
  });
  // Opening a verse from the order list leaves it.
  body.addEventListener('click', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.sm-order-ref')) handle.close();
  });
}

/** The "Options" trigger of a list: a quiet button with a chevron, a menu below it. */
export function optionsMenu(host: PanelHost, plan: PlanView, list: ListSummary, onGone?: () => void): HTMLElement {
  const trigger = button(tr('memory.ui.lists.options', 'Options'), () => undefined, {
    class: 'sm-btn sm-btn-quiet sm-btn-small sm-options-btn',
    attrs: { 'aria-label': tr('memory.ui.verses.listOptions', 'Options for {name}', { name: list.name }) },
  });
  trigger.append(' \u25be');
  return menuDropdown({
    trigger,
    align: 'end',
    label: tr('memory.ui.verses.listOptions', 'Options for {name}', { name: list.name }),
    // Built when opened, from the cache as it is then.
    items: () => {
      const fresh = host.data?.get() ?? plan;
      return listOptionItems(host, fresh, fresh.lists.find((l) => l.id === list.id) ?? list, onGone);
    },
  }).root;
}

function countsFor(plan: PlanView, list: ListSummary, now: number) {
  const passages = plan.passages.filter((pv) => pv.passage.collectionId === list.id);
  return { passages, st: listStatus(passages, now) };
}

function renderListCard(host: PanelHost, plan: PlanView, list: ListSummary): HTMLLIElement {
  const now = host.now();
  const { st } = countsFor(plan, list, now);
  const paused = list.pausedAt != null;
  const pct = learnedPercent(st.versesLearned, st.verses);
  const open = button(list.name, () => host.go({ type: 'goList', id: list.id }), {
    class: 'sm-listcard-name',
    attrs: { 'aria-label': tr('memory.ui.home.openList', 'Open {name}', { name: list.name }) },
  });
  const learned = st.verses === 0
    ? tr('memory.ui.home.listNoVerses', 'No verses yet')
    : tr('memory.ui.home.listLearning', '{learned} of {verses, plural, one {# verse} other {# verses}} learned', { learned: st.versesLearned, verses: st.verses });
  const due = !paused && st.dueCount > 0 ? tr('memory.ui.home.dueCount', '{count} due', { count: st.dueCount }) : null;
  const li = el('li', { class: `sm-listcard${paused ? ' sm-listcard-paused' : ''}`, attrs: { 'data-list-id': String(list.id) } }, [
    progressRing({
      value: pct,
      label: tr('memory.ui.home.listRingLabel', '{name}: progress', { name: list.name }),
      ...(pct === 100 ? { tone: 'success' as const } : {}),
    }),
    el('div', { class: 'sm-listcard-body' }, [
      open,
      el('span', { class: 'sm-listcard-meta', text: learned }),
      paused ? el('span', { class: 'sm-listcard-tag', text: tr('memory.ui.card.paused', 'Paused') }) : due ? el('span', { class: 'sm-listcard-due', text: due }) : null,
    ]),
    el('div', { class: 'sm-listcard-options' }, [optionsMenu(host, plan, list)]),
  ]);
  // The whole card opens the list; the buttons inside keep their own jobs.
  li.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    if (!t || t.closest('button, a, [role="menu"], .sm-dd')) return;
    host.go({ type: 'goList', id: list.id });
  });
  return li;
}

function renderActiveLists(host: PanelHost, plan: PlanView, active: ListSummary[]): HTMLElement {
  const addTrigger = button('', () => undefined, { class: 'sm-listcard sm-listcard-add' });
  addTrigger.append(el('span', { class: 'sm-listcard-plus', text: '+', attrs: { 'aria-hidden': 'true' } }), tr('memory.ui.home.addList', 'Add list'));
  const add = menuDropdown({
    trigger: addTrigger,
    label: tr('memory.ui.home.addList', 'Add list'),
    items: () => [
      { label: tr('memory.ui.home.newEmptyList', 'New empty list'), onClick: () => createList(host, () => undefined) },
      { label: tr('memory.ui.lists.browseStarters', 'Browse starter sets'), onClick: () => host.go({ type: 'goStarters' }) },
    ],
  });
  const grid = el('ul', { class: 'sm-listgrid', attrs: { 'aria-label': tr('memory.ui.home.activeLists', 'Active lists') } }, [
    ...active.map((l) => renderListCard(host, plan, l)),
    el('li', { class: 'sm-listgrid-add' }, [add.root]),
  ]);
  return el('section', { class: 'sm-block sm-home-lists' }, [
    el('h2', { class: 'sm-block-title', text: tr('memory.ui.home.activeLists', 'Active lists') }),
    el('p', { class: 'sm-hint', text: tr('memory.ui.home.activeHint', 'Click a list to practice and review it.') }),
    grid,
  ]);
}

function renderPausedLists(host: PanelHost, plan: PlanView, paused: ListSummary[]): HTMLElement {
  return el('section', { class: 'sm-block sm-home-lists sm-home-paused' }, [
    el('h2', { class: 'sm-block-title', text: tr('memory.ui.home.pausedLists', 'Paused lists') }),
    el('p', { class: 'sm-hint', text: tr('memory.ui.home.pausedHint', 'Paused lists are left out of practice and reminders.') }),
    el('ul', { class: 'sm-listgrid', attrs: { 'aria-label': tr('memory.ui.home.pausedLists', 'Paused lists') } }, paused.map((l) => renderListCard(host, plan, l))),
  ]);
}

void calendarDaysBetween;
void ({} as PassageView);

// ---------------------------------------------------------------------------
// First open
// ---------------------------------------------------------------------------

function renderFirstOpen(host: PanelHost): HTMLElement {
  return el('div', { class: 'sm-home-first' }, [
    el('h2', { class: 'sm-screen-title sm-home-welcome', text: tr('memory.ui.today.welcomeTitle', 'Learn Scripture by heart'), attrs: { tabindex: '-1' } }),
    renderAddAndStart(host),
    el('div', { class: 'sm-home-first-actions' }, [
      button(tr('memory.ui.lists.browseStarters', 'Browse starter sets'), () => host.go({ type: 'goStarters' }), { class: 'sm-btn' }),
    ]),
    el('p', {
      class: 'sm-hint sm-home-tip',
      text: tr('memory.ui.today.memorizeTip', 'Or right-click any verse in the Bible and choose Memorize.'),
    }),
  ]);
}
