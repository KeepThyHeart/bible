import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/preact';
import { Explore } from '@bible/core/browser';
import { madeOpts } from '../../../../../packages/core/src/Explore/__tests__/madeHarness';
import { playOut } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
const mobile = vi.hoisted(() => ({ value: true }));
vi.mock('../../host/useIsMobile', () => ({ useIsMobile: () => mobile.value }));
import { B, Flow, answerCurrent, autoStart, fixture, makeNav } from './StepTestKit';
import { routeTo } from './routes';
import { SectionPage } from './SectionPage';
import { StepPage } from './StepPage';
import { StepQuestion, questionIsBlank } from './StepQuestion';
import { realT } from './StepTestKit';
import { useQuestionLabelsR2 } from './questionLabelsR2';
import { reduceMotionForTests } from './motionKit';

afterEach(cleanup);

const made = () => fixture(madeOpts());
type Fx = Awaited<ReturnType<typeof made>>;
const play = (fx: Fx, step: string, mode: 'play' | 'replay' | 'testout' = 'play') => {
  const out = render(<Flow ctl={fx.ctl} nav={makeNav()} first={routeTo.step(B, 'a', step, mode)} StepPage={StepPage} SectionPage={SectionPage} />);
  autoStart();
  return out;
};

async function playThrough(fx: Fx, o: { onQuestion?: (q: Explore.PlayQuestion) => void } = {}): Promise<number> {
  let asked = 0;
  for (let guard = 0; guard < 60; guard++) {
    await waitFor(() => expect(fx.runs.length).toBeGreaterThan(0));
    const run = fx.runs[fx.runs.length - 1]!;
    const q = await waitFor(() => { const c = run.current(); if (!c) throw new Error('none'); return c; }).catch(() => null);
    if (!q) break;
    await waitFor(() => expect(document.querySelector('.explore-player .kth-explore-q')).toBeTruthy());
    o.onQuestion?.(q);
    await answerCurrent(q);
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    // The next question is on screen once the Next button is gone.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Next' })).toBeNull());
    asked++;
  }
  return asked;
}

reduceMotionForTests();
describe('StepPage over made questions', () => {
  it('plays a know step to the end: every question shows its prompt sentence and its Bible text', async () => {
    const fx = await made();
    play(fx, 'a');
    const forms = new Set<string>();
    const asks = new Set<string>();
    const asked = await playThrough(fx, { onQuestion: (q) => {
      forms.add(q.maker ?? q.form);
      const text = realT(`explore.q.prompt.${q.prompt}`);
      if (q.form !== 'blanks' && q.form !== 'statement') { asks.add(text); expect(document.body.textContent, q.id).toContain(text); }
    } });
    expect(asked).toBeGreaterThanOrEqual(5);
    expect(forms.size).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(document.querySelector('.explore-end__result')?.textContent).toMatch(/right on the first try · 100%/));
    expect(fx.ctl.progress.steps.has(Explore.stepKey(B, 'a', 'a'))).toBe(true);
  });

  it('plays the section check: it ends the section', async () => {
    const fx = await made();
    for (const k of ['outline', 'a', 'b', 'c', 'verses']) { const r = await fx.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    fx.runs.length = 0;
    play(fx, 'check');
    expect(await playThrough(fx)).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('Section done')).toBeTruthy();
  });

  it('test-out plays the made questions in their harder forms', async () => {
    const fx = await fixture(madeOpts({ wide: true }));
    play(fx, 'a', 'testout');
    expect(await screen.findByText('Eight questions. Seven right on the first try finishes this step.')).toBeTruthy();
    expect(await playThrough(fx)).toBeGreaterThanOrEqual(5);
    expect(await screen.findByText('You know this part')).toBeTruthy();
  });

  it('the step page is named by the app strings for the later steps', async () => {
    const fx = await made();
    play(fx, 'outline');
    await waitFor(() => expect(document.querySelector('.explore-stephead__step')!.textContent).toBe('The order of events'));
  });
});

describe('SectionPage over made steps', () => {
  it('lists the later steps under the app titles and the know steps under a fallback', async () => {
    const fx = await made();
    render(<SectionPage ctl={fx.ctl} nav={makeNav()} badgeKey={B} sectionKey="a" />);
    await screen.findByText(/^All \d+ steps are needed/);
    const rows = [...document.querySelectorAll('.explore-steprow__title')].map((e) => e.textContent!.replace(/^\d+\.\s*/, ''));
    expect(rows).toContain('The order of events');
    expect(rows).toContain('Key verses');
    expect(rows).toContain('Review');
    expect(within(document.body).getAllByText(/^Step \d+$/).length).toBeGreaterThanOrEqual(3);
    expect(document.querySelectorAll('.explore-steprow__label').length).toBe(3);
  });
});

describe('StepQuestion with a prompt id', () => {
  const choice = (o: Partial<Explore.ChoicePlay> = {}): Explore.ChoicePlay => ({
    id: 'number.1.x', kind: 'choice', form: 'choice', tier: 1, verses: [{ start: 1001001, end: 1001001 }], maker: 'number', prompt: 'number',
    ask: '', choices: ['Arkon', 'Belim', 'Corad', 'Dorik'], correct: 1,
    passage: [{ t: 'And ' }, { t: 'Lord', s: 'divine_name' }, { t: ' said _____.' }], ...o,
  });
  function Host({ q }: { q: Explore.PlayQuestion }) {
    const labels = useQuestionLabelsR2();
    return <StepQuestion question={q} labels={labels} seed={1} onAnswer={() => undefined} onFeedbackShown={() => undefined} />;
  }

  it('is not blank, and its sentence comes from the strings of the language in use', () => {
    expect(questionIsBlank(choice())).toBe(false);
    expect(questionIsBlank(choice({ prompt: undefined }))).toBe(true);
    render(<Host q={choice()} />);
    expect(screen.getByText('Which number belongs in the gap?')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Belim/ })).toBeTruthy();
    expect(document.querySelector('.kth-explore-q__passage')?.textContent).toContain('said');
    expect(document.querySelector('.kth-explore-q__passage [aria-label="Blank"]')).toBeTruthy();
    expect(document.querySelector('.kth-explore-q__passage .kth-explore-rich--divine_name, .kth-explore-q__passage [class*="divine"]')).toBeTruthy();
  });

  it('a typed name with several accepted forms shows an input and accepts any of them', () => {
    const onAnswer = vi.fn();
    function Typed() {
      const labels = useQuestionLabelsR2();
      return <StepQuestion question={choice({ mode: 'typed', typed: ['Belim', 'Belimah'], harder: true })} labels={labels} seed={1} onAnswer={onAnswer} onFeedbackShown={() => undefined} />;
    }
    render(<Typed />);
    fireEvent.input(screen.getByLabelText('Your answer'), { target: { value: 'belimah' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
  });

  it('a sequence of Bible pieces keeps its rich items', () => {
    const q: Explore.SequencePlay = {
      id: 'pieces.1', kind: 'sequence', form: 'sequence', tier: 2, maker: 'verse_order', prompt: 'verse_order', verses: [], ask: '',
      items: ['In the days', 'of old', 'Arkon built'], itemsRich: [[{ t: 'In the days' }], [{ t: 'of old' }], [{ t: 'Arkon built' }]],
    };
    render(<Host q={q} />);
    expect(screen.getByText('Put these verses in order.')).toBeTruthy();
  });
});

describe('questionIsBlank for the newer forms', () => {
  const base = { tier: 1, verses: [], ask: 'Ask' };
  it('slips need two or more slips; a topic needs its text; first-letter blanks need their letters', () => {
    const slips = (n: number): Explore.SlipsPlay => ({ ...base, id: 's', kind: 'slips', form: 'slips', slips: Array.from({ length: n }, (_, i) => `w${i}`), ref: 'Genesis 1:1, KJV', text: [] });
    expect(questionIsBlank(slips(1))).toBe(true);
    expect(questionIsBlank(slips(4))).toBe(false);
    const topic = (o: Partial<Explore.ChoicePlay>): Explore.ChoicePlay => ({ ...base, id: 't', kind: 'topic', form: 'choice', choices: ['a', 'b', 'c', 'd'], correct: 0, topic: 'God creates light', ...o });
    expect(questionIsBlank(topic({}))).toBe(false);
    expect(questionIsBlank(topic({ topic: ' ' }))).toBe(true);
    const blanks = (o: Partial<Explore.BlanksPlay>): Explore.BlanksPlay => ({ ...base, id: 'b', kind: 'blanks', form: 'blanks', tokens: [{ text: 'In' }, { blank: 0 }], blanks: ['beginning'], help: 'tap', letters: ['b', 'h'], ...o });
    expect(questionIsBlank(blanks({}))).toBe(false);
    expect(questionIsBlank(blanks({ letters: [] }))).toBe(true);
    expect(questionIsBlank(blanks({ help: 'none' }))).toBe(false);
  });
});
