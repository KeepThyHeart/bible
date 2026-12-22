import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/preact';


vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: { defaultValue?: string }) => (o && typeof o === 'object' && o.defaultValue) || key }),
}));
vi.mock('../../../../hooks/useStore', () => ({ useStore: (_s: unknown, sel: () => unknown) => sel() }));
vi.mock('../../lib/command', () => ({ focusCommandBox: () => true }));
vi.mock('./editor/LazyNotesEditor', () => ({ LazyNotesEditor: (p: { placeholder?: string }) => <div data-testid="editor" data-placeholder={p.placeholder} /> }));
vi.mock('./SuggestionBar', () => ({ SuggestionBar: () => <div data-testid="suggest" /> }));
vi.mock('./SelectionPopup', () => ({ SelectionPopup: () => <div data-testid="selpop" /> }));
vi.mock('./ItemChooser', () => ({ ItemChooser: () => null }));
vi.mock('./PlanOutline', () => ({ PlanOutline: () => <div data-testid="plan" /> }));
// The real control is covered in packages/ui; the barrel pulls in all of core, so keep this test light.
vi.mock('@bible/ui', () => ({
  SegmentedControl: (p: { options: Array<{ id: string; label: string }>; value: string; onChange(id: string): void; label: string }) => (
    <div role="radiogroup" aria-label={p.label}>
      {p.options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={p.value === o.id} onClick={() => p.onChange(o.id)}>{o.label}</button>)}
    </div>
  ),
}));
vi.mock('../items/AddSplitButton', () => ({ AddSplitButton: () => <div data-testid="add" /> }));
vi.mock('../items/itemDialogStore', () => ({ itemDialogStore: { open: vi.fn() } }));
vi.mock('./notesStore', () => ({
  notesStore: { doc: null, initialized: true, chooser: null, setTranslate: () => {}, init: async () => {}, plugins: [], onDocChange: () => {}, attachView: () => {}, showAtCaret: () => {} },
}));

import { NotesPane } from './NotesPane';

describe('NotesPane view switch', () => {
  beforeEach(() => { localStorage.clear(); });
  const radios = (c: Element) => Array.from(c.querySelectorAll<HTMLElement>('[role="radio"]'));

  it('is a named radio group, Plan by default, and remembers the choice', async () => {
    const { container } = render(<NotesPane />);
    expect(container.querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBeTruthy();
    expect(radios(container).map((x) => x.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(container.querySelector('[data-testid="plan"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="add"]')).not.toBeNull();
    await act(async () => { radios(container)[1].click(); });
    expect(radios(container)[1].getAttribute('aria-checked')).toBe('true');
    expect(localStorage.getItem('present-notes-view')).toBe('notes');
  });

  it('mounts the editor, suggestion bar and selection popup in Raw notes only, and passes the placeholder', async () => {
    localStorage.setItem('present-notes-view', 'notes');
    const { container } = render(<NotesPane />);
    const editor = container.querySelector('[data-testid="editor"]')!;
    expect(editor.getAttribute('data-placeholder')).toMatch(/^Type or paste notes here\./);
    expect(container.querySelector('[data-testid="suggest"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="selpop"]')).not.toBeNull();
    await act(async () => { radios(container)[0].click(); });
    expect(container.querySelector('[data-testid="suggest"]')).toBeNull();
    expect(container.querySelector('[data-testid="selpop"]')).toBeNull();
  });
});
