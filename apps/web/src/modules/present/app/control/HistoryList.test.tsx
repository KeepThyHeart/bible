import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/preact';

const h = vi.hoisted(() => ({ show: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: { defaultValue?: string; label?: string }) => ((o && o.defaultValue) || key).replace('{label}', o?.label ?? '') }),
}));
vi.mock('../../../../hooks/useStore', () => ({ useStore: (_s: unknown, sel: () => unknown) => sel() }));
vi.mock('../presenterSink', () => ({ presenterShow: h.show }));
vi.mock('../../study/usePresenter', () => ({ describeItem: () => 'label' }));

import { shownStore } from '../../stores/shownStore';
import { HistoryList } from './HistoryList';

describe('HistoryList', () => {
  beforeEach(() => { shownStore.clear(); h.show.mockClear(); });

  it('renders nothing when empty', () => {
    const { container } = render(<HistoryList />);
    expect(container.querySelector('.pz-history')).toBeNull();
  });

  it('shows an entry again on click and clears', () => {
    const item = { kind: 'passage', module: 'KJV', book: 'John', chapter: 3, verseStart: 16 } as never;
    shownStore.record(item, 'John 3:16');
    const { container, getByText } = render(<HistoryList />);
    fireEvent.click(getByText('John 3:16'));
    expect(h.show).toHaveBeenCalledWith(item, 16);
    shownStore.clear();
    expect(shownStore.items).toHaveLength(0);
    void container;
  });
});
