import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/preact';

const flag = { on: false };
vi.mock('../../utils/featureFlags', () => ({ isEnabled: (n: string) => (n === 'quizPractice' ? flag.on : false) }));
vi.mock('@bible/ui', () => ({
  QuizPanel: () => <div data-testid="panel" />,
  QuizModeTabs: (p: { labels: { quiz: string } }) => <div data-testid="tabs">{p.labels.quiz}</div>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));
vi.mock('./PracticeTab', () => ({ PracticeTab: () => <div data-testid="practice" /> }));
import { QuizPane } from './QuizPane';

const catalog = { modules: [], coverage: [] };
const provider = { getCatalog: () => Promise.resolve(catalog), getQuestions: async () => [] };

describe('QuizPane mode tabs', () => {
  beforeEach(() => { sessionStorage.clear(); });
  it('hides the tabs with the flag off', async () => {
    flag.on = false;
    render(<QuizPane provider={provider} engine={{} as never} />);
    await screen.findByTestId('panel');
    expect(screen.queryByTestId('tabs')).toBeNull();
  });
  it('shows the tabs and the quiz with the flag on', async () => {
    flag.on = true;
    render(<QuizPane provider={provider} engine={{} as never} />);
    expect(screen.getByTestId('tabs').textContent).toBe('quiz.practice.tabQuiz');
    await screen.findByTestId('panel');
  });
  it('restores practice mode from sessionStorage', async () => {
    flag.on = true;
    sessionStorage.setItem('kth.quiz.mode', 'practice');
    render(<QuizPane provider={provider} engine={{} as never} />);
    expect(await screen.findByTestId('practice')).toBeTruthy();
  });
});
