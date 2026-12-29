import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReadingPlanListenConfirm } from './ReadingPlanListenConfirm';

const items = [
  { reading: 0, label: 'Job 1:1-12', heard: true },
  { reading: 1, label: 'Psalms 1', heard: false },
];

describe('ReadingPlanListenConfirm', () => {
  it('starts with the heard readings selected and ticks nothing until confirmed', async () => {
    const onConfirm = vi.fn(); const onNotNow = vi.fn();
    render(<ReadingPlanListenConfirm planName="Chronological" day={4} items={items} onConfirm={onConfirm} onNotNow={onNotNow} />);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(boxes[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
    expect(onConfirm).toHaveBeenCalledWith([0, 1]);
  });

  it('cannot mark nothing, and Not now answers without a tick', async () => {
    const onConfirm = vi.fn(); const onNotNow = vi.fn();
    render(<ReadingPlanListenConfirm planName="P" day={1} items={[{ reading: 0, label: 'x', heard: false }]} onConfirm={onConfirm} onNotNow={onNotNow} />);
    expect(screen.getByRole('button', { name: 'Mark as done' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onNotNow).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
