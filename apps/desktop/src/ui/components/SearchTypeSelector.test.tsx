import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SearchTypeSelector from './SearchTypeSelector';
import { ContextProvider, type AppServices } from '../contexts/ContextProvider';
import { useSearchStore } from '../stores/useSearchStore';
import { useNetworkStore } from '../stores/useNetworkStore';
import { enT } from '../testing/enCatalog';

const services = {
  registry: {} as AppServices['registry'],
  whenContext: {} as AppServices['whenContext'],
  keybindings: {} as AppServices['keybindings'],
  i18n: {
    t: (key: string) => enT(key),
    currentLocale: 'en',
    onDidChangeLocale: () => ({ dispose: () => {} }),
    resolve: (v: unknown) => String(v),
    loadCatalog: () => {},
    setLocale: () => {},
  } as unknown as AppServices['i18n'],
};

const renderSelector = () => render(<ContextProvider services={services}><SearchTypeSelector /></ContextProvider>);

describe('SearchTypeSelector', () => {
  beforeEach(() => {
    useSearchStore.setState({ semanticAvailable: true, isSemanticMode: false, remoteSemanticStatus: null, resultsForQuery: '' });
  });

  it('is a plain magnifier (no control) when Ideas search is unavailable', () => {
    useSearchStore.setState({ semanticAvailable: false });
    renderSelector();
    expect(screen.queryByTestId('search-type-button')).toBeNull();
  });

  it('keeps Ideas selectable after a persisted decline with no local pack', async () => {
    useSearchStore.setState({
      semanticAvailable: false,
      remoteSemanticStatus: { configured: true, consent: 'declined', noticeVersion: 1, source: 'offline' },
    });
    const user = userEvent.setup();
    renderSelector();
    await user.click(screen.getByTestId('search-type-button'));
    expect(screen.getByTestId('search-type-ideas')).toBeInTheDocument();
  });

  it('is a menu button with a chevron and the right aria', async () => {
    const user = userEvent.setup();
    renderSelector();
    const button = screen.getByTestId('search-type-button');
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    // current type's icon + chevron
    expect(button.querySelectorAll('svg')).toHaveLength(2);
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('search-type-menu')).toHaveAttribute('role', 'menu');
  });

  it('is keyboard accessible: ArrowDown opens on the checked item, arrows move, Enter picks', async () => {
    const user = userEvent.setup();
    renderSelector();
    screen.getByTestId('search-type-button').focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('search-type-keyword')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('search-type-ideas')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('search-type-keyword')).toHaveFocus();
    await user.keyboard('{ArrowUp}{Enter}');
    expect(useSearchStore.getState().isSemanticMode).toBe(true);
    expect(screen.queryByTestId('search-type-menu')).toBeNull();
  });

  it('renders the open menu in a portal on <body>, not inside the search bar', async () => {
    const user = userEvent.setup();
    const { container } = renderSelector();
    await user.click(screen.getByTestId('search-type-button'));
    const menu = screen.getByTestId('search-type-menu');
    expect(container.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
  });

  it('reports open/closed so the bar can hide its popups', async () => {
    const seen: boolean[] = [];
    const user = userEvent.setup();
    render(<ContextProvider services={services}><SearchTypeSelector onOpenChange={(o) => seen.push(o)} /></ContextProvider>);
    await user.click(screen.getByTestId('search-type-button'));
    await user.keyboard('{Escape}');
    expect(seen).toEqual([true, false]);
    expect(screen.getByTestId('search-type-button')).toHaveFocus();
  });

  it('the icon reflects the mode and the menu offers both options with explanations', async () => {
    const user = userEvent.setup();
    renderSelector();
    expect(screen.getByTestId('search-type-button')).toHaveAttribute('data-search-type', 'keyword');

    await user.click(screen.getByTestId('search-type-button'));
    expect(screen.getByTestId('search-type-keyword')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('search-type-ideas')).toHaveTextContent(/meaning/i);

    await user.click(screen.getByTestId('search-type-ideas'));
    expect(useSearchStore.getState().isSemanticMode).toBe(true);
    expect(screen.queryByTestId('search-type-menu')).toBeNull();
    expect(screen.getByTestId('search-type-button')).toHaveAttribute('data-search-type', 'ideas');
  });

  it('shows a down chevron so the control reads as switchable', () => {
    renderSelector();
    expect(screen.getByTestId('search-type-button')).toContainElement(screen.getByTestId('search-type-chevron'));
  });

  it('opens the menu in a body-level portal above everything else', async () => {
    const user = userEvent.setup();
    renderSelector();
    await user.click(screen.getByTestId('search-type-button'));
    const menu = screen.getByTestId('search-type-menu');
    expect(menu.parentElement).toBe(document.body);
    expect(menu.style.position).toBe('fixed');
    expect(Number(menu.style.zIndex)).toBeGreaterThanOrEqual(10000);
  });

  it('follows a mode change made elsewhere (the results-pane link)', () => {
    renderSelector();
    act(() => useSearchStore.setState({ isSemanticMode: true }));
    expect(screen.getByTestId('search-type-button')).toHaveAttribute('data-search-type', 'ideas');
  });

  it('Escape closes the menu', async () => {
    const user = userEvent.setup();
    renderSelector();
    await user.click(screen.getByTestId('search-type-button'));
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('search-type-menu')).toBeNull();
  });

  it('opening focuses the checked option; arrows move between options', async () => {
    const user = userEvent.setup();
    useSearchStore.setState({ isSemanticMode: true });
    renderSelector();
    await user.click(screen.getByTestId('search-type-button'));
    expect(screen.getByTestId('search-type-ideas')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByTestId('search-type-keyword')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('search-type-ideas')).toHaveFocus();
  });

  it('Escape returns focus to the button', async () => {
    const user = userEvent.setup();
    renderSelector();
    await user.click(screen.getByTestId('search-type-button'));
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('search-type-button')).toHaveFocus();
  });

  it('Tab closes the menu instead of leaving focus inside it', async () => {
    const user = userEvent.setup();
    renderSelector();
    await user.click(screen.getByTestId('search-type-button'));
    expect(screen.getByTestId('search-type-menu')).toBeInTheDocument();
    await user.tab();
    expect(screen.queryByTestId('search-type-menu')).not.toBeInTheDocument();
  });

  describe('with web requests off and no local pack', () => {
    const online = { configured: true, consent: 'granted' as const, noticeVersion: 1, source: 'online' as const };
    afterEach(() => useNetworkStore.setState({ allowWebRequests: false, loaded: false }));

    it('keeps Ideas visible with a hint and asks before switching; declining stays on keyword', async () => {
      const requestAllow = vi.fn().mockResolvedValue(false);
      useNetworkStore.setState({ allowWebRequests: false, loaded: true, requestAllow, load: vi.fn().mockResolvedValue(undefined) });
      useSearchStore.setState({ semanticAvailable: false, remoteSemanticStatus: online });
      const user = userEvent.setup();
      renderSelector();
      await user.click(screen.getByTestId('search-type-button'));
      expect(screen.getByTestId('search-type-ideas')).toHaveTextContent('Needs web requests (currently off)');
      await user.click(screen.getByTestId('search-type-ideas'));
      expect(requestAllow).toHaveBeenCalledWith(true, 'ideas');
      expect(useSearchStore.getState().isSemanticMode).toBe(false);
    });

    it('shows no hint when the local pack is installed', async () => {
      useNetworkStore.setState({ allowWebRequests: false, loaded: true });
      useSearchStore.setState({ semanticAvailable: true, remoteSemanticStatus: online });
      const user = userEvent.setup();
      renderSelector();
      await user.click(screen.getByTestId('search-type-button'));
      expect(screen.getByTestId('search-type-ideas')).not.toHaveTextContent('web requests');
    });
  });
});
