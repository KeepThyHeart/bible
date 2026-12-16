import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/preact';
import type { EditorView } from 'prosemirror-view';
import { NotesEditor } from './NotesEditor';
import type { ProseMirrorJSON } from './schema';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));

// Task 0237 bug 1: typing in the notes threw the caret back to the start of the document.
describe('NotesEditor while typing', () => {
  function setup() {
    let view: EditorView | null = null;
    const emitted: ProseMirrorJSON[] = [];
    const onChange = (doc: ProseMirrorJSON) => { emitted.push(doc); };
    const utils = render(<NotesEditor doc={null} onChange={onChange} onReady={(v) => { view = v; }} />);
    const type = (text: string) => {
      const v = view!;
      v.dispatch(v.state.tr.insertText(text, v.state.selection.from));
    };
    return { ...utils, onChange, emitted, type, view: () => view! };
  }

  it('keeps the text and the caret when a render hands back an older copy of its own document', () => {
    const { rerender, onChange, emitted, type, view } = setup();
    type('John');
    const stale = emitted[emitted.length - 1];
    type(' 3:16');
    const caret = view().state.selection.from;
    // A render that captured the document a few keystrokes ago.
    rerender(<NotesEditor doc={stale} onChange={onChange} />);
    expect(view().state.doc.textContent).toBe('John 3:16');
    expect(view().state.selection.from).toBe(caret);
  });

  it('still replaces the content when the host opens a different document', () => {
    const { rerender, onChange, type, view } = setup();
    type('old');
    const other: ProseMirrorJSON = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'another service' }] }] };
    rerender(<NotesEditor doc={other} onChange={onChange} />);
    expect(view().state.doc.textContent).toBe('another service');
  });
});
