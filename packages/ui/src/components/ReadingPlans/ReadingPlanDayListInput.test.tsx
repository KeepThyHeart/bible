import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReadingPlanDayListInput } from './ReadingPlanDayListInput';
import type { ReadingPlans } from '@bible/core/browser';

function Harness({ onNext, onBack = vi.fn(), initial = '' }: { onNext: (d: ReadingPlans.PlanDay[]) => void; onBack?: () => void; initial?: string }) {
  const [text, setText] = useState(initial);
  return <ReadingPlanDayListInput value={text} onChange={setText} onBack={onBack} onNext={onNext} />;
}

describe('ReadingPlanDayListInput', () => {
  it('previews two good lines as two days and hands them over', async () => {
    const onNext = vi.fn();
    render(<Harness onNext={onNext} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), 'Genesis 1{Enter}John 3');
    expect(screen.getByText('Day 1')).toBeInTheDocument();
    expect(screen.getByText('Day 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onNext.mock.calls[0][0]).toHaveLength(2);
  });

  it('shows example days in a pop-up', async () => {
    render(<Harness onNext={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'See an example' }));
    const pop = screen.getByRole('dialog', { name: 'Example' });
    expect(pop).toHaveTextContent('Psalm 23');
    expect(pop).toHaveTextContent('Genesis 1-2; Psalm 1; Matthew 1');
  });

  it('a trailing semicolon does no harm', async () => {
    const onNext = vi.fn();
    render(<Harness onNext={onNext} initial={'Psalm 23;\nGenesis 1-2; Psalm 1; Matthew 1;\n;'} />);
    expect(screen.getByText('2 days')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Next' }));
    expect(onNext.mock.calls[0][0].map((d: ReadingPlans.PlanDay) => d.readings.length)).toEqual([1, 3]);
  });

  it('marks a bad line and disables Next, leaving the text alone', () => {
    render(<Harness onNext={vi.fn()} initial={'John 1\nZzzzz 3'} />);
    expect(screen.getByText(/^Line 2:/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('textbox')).toHaveValue('John 1\nZzzzz 3');
  });

  it('gives one blank day for an empty box', async () => {
    const onNext = vi.fn();
    render(<Harness onNext={onNext} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Next' }));
    expect(onNext).toHaveBeenCalledWith([{ readings: [] }]);
  });

  it('calls onBack', async () => {
    const onBack = vi.fn();
    render(<Harness onNext={vi.fn()} onBack={onBack} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });
});
