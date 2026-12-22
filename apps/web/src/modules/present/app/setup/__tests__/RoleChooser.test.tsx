import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/preact';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string }) => o?.defaultValue ?? key,
  }),
}));

import { RoleChooser } from '../RoleChooser';
import { clearDeviceRole, getDeviceRole } from '../deviceRole';

beforeEach(() => { localStorage.clear(); clearDeviceRole(); });

describe('RoleChooser', () => {
  it('offers the two roles with the spec texts', () => {
    const { container } = render(<RoleChooser />);
    const text = container.textContent ?? '';
    expect(text).toContain('I want to use this device to control the presentation (e.g., my laptop).');
    expect(text).toContain('This is the screen for viewing the content, like a projector or display screen.');
  });

  it('a controller stays on the page and remembers the role', () => {
    const onViewer = vi.fn();
    const { container } = render(<RoleChooser onViewer={onViewer} />);
    fireEvent.click(container.querySelector('[data-role="controller"]')!);
    expect(getDeviceRole()).toBe('controller');
    expect(onViewer).not.toHaveBeenCalled();
  });

  it('a viewer remembers the role and goes to the screen page', () => {
    const onViewer = vi.fn();
    const { container } = render(<RoleChooser onViewer={onViewer} />);
    fireEvent.click(container.querySelector('[data-role="viewer"]')!);
    expect(getDeviceRole()).toBe('viewer');
    expect(onViewer).toHaveBeenCalledTimes(1);
  });
});
