import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../contexts/useI18n', () => ({
  useI18n: () => ({ t: (key: string) => `[${key}]` }),
}));
vi.mock('../utils/openModuleManager', () => ({ openModuleManager: vi.fn() }));
vi.mock('./HelpPanel', () => ({ default: () => null }));

import HeaderActions from './HeaderActions';

describe('HeaderActions', () => {
  it('shows a word beside each icon', () => {
    render(<HeaderActions />);
    expect(screen.getByTestId('header-module-manager')).toHaveTextContent('[header.label.library]');
    expect(screen.getByTestId('header-preferences')).toHaveTextContent('[header.label.settings]');
    expect(screen.getByTestId('header-help')).toHaveTextContent('[header.label.help]');
  });
});
