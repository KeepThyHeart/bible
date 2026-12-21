import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ParallelVersionPicker from './ParallelVersionPicker';
import { enT } from '../../testing/enCatalog';

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => enT(key, params), locale: 'en' }),
}));

const BIBLES = [
  { abbreviation: 'KJV', name: 'King James Version' },
  { abbreviation: 'ASV', name: 'American Standard Version' },
  { abbreviation: 'WEB', name: 'World English Bible' },
  { abbreviation: 'YLT', name: "Young's Literal Translation" },
  { abbreviation: 'DBY', name: 'Darby Bible' },
];

function setup(initial: string[]) {
  const onConfirm = vi.fn();
  render(<ParallelVersionPicker availableBibles={BIBLES} initial={initial} onCancel={vi.fn()} onConfirm={onConfirm} />);
  return { onConfirm };
}

describe('ParallelVersionPicker', () => {
  it('starts with the current version and asks for a second before comparing', () => {
    setup(['KJV']);
    expect(screen.getByTestId('parallel-chosen-KJV')).toBeInTheDocument();
    expect(screen.getByTestId('parallel-need-two')).toBeInTheDocument();
    expect(screen.getByTestId('parallel-compare')).toBeDisabled();
  });

  it('adds a version from a search over the ones not chosen yet', () => {
    const { onConfirm } = setup(['KJV']);
    fireEvent.click(screen.getByTestId('parallel-add'));
    expect(screen.queryByTestId('parallel-option-KJV')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('parallel-filter'), { target: { value: 'young' } });
    expect(screen.queryByTestId('parallel-option-DBY')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('parallel-option-YLT'));
    expect(screen.queryByTestId('parallel-need-two')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('parallel-compare'));
    expect(onConfirm).toHaveBeenCalledWith(['KJV', 'YLT']);
  });

  it('Enter adds the top match; Escape closes only the search', () => {
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    setup(['KJV']);
    fireEvent.click(screen.getByTestId('parallel-add'));
    fireEvent.keyDown(screen.getByTestId('parallel-filter'), { key: 'Escape' });
    expect(screen.queryByTestId('parallel-add-popup')).not.toBeInTheDocument();
    expect(outer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('parallel-add'));
    fireEvent.change(screen.getByTestId('parallel-filter'), { target: { value: 'darby' } });
    fireEvent.keyDown(screen.getByTestId('parallel-filter'), { key: 'Enter' });
    expect(screen.getByTestId('parallel-chosen-DBY')).toBeInTheDocument();
    document.removeEventListener('keydown', outer);
  });

  it('reorders and removes', () => {
    const { onConfirm } = setup(['KJV', 'ASV', 'WEB']);
    fireEvent.click(screen.getByTestId('parallel-down-KJV'));
    fireEvent.click(screen.getByTestId('parallel-remove-WEB'));
    fireEvent.click(screen.getByTestId('parallel-compare'));
    expect(onConfirm).toHaveBeenCalledWith(['ASV', 'KJV']);
    expect(screen.getByTestId('parallel-up-ASV')).toBeDisabled();
  });

  it('stops offering to add at four', () => {
    setup(['KJV', 'ASV', 'WEB', 'YLT']);
    expect(screen.queryByTestId('parallel-add')).not.toBeInTheDocument();
  });
});
