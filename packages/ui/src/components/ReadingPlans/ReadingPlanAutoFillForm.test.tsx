import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReadingPlans } from '@bible/core/browser';
import { ReadingPlanAutoFillForm } from './ReadingPlanAutoFillForm';

function setup(existingDays = 0) {
  const onApply = vi.fn(); const onCancel = vi.fn();
  render(<ReadingPlanAutoFillForm today="2026-02-01" existingDays={existingDays} onApply={onApply} onCancel={onCancel} />);
  return { onApply, onCancel, user: userEvent.setup() };
}

describe('ReadingPlanAutoFillForm', () => {
  it('asks for something to read and disables the action', () => {
    setup();
    expect(screen.getByText('Choose something to read')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fill plan' })).toBeDisabled();
  });

  it('Gospels over the default 30 days gives a 30-day summary and applies', async () => {
    const { onApply, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Gospels' }));
    expect(screen.getByText(/^30 days/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fill plan' }));
    const [days, mode] = onApply.mock.calls[0] as [ReadingPlans.PlanDay[], string];
    expect(mode).toBe('replace');
    expect(days).toHaveLength(30);
    expect(days[0].readings[0]).not.toHaveProperty('track');
  });

  it('has only checkmarks: a group button checks its books, and any can be changed', async () => {
    const { onApply, user } = setup();
    expect(screen.queryByRole('combobox', { name: /passage/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Gospels' }));
    await user.click(screen.getByRole('checkbox', { name: 'Mark' }));
    expect(screen.getAllByRole('checkbox').filter((c) => (c as HTMLInputElement).checked)).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Fill plan' }));
    const [days] = onApply.mock.calls[0] as [ReadingPlans.PlanDay[], string];
    expect(new Set(days.flatMap((d) => d.readings.map((r) => Math.floor(r.start / 1_000_000))))).toEqual(new Set([40, 42, 43]));
  });

  it('Shift+click checks or unchecks every book from the last one changed', async () => {
    const { user } = setup();
    const box = (name: string) => screen.getByRole('checkbox', { name });
    const count = () => screen.getAllByRole('checkbox').filter((c) => (c as HTMLInputElement).checked).length;
    await user.click(box('Genesis'));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByText('Deuteronomy')); // on the label, as most people do
    await user.keyboard('{/Shift}');
    expect(count()).toBe(5);
    await user.click(box('Exodus')); // unchecks one, and starts the next range there
    await user.keyboard('{Shift>}');
    await user.click(box('Numbers'));
    await user.keyboard('{/Shift}');
    expect(count()).toBe(2);
    await user.click(box('Revelation')); // no Shift: just this one
    expect(count()).toBe(3);
  });

  it('changing the pace value and kind changes the summary', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Gospels' }));
    const n = screen.getByRole('spinbutton', { name: 'Number of days' });
    await user.clear(n);
    await user.type(n, '60');
    expect(screen.getByText(/^60 days/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Pace'), 'chaptersPerDay');
    const c = screen.getByRole('spinbutton', { name: 'Chapters a day' });
    await user.clear(c);
    await user.type(c, '4');
    expect(screen.getByText(/^23 days/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Pace'), 'endDate');
    expect(screen.getByText('The pace is not valid')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fill plan' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Finish by', { selector: 'input[type=date]' }), { target: { value: '2026-02-10' } });
    expect(screen.getByText(/^10 days/)).toBeInTheDocument();
  });

  it('Ruth over 10 days shows the split note', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('checkbox', { name: 'Ruth' }));
    const n = screen.getByRole('spinbutton', { name: 'Number of days' });
    await user.clear(n);
    await user.type(n, '10');
    expect(screen.getByText(/fewer chapters than days/)).toBeInTheDocument();
  });

  it('notes when there are fewer days than asked', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('checkbox', { name: '2 John' }));
    await user.click(screen.getByRole('radio', { name: /Balanced/ }));
    const n = screen.getByRole('spinbutton', { name: 'Number of days' });
    await user.clear(n);
    await user.type(n, '20');
    expect(screen.getByText(/This makes only 13 days/)).toBeInTheDocument();
  });

  it('offers replace and append when the plan has days', async () => {
    const { onApply, onCancel, user } = setup(12);
    await user.click(screen.getByRole('button', { name: 'Gospels' }));
    await user.click(screen.getByRole('button', { name: 'Add after day 12' }));
    expect(onApply.mock.calls[0][1]).toBe('append');
    await user.click(screen.getByRole('button', { name: 'Replace all days' }));
    expect(onApply.mock.calls[1][1]).toBe('replace');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});
