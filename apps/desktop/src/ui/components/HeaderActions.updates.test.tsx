import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import HeaderActions from './HeaderActions';
import { useUpdatesStore, type ModuleUpdateItem } from '../stores/useUpdatesStore';

vi.mock('../contexts/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${p.count}` : k) }),
}));
vi.mock('./HelpPanel', () => ({ default: () => null }));

const moduleItem = (n: number): ModuleUpdateItem => ({
  kind: 'module', key: `m${n}`, installedModuleId: n, name: `M${n}`, abbreviation: `M${n}`, moduleType: 'bible',
  fromVersion: '1', toVersion: '2', sizeBytes: 1, selected: true, status: 'available',
});

describe('HeaderActions Updates button', () => {
  beforeEach(() => useUpdatesStore.setState({ app: null, modules: [] }));

  it('is hidden when nothing is pending', () => {
    render(<HeaderActions />);
    expect(screen.queryByTestId('header-updates')).toBeNull();
  });

  it('shows the pending count and opens Updates on click', () => {
    useUpdatesStore.setState({ modules: [moduleItem(1), moduleItem(2)] });
    render(<HeaderActions />);
    expect(screen.getByTestId('header-updates-count').textContent).toBe('2');
    expect(screen.getByTestId('header-updates').getAttribute('aria-label')).toBe('updates.badgeLabel:2');
    const opened = vi.fn();
    window.addEventListener('command:app:checkForUpdates', opened);
    fireEvent.click(screen.getByTestId('header-updates'));
    expect(opened).toHaveBeenCalledTimes(1);
    window.removeEventListener('command:app:checkForUpdates', opened);
  });
});
