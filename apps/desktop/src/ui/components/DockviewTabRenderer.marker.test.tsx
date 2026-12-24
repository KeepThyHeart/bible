/** The tab's tooltip (its Alt+number shortcut) and the icon a module can put after the title. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../contexts/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }));

import DockviewTabRenderer from './DockviewTabRenderer';

const sub = () => vi.fn().mockReturnValue({ dispose: vi.fn() });
function props(id: string, contentType: string) {
  const group = { panels: [{ id: 'b1' }, { id: 'plan' }] };
  const panels = [{ id: 'b1', group, params: { contentType: 'bible' } }, { id: 'plan', group, params: { contentType: 'bible' } }];
  return {
    api: { id, title: 'Genesis 4-6', group, onDidTitleChange: sub(), onDidGroupChange: sub(), close: vi.fn() },
    containerApi: { panels, getPanel: (p: string) => panels.find((x) => x.id === p), onDidLayoutChange: sub() },
    params: { contentType },
  } as any;
}
const content = (c: HTMLElement) => c.querySelector('.dockview-tab-content') as HTMLElement;

describe('tab tooltip and marker', () => {
  beforeEach(() => useLayoutStore.setState({ tabMarkers: new Map(), lastActiveBiblePanelId: null }));

  it('shows the shortcut on a Bible tab', () => {
    const { container } = render(<DockviewTabRenderer {...props('b1', 'bible')} />);
    expect(content(container).title).toMatch(/^Genesis 4-6 \((Alt|Cmd)\+1\)$/);
    expect(screen.queryByTestId('tab-marker')).toBeNull();
  });

  it('shows a marker after the title and names it in the tooltip', () => {
    useLayoutStore.getState().setTabMarker('plan', { icon: 'calendar-check', label: 'Reading plan' });
    const { container } = render(<DockviewTabRenderer {...props('plan', 'bible')} />);
    expect(screen.getByTestId('tab-marker').querySelector('[data-icon="calendar-check"]')).not.toBeNull();
    expect(content(container).title).toMatch(/^Genesis 4-6 · Reading plan \((Alt|Cmd)\+2\)$/);
  });

  it('has no tooltip on a tab outside the Bible group', () => {
    const { container } = render(<DockviewTabRenderer {...props('s1', 'study')} />);
    expect(content(container).hasAttribute('title')).toBe(false);
  });
});
