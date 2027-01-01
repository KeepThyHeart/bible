/** Helpers for the step and section tests: the real English catalog as `t`, a controller over the core fixture, and ways to answer a question. */
import { fireEvent, screen, waitFor } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { vi } from 'vitest';
import { Explore } from '@bible/core/browser';
import en from '../../locales/en/explore.json';
import { harness } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';
import type { Harness } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';

import { parseRoute } from './routes';
import type { SectionPageProps } from './SectionPage';
import type { StepPageProps } from './StepPage';

type Dict = { [k: string]: string | Dict };

function lookup(key: string): string | undefined {
  let cur: string | Dict | undefined = en as unknown as Dict;
  for (const p of key.split('.')) { if (cur === undefined || typeof cur === 'string') return undefined; cur = cur[p]; }
  return typeof cur === 'string' ? cur : undefined;
}

/** A small ICU subset: `{name}` and `{n, plural, one {..#..} other {..}}`. */
export function format(msg: string, o: Record<string, unknown> = {}): string {
  let out = msg;
  for (let guard = 0; guard < 8; guard++) {
    const m = /\{(\w+), plural, ((?:\w+ \{[^{}]*\} ?)+)\}/.exec(out);
    if (!m) break;
    const n = Number(o[m[1]!]);
    const forms = Object.fromEntries([...m[2]!.matchAll(/(\w+) \{([^{}]*)\}/g)].map((x) => [x[1]!, x[2]!]));
    const pick = n === 1 ? (forms.one ?? forms.other) : forms.other;
    out = out.replace(m[0], (pick ?? '').replace(/#/g, String(n)));
  }
  return out.replace(/\{(\w+)\}/g, (_, k: string) => (k in o ? String(o[k]) : `{${k}}`));
}

export const realT = (key: string, o?: Record<string, unknown>): string => {
  const v = lookup(key);
  return v === undefined ? key : format(v, o ?? {});
};

export const i18nMock = () => ({
  useTranslation: () => ({ t: realT, i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
});

export const B = 'kth.test';

export function makeNav() {
  return { go: vi.fn(), replace: vi.fn(), back: vi.fn() };
}
export async function fixture(o: Parameters<typeof harness>[0] = {}): Promise<Harness & { runs: Explore.StepRun[] }> {
  const h = await harness(o);
  const runs: Explore.StepRun[] = [];
  const orig = h.ctl.openStep.bind(h.ctl);
  h.ctl.openStep = async (...a: Parameters<typeof orig>) => { const r = await orig(...a); runs.push(r); return r; };
  return Object.assign(h, { runs });
}

/**
 * A step and then the page it leads to, as in the app: `go` and `replace` of the nav put the route on screen (only within the section).
 * `SectionPage` and `StepPage` are passed in so the specs keep their own module mocks.
 */
export function Flow({ ctl, nav, first, StepPage, SectionPage }: {
  ctl: Explore.ExploreController; nav: ReturnType<typeof makeNav>; first: string;
  StepPage: (p: StepPageProps) => preact.JSX.Element; SectionPage: (p: SectionPageProps) => preact.JSX.Element;
}) {
  const [route, setRoute] = useState(first);
  useState(() => { nav.go.mockImplementation(setRoute); nav.replace.mockImplementation(setRoute); });
  const r = parseRoute(route);
  if (r.page === 'step') return <StepPage ctl={ctl} nav={nav} badgeKey={r.badge} sectionKey={r.section} stepKey={r.step} mode={r.mode} />;
  if (r.page === 'section') return <SectionPage ctl={ctl} nav={nav} badgeKey={r.badge} sectionKey={r.section} />;
  return <p>{`page ${route}`}</p>;
}

/** Press Start on the opening card as soon as it shows, as a person does before the first question. */
export function autoStart(): void {
  void waitFor(() => screen.getByRole('button', { name: 'Start' }), { timeout: 1500 }).then((b) => { fireEvent.click(b); }, () => undefined);
}

const keyTarget = (): Element => {
  const q = document.querySelector('.kth-explore-q');
  const a = document.activeElement;
  return a && q?.contains(a) ? a : (q?.querySelector('button') ?? document.body);
};

const click = (el: HTMLElement) => { el.focus(); fireEvent.click(el); };

/** Answer the question on screen. choice and statement by their keys; the rest by activating their controls. `wrong`: pick wrongly. */
export async function answerCurrent(q: Explore.PlayQuestion, wrong = false): Promise<void> {
  switch (q.form) {
    case 'choice': {
      if (q.mode === 'typed') {
        const input = screen.getByLabelText('Your answer') as HTMLInputElement;
        fireEvent.input(input, { target: { value: wrong ? 'zzz' : q.typed![0] } });
        click(screen.getByRole('button', { name: 'Check' }));
        return;
      }
      const idx = wrong ? (q.correct + 1) % q.choices.length : q.correct;
      fireEvent.keyDown(keyTarget(), { key: String(idx + 1) });
      return;
    }
    case 'statement': {
      const yes = wrong ? !q.answer : q.answer;
      fireEvent.keyDown(keyTarget(), { key: yes ? 'T' : 'F' });
      return;
    }
    case 'sequence': {
      if (!wrong) {
        const names = () => screen.getAllByRole('button', { name: /^Move up: / }).map((b) => b.getAttribute('aria-label')!.replace('Move up: ', ''));
        for (let guard = 0; guard < 20; guard++) {
          const cur = names();
          const k = cur.findIndex((x, i) => i > 0 && q.items.indexOf(x) < q.items.indexOf(cur[i - 1]!));
          if (k < 0) break;
          click(screen.getByRole('button', { name: `Move up: ${cur[k]}` }));
        }
      }
      click(screen.getByRole('button', { name: 'Check' }));
      return;
    }
    case 'sort': {
      for (let i = 0; i < q.items.length; i++) {
        const to = wrong ? (q.of[i]! + 1) % q.bins.length : q.of[i]!;
        click(document.querySelector<HTMLElement>(`[data-bin="${to}"]`)!);
      }
      click(screen.getByRole('button', { name: 'Check' }));
      return;
    }
    case 'match': {
      const rights = q.pairs.map((p) => p[1]);
      const order = wrong ? [...rights].reverse() : rights;
      for (const r of order) click(screen.getByRole('button', { name: `Use: ${r}` }));
      click(screen.getByRole('button', { name: 'Check' }));
      return;
    }
    case 'slips': {
      // Slips of equal text are interchangeable; wrong: the last slip first.
      const order = wrong ? [...q.slips].reverse() : q.slips;
      for (const text of order) click(screen.getAllByRole('button', { name: `Place: ${text}` })[0]!);
      const check = screen.queryByRole('button', { name: 'Check' });
      if (check) click(check);
      return;
    }
    case 'blanks': {
      if (q.help === 'tap' || q.help === 'more') {
        // One button per distinct first letter; wrong: a letter that is none of the gap words' first letters (an extra one), else the wrong order.
        const first = (w: string) => w.charAt(0).toLowerCase();
        const gaps = new Set(q.blanks.map(first));
        const extra = (q.letters ?? []).find((l) => !gaps.has(l.toLowerCase()));
        if (wrong && extra) { click(screen.getByRole('button', { name: `Letter ${extra}` })); }
        for (const w of q.blanks) {
          const l = (q.letters ?? []).find((x) => x.toLowerCase() === first(w)) ?? first(w);
          click(screen.getByRole('button', { name: `Letter ${l}` }));
        }
        return;
      }
      if (q.help === 'bank') {
        const words = wrong ? [...q.blanks].reverse() : q.blanks;
        for (const w of words) click(screen.getAllByRole('button', { name: `Use: ${w}` })[0]!);
        click(screen.getByRole('button', { name: 'Check' }));
        return;
      }
      for (let i = 0; i < q.blanks.length; i++) {
        // Inputs are labelled "Word n of m" or, inside the verse, "Blank": take them in order.
        const input = (document.querySelectorAll('.kth-explore-q input')[i] ?? screen.getByLabelText(`Word ${i + 1} of ${q.blanks.length}`)) as HTMLInputElement;
        fireEvent.input(input, { target: { value: wrong ? 'zzzz' : q.blanks[i] } });
        fireEvent.submit(input.closest('form') ?? input);
      }
      return;
    }
    case 'odd': {
      const idx = wrong ? (q.correct + 1) % q.options.length : q.correct;
      fireEvent.keyDown(keyTarget(), { key: String(idx + 1) });
    }
  }
}
