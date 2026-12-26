/**
 * The verse table of Home ("All verses") and of a list page ("Verses in this list"), task 0287.
 *
 * A heading, a filter box, a list picker (Home with several lists only), "+ Add verse", and one compact
 * table: a star, the reference, the list (Home only), one square per activity and the next review.
 * Starred verses come first, then the rest by need (`sortByNeed`).
 *
 * The filter redraws only the table body on each keystroke, so the box keeps focus and caret. The text
 * is matched as a reference (`host.referenceFilter`, else the reference text) and combines with the
 * picker. The text and the picker are kept per screen for the session so a redraw does not lose them.
 */

import { activityBlocks, BLOCK_RUNGS, sortByNeed } from '../core/progress';
import { reciteEnabled } from '../core/features';
import { verseStatus } from '../core/today';
import type { ListSummary, PassageView, PlanView, Rung } from '../core/types';
import type { ActivityBlock } from '../core/progress';
import { blocksFocusin, blocksKeydown, blockTag, blockWord, notNeededBlock, renderBlockLegend, renderBlockSquare, startBlock } from './activityBlocks';
import { openAddVerseDialog } from './addVerseDialog';
import { button, el } from './dom';
import { menu, translationTag } from './components';
import { RUNG_LABEL } from './format';
import type { PanelHost } from './host';
import { tr } from './i18n';
import { nextReviewText } from './verseStatusUi';
import { practiceVerse, verseMenuItems } from './verseActions';
import './styles/verses.css';

export interface VersesSectionOptions {
  /** A list page: just this list's verses, no picker and no List column. */
  listId?: number;
  /** A just-added verse id (shown highlighted with "Practice now"). */
  highlight?: number;
}

/** The typed filter and the picked list, per screen ('home' or 'list:{id}'), for the session. */
const memory = new Map<string, { text: string; list: 'all' | number }>();
const stateFor = (key: string): { text: string; list: 'all' | number } => {
  let s = memory.get(key);
  if (!s) memory.set(key, (s = { text: '', list: 'all' }));
  return s;
};

/** A typed text that looks like a whole reference (book, chapter, optional verses): offers "+ Add it". */
const COMPLETE_REFERENCE = /^(\d\s*)?[\p{L}.]+(\s+[\p{L}.]+)*\s+\d+(\s*:\s*\d+(\s*[-\u2013]\s*\d+)?)?$/u;

/** Starred first, then the rest; each group in by-need order. */
export function orderVerses(shown: readonly PassageView[], now: number): PassageView[] {
  const starred = sortByNeed(shown.filter((pv) => pv.passage.starredAt != null), now);
  const rest = sortByNeed(shown.filter((pv) => pv.passage.starredAt == null), now);
  return [...starred, ...rest];
}

/** A test on a passage for the typed text: the host's reference filter, else a plain match on the reference. */
export function textMatcher(host: PanelHost, text: string): (pv: PassageView) => boolean {
  const trimmed = text.trim();
  if (trimmed === '') return () => true;
  if (host.referenceFilter) {
    const test = host.referenceFilter(trimmed);
    return (pv) => test({ startVerseId: pv.passage.startVerseId, endVerseId: pv.passage.endVerseId });
  }
  const needle = trimmed.toLowerCase();
  return (pv) => pv.passage.reference.toLowerCase().includes(needle);
}

export function renderVersesSection(host: PanelHost, plan: PlanView, opts: VersesSectionOptions = {}): HTMLElement {
  const now = host.now();
  const lists = plan.lists;
  const listPage = opts.listId !== undefined;
  const key = listPage ? `list:${opts.listId}` : 'home';
  const mem = stateFor(key);
  if (!listPage && typeof mem.list === 'number' && !lists.some((l) => l.id === mem.list)) mem.list = 'all';
  const listName = new Map(lists.map((l) => [l.id, l.name] as const));
  const speechUnknown = (plan.speech as { unknown?: boolean } | undefined)?.unknown === true;
  const reciteShown = reciteEnabled() && !speechUnknown;

  const root = el('section', { class: 'sm-block sm-verses', attrs: { 'aria-labelledby': 'sm-verses-heading' } });
  root.appendChild(
    el('h2', {
      class: 'sm-block-title',
      id: 'sm-verses-heading',
      text: listPage ? tr('memory.ui.verses.inList', 'Verses in this list') : tr('memory.ui.verses.allVerses', 'All verses'),
    }),
  );

  const addVerse = (reference?: string): void =>
    openAddVerseDialog(host, {
      lists,
      listId: listPage ? opts.listId! : typeof mem.list === 'number' ? mem.list : null,
      ...(reference ? { reference } : {}),
      onAdded: (passage) => {
        if (listPage) host.go({ type: 'goList', id: opts.listId!, highlight: passage.id });
        else host.go({ type: 'goHome', highlight: passage.id });
      },
    });

  const scope = (): PassageView[] =>
    plan.passages.filter((pv) => (listPage ? pv.passage.collectionId === opts.listId : mem.list === 'all' || pv.passage.collectionId === mem.list));

  // --- controls ---
  const filterInput = el('input', {
    class: 'sm-input sm-verses-filter',
    id: 'sm-verses-filter',
    type: 'text',
    value: mem.text,
    placeholder: tr('memory.ui.verses.filterPlaceholder', 'Find a reference, such as 1co 12 or ro 3:23'),
    attrs: { autocomplete: 'off', spellcheck: 'false', 'aria-label': tr('memory.ui.verses.filterLabel', 'Find a verse by reference') },
  }) as HTMLInputElement;
  filterInput.value = mem.text;

  const controls = el('div', { class: 'sm-verses-head' }, [filterInput]);
  if (!listPage && lists.length > 1) {
    const countOf = (id: number): number => plan.passages.filter((pv) => pv.passage.collectionId === id).length;
    const select = el('select', { class: 'sm-select sm-list-picker', id: 'sm-verses-list', attrs: { 'aria-label': tr('memory.ui.verses.listPickerLabel', 'List') } });
    select.appendChild(el('option', { text: tr('memory.ui.verses.listPickerAll', 'All lists'), value: 'all' }));
    for (const l of lists) {
      select.appendChild(el('option', { text: tr('memory.ui.verses.chipList', '{name} ({count})', { name: l.name, count: countOf(l.id) }), value: String(l.id) }));
    }
    select.value = String(mem.list);
    select.addEventListener('change', () => {
      mem.list = select.value === 'all' ? 'all' : Number(select.value);
      rebuild();
    });
    controls.appendChild(select);
  }
  controls.appendChild(button(tr('memory.ui.verses.addVerseButton', '+ Add verse'), () => addVerse(), { class: 'sm-btn sm-btn-primary sm-verses-add-btn' }));
  root.appendChild(controls);

  // --- table ---
  const wrap = el('div', { class: 'kth-table-wrap sm-verses-table-wrap' });
  const message = el('div', { class: 'sm-verses-none', attrs: { role: 'status' }, hidden: true });
  const legend = renderBlockLegend();
  root.append(wrap, message, legend);

  let token = 0;
  function rebuild(): void {
    const run = ++token;
    void run;
    const inScope = scope();
    const derived = deriveRows(plan, inScope, key + '|' + String(mem.list), now, reciteShown);
    const match = textMatcher(host, mem.text);
    const rows = derived.sorted.filter(match);
    const showList = !listPage && mem.list === 'all' && lists.length > 1;
    wrap.replaceChildren();
    message.replaceChildren();
    message.hidden = true;
    if (plan.passages.length === 0 || (inScope.length === 0 && mem.text.trim() === '')) {
      legend.hidden = true;
      message.hidden = false;
      message.append(el('p', { text: listPage ? tr('memory.ui.verses.emptyList', 'No verses in this list yet.') : tr('memory.ui.verses.emptyAll', 'No verses yet.') }));
      return;
    }
    if (rows.length === 0) {
      legend.hidden = true;
      message.hidden = false;
      message.append(el('p', { text: tr('memory.ui.verses.noMatch', 'No verses match "{text}".', { text: mem.text.trim() }) }));
      if (COMPLETE_REFERENCE.test(mem.text.trim())) {
        message.append(button(tr('memory.ui.verses.addIt', '+ Add it'), () => addVerse(mem.text.trim()), { class: 'sm-btn sm-btn-small' }));
      }
      return;
    }
    legend.hidden = false;
    const ctx: RowCtx = { host, lists, listName, now, showList, derived: { ...derived, sorted: rows }, byId: new Map(), plan };
    const reciteReady = plan.speech?.state === 'ready';
    const table = el('table', {
      class: 'kth-table sm-verses-table',
      attrs: { 'aria-label': tr('memory.ui.verses.rowsLabel', 'Your verses'), 'aria-rowcount': String(rows.length + 1), ...(reciteReady ? {} : { 'data-recite-na': '' }) },
    });
    table.appendChild(renderHead(ctx));
    const body = el('tbody');
    table.appendChild(body);
    installRowDelegation(body, ctx);
    renderRowsChunked(body, ctx, opts.highlight);
    wrap.appendChild(table);
  }

  filterInput.addEventListener('input', () => {
    mem.text = filterInput.value;
    rebuild();
  });
  rebuild();
  return root;
}

/** Rows painted before the first frame; the rest follow in chunks. */
const FIRST_ROWS = 40;
const CHUNK_ROWS = 60;

interface Derived {
  sorted: PassageView[];
  blocks: Map<number, Map<Rung, ActivityBlock>>;
  /** The activity columns: the union of the shown rows' blocks, in `BLOCK_RUNGS` order. */
  columns: Rung[];
}

interface RowCtx {
  host: PanelHost;
  lists: ListSummary[];
  listName: Map<number, string>;
  now: number;
  showList: boolean;
  derived: Derived;
  /** Verses of the rows built so far, by passage id (for the delegated handlers). */
  byId: Map<number, PassageView>;
  plan: PlanView;
}

/** The sorted rows, their blocks and the columns, computed once per cache version (plan object), filter and minute. */
const derivedCache = new WeakMap<PlanView, Map<string, Derived>>();

function deriveRows(
  plan: PlanView,
  shown: readonly PassageView[],
  filter: string,
  now: number,
  reciteShown: boolean,
): Derived {
  let perPlan = derivedCache.get(plan);
  if (!perPlan) derivedCache.set(plan, (perPlan = new Map()));
  const key = `${filter}|${reciteShown ? 1 : 0}|${Math.floor(now / 60_000)}`;
  let hit = perPlan.get(key);
  if (!hit) {
    if (perPlan.size > 24) perPlan.clear();
    const blocks = new Map<number, Map<Rung, ActivityBlock>>();
    const used = new Set<Rung>();
    for (const pv of shown) {
      const byRung = new Map<Rung, ActivityBlock>();
      for (const b of activityBlocks(pv, { reciteShown })) {
        byRung.set(b.rung, b);
        used.add(b.rung);
      }
      blocks.set(pv.passage.id, byRung);
    }
    hit = { sorted: orderVerses(shown, now), blocks, columns: BLOCK_RUNGS.filter((r) => used.has(r)) };
    perPlan.set(key, hit);
  }
  return hit;
}

function blockOf(ctx: RowCtx, pv: PassageView, rung: Rung): ActivityBlock {
  return ctx.derived.blocks.get(pv.passage.id)?.get(rung) ?? notNeededBlock(rung);
}

function renderHead(ctx: RowCtx): HTMLElement {
  const th = (cls: string, children: Array<Node | string>, attrs: Record<string, string> = {}): HTMLElement =>
    el('th', { class: `kth-table__head ${cls}`, attrs: { scope: 'col', ...attrs } }, children);
  const cells: HTMLElement[] = [
    th('sm-verses-col-star', [el('span', { class: 'sm-sr-only', text: tr('memory.ui.verses.colStar', 'Starred') })]),
    th('sm-verses-col-ref', [tr('memory.ui.verses.colReference', 'Reference')]),
  ];
  if (ctx.showList) cells.push(th('sm-verses-col-list', [tr('memory.ui.verses.colList', 'List')]));
  for (const rung of ctx.derived.columns) {
    const name = RUNG_LABEL[rung];
    cells.push(
      th('sm-verses-col-block', [el('span', { class: 'sm-col-short', text: blockTag(rung), attrs: { 'aria-hidden': 'true' } }), el('span', { class: 'sm-col-long', text: blockWord(rung), attrs: { 'aria-hidden': 'true' } }), el('span', { class: 'sm-sr-only', text: name })], {
        title: name,
        'data-rung': rung,
      }),
    );
  }
  cells.push(th('sm-verses-col-next', [tr('memory.ui.verses.colNext', 'Next review')]));
  cells.push(th('sm-verses-col-acts', [el('span', { class: 'sm-sr-only', text: tr('memory.ui.verses.colActions', 'Actions') })]));
  return el('thead', {}, [el('tr', { attrs: { 'aria-rowindex': '1' } }, cells)]);
}

/** One set of listeners for the whole table body instead of several per row. */
function installRowDelegation(body: HTMLElement, ctx: RowCtx): void {
  body.addEventListener('click', (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    const row = target?.closest('tr.sm-verse-row');
    const pv = row ? ctx.byId.get(Number(row.getAttribute('data-passage-id'))) : undefined;
    if (!target || !pv) return;
    const blockBtn = target.closest('.sm-block-btn');
    if (blockBtn) {
      startBlock(ctx.host, pv, blockOf(ctx, pv, blockBtn.getAttribute('data-rung') as Rung));
      return;
    }
    const star = target.closest<HTMLElement>('.sm-star');
    if (star) {
      toggleStar(ctx.host, pv);
      return;
    }
    if (target.closest('.sm-verse-ref')) {
      ctx.host.go({ type: 'goVerse', passageId: pv.passage.id });
      return;
    }
    const lazy = target.closest('.sm-menu-lazy');
    if (lazy) {
      // Build the real menu on first use, then press its trigger so it opens as usual.
      const real = menu({
        label: tr('memory.ui.verses.rowMenu', 'Actions for {reference}', { reference: pv.passage.reference }),
        items: verseMenuItems(ctx.host, pv, ctx.lists, { practice: true, open: true, onRemoved: () => ctx.host.reload() }),
      });
      lazy.replaceWith(real);
      real.querySelector<HTMLElement>('.sm-menu-btn')?.click();
    }
  });
  body.addEventListener('keydown', blocksKeydown);
  body.addEventListener('focusin', blocksFocusin);
}

/** Builds the first rows now and the rest in later frames; stops if the table is replaced meanwhile. */
function renderRowsChunked(body: HTMLElement, ctx: RowCtx, highlightId: number | undefined): void {
  const all = ctx.derived.sorted;
  const total = all.length;
  const hi = highlightId === undefined ? -1 : all.findIndex((pv) => pv.passage.id === highlightId);
  let next = 0;
  const build = (until: number): void => {
    const frag = document.createDocumentFragment();
    for (; next < Math.min(until, total); next++) {
      const pv = all[next]!;
      ctx.byId.set(pv.passage.id, pv);
      const tr = renderRow(ctx, pv, highlightId === pv.passage.id);
      tr.setAttribute('aria-rowindex', String(next + 2));
      frag.appendChild(tr);
    }
    body.appendChild(frag);
  };
  build(Math.max(FIRST_ROWS, hi + 1));
  if (next >= total || typeof requestAnimationFrame !== 'function') {
    build(total);
    return;
  }
  let wasConnected = false;
  const step = (): void => {
    if (body.isConnected) wasConnected = true;
    else if (wasConnected) return; // the screen was replaced (filter change, tab switch): stop
    build(next + CHUNK_ROWS);
    if (next < total) requestAnimationFrame(step);
  };
  // Skip the frame that is being measured / painted, then fill in.
  requestAnimationFrame(() => {
    wasConnected = body.isConnected;
    requestAnimationFrame(step);
  });
}

/** Stars or unstars a verse: the cache changes at once and is put back if the core refuses. */
export function toggleStar(host: PanelHost, pv: PassageView): void {
  const starred = pv.passage.starredAt == null;
  const before = pv;
  const after: PassageView = { ...pv, passage: { ...pv.passage, starredAt: starred ? host.now() : null } };
  host.data?.patchPassage(after);
  void host.request({ type: 'setPassageStarred', passageId: pv.passage.id, starred }).then((reply) => {
    if (reply.ok) {
      host.data?.applyPlan(reply.data);
      return;
    }
    host.data?.patchPassage(before);
    (host.fail ?? host.announce).call(host, reply.error);
  });
}

function renderRow(ctx: RowCtx, pv: PassageView, highlighted: boolean): HTMLElement {
  const { host, listName, now, showList } = ctx;
  const ref = pv.passage.reference;

  const open = el('button', {
    class: 'sm-verse-ref',
    text: ref,
    type: 'button',
    // The reference may be cut short with an ellipsis to keep the row on one line; the title shows it whole.
    title: ref,
    attrs: { 'aria-label': tr('memory.ui.verses.openRef', 'Open {reference}', { reference: ref }) },
  });

  const starred = pv.passage.starredAt != null;
  const cells: HTMLElement[] = [
    el('td', { class: 'kth-table__cell sm-verses-col-star' }, [
      el('button', {
        class: 'sm-star',
        type: 'button',
        text: starred ? '\u2605' : '\u2606',
        attrs: { 'aria-pressed': String(starred), 'aria-label': tr('memory.ui.verses.starRef', 'Star {reference}', { reference: ref }) },
      }),
    ]),
    el('th', { class: 'kth-table__cell sm-verses-col-ref', attrs: { scope: 'row', 'data-nowrap': '' } }, [
      el('span', { class: 'sm-verse-main' }, [open, translationTag(pv.passage.moduleId)]),
    ]),
  ];
  if (showList) {
    const name = listName.get(pv.passage.collectionId) ?? '';
    cells.push(
      el('td', { class: 'kth-table__cell sm-verses-col-list', attrs: { 'data-muted': '', 'data-nowrap': '' } }, [
        el('span', { class: 'sm-verses-list-name', text: name, title: name }),
      ]),
    );
  }
  let tabStopGiven = false;
  for (const rung of ctx.derived.columns) {
    const block = blockOf(ctx, pv, rung);
    const tabStop = !tabStopGiven && block.startable;
    if (tabStop) tabStopGiven = true;
    cells.push(el('td', { class: 'kth-table__cell sm-verses-col-block', attrs: { 'data-rung': rung } }, [renderBlockSquare(block, { tabStop })]));
  }
  cells.push(
    el('td', {
      class: 'kth-table__cell sm-verses-col-next',
      text: nextReviewText(verseStatus(pv, now), now),
      attrs: { 'data-muted': '', 'data-nowrap': '' },
    }),
  );

  const menuLabel = tr('memory.ui.verses.rowMenu', 'Actions for {reference}', { reference: ref });
  // A stand-in trigger; the real menu (five buttons) is built when it is first pressed.
  const lazyMenu = el('div', { class: 'sm-menu sm-menu-lazy' }, [
    el(
      'button',
      {
        class: 'sm-btn sm-btn-quiet sm-btn-small sm-menu-btn',
        type: 'button',
        title: menuLabel,
        attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': menuLabel },
      },
      [el('span', { class: 'sm-menu-btn-glyph', text: '…', attrs: { 'aria-hidden': 'true' } })],
    ),
  ]);
  cells.push(
    el('td', { class: 'kth-table__cell sm-verses-col-acts', attrs: { 'data-nowrap': '' } }, [
      el('span', { class: 'sm-verse-acts' }, [
        highlighted
          ? button(tr('memory.ui.verses.practiceNow', 'Practice now'), () => practiceVerse(host, pv), {
              class: 'sm-btn sm-btn-primary sm-btn-small sm-verse-practice',
              attrs: { 'aria-label': tr('memory.ui.verses.practiceRefNow', 'Practice {reference} now', { reference: ref }) },
            })
          : null,
        lazyMenu,
      ]),
    ]),
  );

  return el(
    'tr',
    { class: `sm-verse-row sm-blocks${highlighted ? ' sm-verse-row-new' : ''}`, attrs: { 'data-passage-id': String(pv.passage.id) } },
    cells,
  );
}
