import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FindBar from './FindBar';
import { useFindStore } from '../stores/useFindStore';
import { ContextProvider, type AppServices } from '../contexts/ContextProvider';

// Minimal mock services for components that use useI18n
function createMockServices(): AppServices {
  const mockI18n = {
    t: (key: string) => key, // Return key as-is for predictable assertions
    currentLocale: 'en' as const,
    onDidChangeLocale: () => ({ dispose: vi.fn() }),
    resolve: (v: unknown) => String(v),
    loadCatalog: vi.fn(),
    setLocale: vi.fn(),
  };

  return {
    registry: {} as AppServices['registry'],
    whenContext: {} as AppServices['whenContext'],
    keybindings: {} as AppServices['keybindings'],
    i18n: mockI18n as unknown as AppServices['i18n'],
  };
}

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <ContextProvider services={createMockServices()}>
      {ui}
    </ContextProvider>,
  );
}

/** Three "love"s on screen for the bar to find. */
function showPane(text = 'love love love') {
  const pane = document.createElement('div');
  pane.className = 'pane-content-bible';
  pane.textContent = text;
  document.body.appendChild(pane);
  return pane;
}

describe('FindBar', () => {
  const onClose = vi.fn();

  afterEach(() => {
    document.querySelectorAll('.pane-content-bible').forEach((el) => el.remove());
  });

  beforeEach(() => {
    onClose.mockClear();
    useFindStore.setState({
      query: '',
      matchCount: 0,
      currentMatchIndex: 0,
      isCaseSensitive: false,
      stepSeq: 0,
    });
  });

  it('renders the search input', () => {
    renderWithProviders(<FindBar onClose={onClose} />);
    // The placeholder uses the i18n key directly
    expect(screen.getByPlaceholderText('ui.findBar.placeholder')).toBeInTheDocument();
  });

  it('focuses the input on mount', () => {
    renderWithProviders(<FindBar onClose={onClose} />);
    const input = screen.getByPlaceholderText('ui.findBar.placeholder');
    expect(input).toHaveFocus();
  });

  it('updates the store query on typing', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FindBar onClose={onClose} />);

    const input = screen.getByPlaceholderText('ui.findBar.placeholder');
    await user.type(input, 'grace');

    expect(useFindStore.getState().query).toBe('grace');
  });

  it('shows the position and count of the matches on screen', async () => {
    const user = userEvent.setup();
    showPane();
    useFindStore.setState({ query: 'love' });

    renderWithProviders(<FindBar onClose={onClose} />);
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  it('recounts when the pane shows something else, and drops to zero when the query is cleared', async () => {
    const user = userEvent.setup();
    const pane = showPane();
    useFindStore.setState({ query: 'love' });
    renderWithProviders(<FindBar onClose={onClose} />);

    pane.textContent = 'one love';
    await waitFor(() => expect(screen.getByText('1 / 1')).toBeInTheDocument());

    await user.clear(screen.getByPlaceholderText('ui.findBar.placeholder'));
    expect(useFindStore.getState().matchCount).toBe(0);
  });

  it('takes focus back when opened again while already open', () => {
    renderWithProviders(<FindBar onClose={onClose} />);
    const input = screen.getByPlaceholderText('ui.findBar.placeholder');
    input.blur();
    act(() => useFindStore.getState().setVisible(true));
    expect(input).toHaveFocus();
  });

  it('shows empty string when there is no query', () => {
    useFindStore.setState({ query: '' });
    renderWithProviders(<FindBar onClose={onClose} />);
    // The match count span should be empty
    const matchSpan = screen.getByText('', { selector: 'span.text-sm' });
    expect(matchSpan).toBeInTheDocument();
  });

  it('calls onClose when Escape is pressed', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FindBar onClose={onClose} />);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('calls nextMatch on Enter', async () => {
    const user = userEvent.setup();
    showPane();
    useFindStore.setState({ query: 'love' });

    renderWithProviders(<FindBar onClose={onClose} />);
    await user.keyboard('{Enter}');

    expect(useFindStore.getState().currentMatchIndex).toBe(1);
  });

  it('calls previousMatch on Shift+Enter', async () => {
    const user = userEvent.setup();
    showPane();
    useFindStore.setState({ query: 'love' });

    renderWithProviders(<FindBar onClose={onClose} />);
    await user.keyboard('{Shift>}{Enter}{/Shift}');

    expect(useFindStore.getState().currentMatchIndex).toBe(2);
  });

  it('toggles case sensitivity', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FindBar onClose={onClose} />);

    const csButton = screen.getByText('Aa');
    expect(useFindStore.getState().isCaseSensitive).toBe(false);

    await user.click(csButton);
    expect(useFindStore.getState().isCaseSensitive).toBe(true);

    await user.click(csButton);
    expect(useFindStore.getState().isCaseSensitive).toBe(false);
  });

  it('disables navigation buttons when there are no matches', () => {
    useFindStore.setState({ query: 'xyz' });
    renderWithProviders(<FindBar onClose={onClose} />);

    const buttons = screen.getAllByRole('button');
    // Previous and Next buttons (the ones with SVG arrows) should be disabled
    const prevButton = buttons.find(b => b.getAttribute('title') === 'ui.findBar.previousMatch');
    const nextButton = buttons.find(b => b.getAttribute('title') === 'ui.findBar.nextMatch');
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeDisabled();
  });
});
