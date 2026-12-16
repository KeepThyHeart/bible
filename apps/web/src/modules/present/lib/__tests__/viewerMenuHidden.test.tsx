import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { readMenuHidden, useHoverMenu, writeMenuHidden } from '../viewerChrome';
import { ScreenMenu } from '../ScreenMenu';
import type { PresentTheme } from '../protocol';

function Harness(): preact.JSX.Element {
  const mode = useHoverMenu(false);
  return (
    <ScreenMenu
      mode={mode} theme={'light' as PresentTheme} fontStep={5} hasOverride={false}
      onSetTheme={() => {}} onSetFontStep={() => {}} onClearOverride={() => {}}
      overscan={0} onAdjustOverscan={() => {}} isFullscreen={false} onToggleFullscreen={() => {}}
    />
  );
}

const move = () => act(() => { fireEvent.mouseMove(window); });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('hiding the viewer settings (bug 3)', () => {
  it('stores the choice', () => {
    expect(readMenuHidden()).toBe(false);
    writeMenuHidden(true);
    expect(localStorage.getItem('present-viewer-menu-hidden')).toBe('1');
    expect(readMenuHidden()).toBe(true);
    writeMenuHidden(false);
    expect(readMenuHidden()).toBe(false);
  });

  it('Hide settings is remembered; later movement shows only the peek button', () => {
    const { container, getByText } = render(<Harness />);
    move();
    expect(container.querySelector('.pv-menu')).not.toBeNull();
    act(() => { fireEvent.click(getByText('Hide settings')); });
    expect(container.querySelector('.pv-menu')).toBeNull();
    expect(readMenuHidden()).toBe(true);

    cleanup();
    const again = render(<Harness />);
    move();
    expect(again.container.querySelector('.pv-menu')).toBeNull();
    expect(again.container.querySelector('.pv-peek')).not.toBeNull();
  });

  it('clicking the peek button shows the menu and clears the flag', () => {
    writeMenuHidden(true);
    const { container } = render(<Harness />);
    move();
    act(() => { fireEvent.click(container.querySelector('.pv-peek')!); });
    expect(readMenuHidden()).toBe(false);
    expect(container.querySelector('.pv-menu')).not.toBeNull();
  });

  it('key S toggles it, so the keyboard can always bring it back', () => {
    writeMenuHidden(true);
    const { container } = render(<Harness />);
    act(() => { fireEvent.keyDown(window, { key: 's' }); });
    expect(readMenuHidden()).toBe(false);
    expect(container.querySelector('.pv-menu')).not.toBeNull();
    act(() => { fireEvent.keyDown(window, { key: 'S' }); });
    expect(readMenuHidden()).toBe(true);
    expect(container.querySelector('.pv-menu')).toBeNull();
  });
});
