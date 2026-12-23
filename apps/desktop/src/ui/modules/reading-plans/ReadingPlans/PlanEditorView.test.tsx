import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getBookName, ReadingPlans } from '@bible/core/browser';
import { enT, enLocalizer } from '../../../testing/enCatalog';
import { installTestService, uninstallTestService } from './testSupport';
import PlanEditorView from './PlanEditorView';
import type { ReadingPlanLabelSet } from './useReadingPlanLabels';

vi.mock('../../../services/localizedReferenceParser', () => ({ ensureReferenceLocales: vi.fn().mockResolvedValue([]) }));
vi.mock('../../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => enT(k, p), locale: 'en', localizer: enLocalizer }),
}));
vi.mock('../../../services/electronAPI', () => ({ bibleAPI: { getAllBooks: vi.fn().mockResolvedValue([]) } }));

const { vid } = ReadingPlans;

const labels = { bookName: (b: number) => getBookName(b) } as unknown as ReadingPlanLabelSet;

const onClose = vi.fn();
const onSaved = vi.fn();
const onError = vi.fn();
const onDeleted = vi.fn();

function renderEditor(planKey: string | null = null) {
  return render(<PlanEditorView planKey={planKey} labels={labels} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} onError={onError} />);
}

async function addPassage(user: ReturnType<typeof userEvent.setup>, day: number, text: string) {
  // An empty day shows its picker at once; a day with passages shows an "add" link first.
  const link = await screen.findAllByRole('button', { name: `Add a passage to day ${day}` }).catch(() => []);
  if (link.length > 0) await user.click(link[0]);
  const box = await screen.findByRole('combobox', { name: `Add a passage to day ${day}` });
  await user.type(box, `${text}{Enter}`);
}

/** A new plan: "Type my own list", then Next with an empty box gives a blank day 1 in the editor. */
async function startBlank(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Type my own list/ }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByLabelText('Plan name');
}

describe('PlanEditorView', () => {
  beforeEach(() => { onClose.mockClear(); onSaved.mockClear(); onError.mockClear(); onDeleted.mockClear(); });
  afterEach(() => uninstallTestService());

  it('a new plan starts with an empty day 1; typing John 1-3 and Enter adds it', async () => {
    installTestService();
    const user = userEvent.setup();
    renderEditor();
    await startBlank(user);
    await addPassage(user, 1, 'John 1-3');
    expect(await screen.findByRole('button', { name: /^Remove John 1-3 from day 1$/ })).toBeInTheDocument();
  });

  it('builds a plan by hand and saves it', async () => {
    const { service } = installTestService();
    const user = userEvent.setup();
    renderEditor();
    await startBlank(user);
    await user.type(screen.getByLabelText('Plan name'), 'My three days');
    await addPassage(user, 1, 'John 1-3');
    await addPassage(user, 1, 'Psalm 23');
    await user.click(screen.getByRole('button', { name: '+ Add day' }));
    await addPassage(user, 2, 'John 3:16');
    await user.click(screen.getByRole('button', { name: '+ Add day' }));
    await addPassage(user, 3, 'Romans 8');
    expect(screen.getByText(/3 days · 4 passages · about \d+ min a day/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [plan, isNew] = onSaved.mock.calls[0] as [ReadingPlans.PlanDefinition, boolean];
    expect(isNew).toBe(true);
    const saved = (await service.library()).find((p) => p.key === plan.key);
    expect(saved?.name).toBe('My three days');
    const stored = await service.getPlan(plan.key);
    expect(stored?.days).toEqual([
      { readings: [{ start: vid(43, 1, 1), end: vid(43, 3, 36) }, { start: vid(19, 23, 1), end: vid(19, 23, 6) }] },
      { readings: [{ start: vid(43, 3, 16), end: vid(43, 3, 16) }] },
      { readings: [{ start: vid(45, 8, 1), end: vid(45, 8, 39) }] },
    ]);
  });

  it('deletes an existing plan only after a warning that it cannot be undone', async () => {
    const { service } = installTestService();
    const plan = await service.savePlan({ name: 'Mine', days: [{ readings: [{ start: vid(1, 1, 1), end: vid(1, 1, 31) }] }] });
    const has = async () => (await service.library()).some((p) => p.key === plan.key);
    const user = userEvent.setup();
    renderEditor(plan.key);
    await user.click(await screen.findByRole('button', { name: 'Delete plan' }));
    const box = await screen.findByRole('alertdialog');
    expect(box).toHaveTextContent('Delete the plan Mine? This cannot be undone.');
    expect(await has()).toBe(true);
    await user.click(within(box).getByRole('button', { name: 'Delete plan' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(await has()).toBe(false);
  });

  it('a new plan has nothing to delete', async () => {
    installTestService();
    const user = userEvent.setup();
    renderEditor();
    await startBlank(user);
    expect(screen.queryByRole('button', { name: 'Delete plan' })).not.toBeInTheDocument();
  });

  it('blocks saving with no passages and names the empty days', async () => {
    const { service } = installTestService();
    const user = userEvent.setup();
    renderEditor();
    await startBlank(user);
    await addPassage(user, 1, 'John 3');
    await user.click(screen.getByRole('button', { name: '+ Add day' }));
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('day 2');
    expect(onSaved).not.toHaveBeenCalled();
    expect((await service.library()).some((p) => p.source === 'user')).toBe(false);
  });

  it('starts a new plan with one choice: type a list or get help', () => {
    installTestService();
    renderEditor();
    expect(screen.getByRole('button', { name: /Type my own list/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Help me build one/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Plan name')).not.toBeInTheDocument();
  });

  it('a typed list makes one day per line; a bad line is named and blocks Next; Back keeps the text', async () => {
    const { service } = installTestService();
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole('button', { name: /Type my own list/ }));
    const box = screen.getByLabelText('Passages, one day per line');
    await user.type(box, 'Genesis 1-3; Matthew 1{Enter}Gensis xyz{Enter}Psalm 23');
    expect(screen.getByText(/Line 2: .*Gensis xyz.* is not a passage/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.clear(box);
    await user.type(box, 'Genesis 1-3; Matthew 1{Enter}{Enter}Psalm 23');
    expect(screen.getByText('2 days')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/^2 days · 3 passages · /)).toBeInTheDocument();
    // Back from the editor returns to the list, text intact.
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    expect(screen.getByLabelText('Passages, one day per line')).toHaveValue('Genesis 1-3; Matthew 1\n\nPsalm 23');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByLabelText('Plan name'), 'Typed');
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const plan = (onSaved.mock.calls[0] as [ReadingPlans.PlanDefinition])[0];
    expect((await service.getPlan(plan.key))?.days).toEqual([
      { readings: [{ start: vid(1, 1, 1), end: vid(1, 3, 24) }, { start: vid(40, 1, 1), end: vid(40, 1, 25) }] },
      { readings: [{ start: vid(19, 23, 1), end: vid(19, 23, 6) }] },
    ]);
  });

  it('builds 30 Gospel days in three steps; the days can be edited, and Back asks before losing edits', async () => {
    const { service } = installTestService();
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole('button', { name: /Help me build one/ }));
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Gospels' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 2 of 4')).toBeInTheDocument();
    const days = screen.getByLabelText('A number of days', { selector: 'input[type="number"]' });
    await user.clear(days);
    await user.type(days, '30');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 3 of 4')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Paragraphs/ }));
    await user.click(screen.getByRole('button', { name: 'Build plan' }));
    expect(await screen.findByText('Step 4 of 4')).toBeInTheDocument();
    expect(screen.getByText(/^30 days · /)).toBeInTheDocument();
    expect(screen.getByLabelText('Plan name')).toHaveValue('Gospels');

    await user.click(screen.getAllByRole('button', { name: /^Remove .* from day 30$/ })[0]);
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    const box = await screen.findByRole('alertdialog');
    await user.click(within(box).getByRole('button', { name: 'Keep editing' }));
    await addPassage(user, 30, 'Jude 1');
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const plan = (onSaved.mock.calls[0] as [ReadingPlans.PlanDefinition])[0];
    expect((await service.getPlan(plan.key))?.days).toHaveLength(30);
    expect(plan.name).toBe('Gospels');
  });

  it('Back from the review returns to step 3 with every choice kept', async () => {
    installTestService();
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole('button', { name: /Help me build one/ }));
    await user.click(screen.getByRole('button', { name: 'Old Testament' }));
    await user.click(screen.getByRole('button', { name: 'New Testament' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('radio', { name: /Separate streams/ }));
    await user.click(screen.getByRole('radio', { name: /Taking turns/ }));
    await user.click(screen.getByRole('button', { name: 'Build plan' }));
    expect(await screen.findByText(/^365 days · /)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    expect(screen.getByText('Step 3 of 4')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Taking turns/ })).toBeChecked();
  });

  it('edits an existing plan (version 2) and warns when it is followed', async () => {
    const { service } = installTestService();
    const plan = await service.savePlan({ name: 'Mine', days: [{ readings: [{ start: vid(43, 3, 1), end: vid(43, 3, 36) }] }] });
    await service.startPlan(plan.key);
    const user = userEvent.setup();
    renderEditor(plan.key);
    expect(await screen.findByDisplayValue('Mine')).toBeInTheDocument();
    expect(screen.getByText(/You are following this plan/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Add day' }));
    await addPassage(user, 2, 'John 4');
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onSaved.mock.calls[0][1]).toBe(false);
    const stored = await service.getPlan(plan.key);
    expect(stored?.version).toBe(2);
    expect(stored?.days).toHaveLength(2);
  });

  it('asks before discarding changes, and leaves at once when nothing changed', async () => {
    installTestService();
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    await startBlank(user);
    await user.type(screen.getByLabelText('Plan name'), 'x');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    const box = await screen.findByRole('alertdialog');
    await user.click(within(box).getByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
