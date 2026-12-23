import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReadingPlanGuidedBuilder } from './ReadingPlanGuidedBuilder';
import type { GuidedStep } from './ReadingPlanGuidedBuilder';
import { DEFAULT_GUIDED_CHOICES } from './planBuilderModel';
import type { GuidedChoices } from './planBuilderModel';

function Harness({ onBuild = vi.fn(), onBack = vi.fn(), initial = DEFAULT_GUIDED_CHOICES, step0 = 1 }: {
  onBuild?: (d: unknown[]) => void; onBack?: () => void; initial?: GuidedChoices; step0?: GuidedStep;
}) {
  const [value, setValue] = useState(initial);
  const [step, setStep] = useState<GuidedStep>(step0);
  return <ReadingPlanGuidedBuilder value={value} onChange={setValue} step={step} onStep={setStep} onBack={onBack} onBuild={onBuild} today="2026-01-05" />;
}

const chip = (name: string) => screen.getByRole('button', { name, pressed: false });

describe('ReadingPlanGuidedBuilder', () => {
  it('keeps Next disabled until something is picked, then lists the pick with a remove button', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(chip('Gospels'));
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Remove Gospels' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Gospels' }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('shows books covered by a group as chosen; changing one switches to single books and locks the groups until Start over', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(chip('Gospels'));
    expect(screen.getByRole('button', { name: 'John', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Acts', pressed: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Acts' }));
    expect(screen.getByText(/choosing single books, so the groups are off/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gospels' })).toBeDisabled();
    expect(screen.getByText(/5 books/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'John', pressed: true }));
    expect(screen.getByText(/4 books/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByRole('button', { name: 'Gospels', pressed: false })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('shows the preview summary on step 2 and goes back to step 1 keeping the pick', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(chip('Gospels'));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/days? · about \d+ min a day/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Gospels', pressed: true })).toBeInTheDocument();
  });

  it('offers streams only for a pick that can be split, then alternating, and builds', async () => {
    const onBuild = vi.fn();
    render(<Harness onBuild={onBuild} />);
    const user = userEvent.setup();
    await user.click(chip('Whole Bible'));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Streams')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Taking turns' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: /^Separate streams/ }));
    await user.click(screen.getByRole('radio', { name: /Taking turns/ }));
    expect(screen.getByRole('radio', { name: /^Paragraphs/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Build plan' }));
    expect(onBuild).toHaveBeenCalledTimes(1);
    expect(onBuild.mock.calls[0][0].length).toBeGreaterThan(0);
  });

  it('has no streams choice for a New Testament pick', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(chip('New Testament'));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.queryByText('Streams')).toBeNull();
  });
});
