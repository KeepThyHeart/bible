import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';

vi.mock('react-i18next', async () => {
  const { englishT } = await import('./HomeTestT');
  const t = await englishT();
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }), initReactI18next: { type: '3rdParty', init: vi.fn() } };
});
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));

import { harness, playSection } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';
import { SectionReviewPage } from './SectionReviewPage';
import { reduceMotionForTests } from './motionKit';

beforeAll(() => { process.env.TZ = 'UTC'; });
afterEach(() => cleanup());

reduceMotionForTests();
describe('a review with the real question components', () => {
  it('a question is answered with a number key and then Next appears', async () => {
    const h = await harness();
    await playSection(h.ctl, 'kth.test', 'a');
    h.clock.plusDays(1);
    render(<SectionReviewPage ctl={h.ctl} nav={{ go: vi.fn(), replace: vi.fn(), back: vi.fn() }} badgeKey="kth.test" sectionKey="a" />);
    const group = await waitFor(() => document.querySelector('.kth-explore-q') as HTMLElement | null ?? (() => { throw new Error('no question'); })());
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    // The seeded fixture asks a true/false question first; the number keys answer it (1 = True).
    expect(group.querySelectorAll('.kth-explore-q__option').length).toBeGreaterThan(1);
    fireEvent.keyDown(group, { key: '1' });
    expect(await screen.findByRole('button', { name: 'Next' })).toBeTruthy();
    // A right answer shows the sticky check banner; which key is right depends on the seeded question.
    fireEvent.keyDown(group, { key: '2' });
    expect(document.querySelector('.kth-explore-q__right') !== null || document.querySelector('.kth-explore-q__feedback, [role="status"]') !== null).toBe(true);
  });
});
