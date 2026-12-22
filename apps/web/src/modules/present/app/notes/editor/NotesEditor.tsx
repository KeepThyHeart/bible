import { useEffect, useRef, useState } from 'preact/hooks';
import { EditorState, type Plugin } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import './editor.css';
import { buildPlugins } from './plugins';
import { docFromJSON, type ProseMirrorJSON } from './schema';
import { Toolbar, type InsertKind } from './Toolbar';

export { insertItemText } from './commands';
export { docToBlocks } from './docToBlocks';
export type { EditorBlock, EditorBlockMark } from './docToBlocks';
export type { ProseMirrorJSON } from './schema';
export type { InsertKind } from './Toolbar';

export const DEFAULT_PLACEHOLDER =
  'Type or paste notes here. References such as John 3:16, lines such as “Hymn: Amazing Grace” and “Quote: …” become things to show. Press the ▶ beside one to put it on the screen.';

export interface NotesEditorProps {
  /** The saved document; null starts empty. Pass a different object (e.g. after opening another service) to replace the content. */
  doc: ProseMirrorJSON | null;
  /** Called on every document change with the new JSON. The host debounces saving. */
  onChange: (doc: ProseMirrorJSON) => void;
  /** Extra plugins (row 8 decorations). Appended after the core ones. */
  plugins?: Plugin[];
  /** "+ Insert" menu choice; the host shows its picker and calls insertItemText. */
  onInsertRequest?: (kind: InsertKind) => void;
  /** Ctrl/Cmd+Enter with the caret at document position `pos`. */
  onShowAtCaret?: (pos: number) => void;
  /** Called once with the view (and null on unmount). */
  onReady?: (view: EditorView | null) => void;
  /** Accessible name of the editing surface (a contenteditable has no label of its own). */
  label?: string;
  /** Hint shown while the document is empty. Defaults to the English text. */
  placeholder?: string;
  class?: string;
}

/**
 * ProseMirror mounted in Preact. The editor owns the live document; `doc`
 * only seeds it and replaces it when the host hands over a document this
 * editor did not emit itself (another service, a remote copy).
 *
 * Every emitted document is remembered (weakly), not just the last one: the
 * `doc` prop a render carries can be several keystrokes old by the time the
 * effect below runs (Preact runs effects after paint, and a busy page renders
 * often). Comparing it with only the latest emission mistook that stale copy
 * for a new document and reset the editor to it, which threw the caret back to
 * the start while typing (task 0237, bug 1).
 */
export function NotesEditor(props: NotesEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const lastEmitted = useRef<ProseMirrorJSON | null>(null);
  const emitted = useRef(new WeakSet<object>());
  const propsRef = useRef(props);
  propsRef.current = props;
  const [tick, setTick] = useState(0);
  const [view, setView] = useState<EditorView | null>(null);

  const cbs = () => ({
    ...propsRef.current,
    placeholder: propsRef.current.placeholder ?? DEFAULT_PLACEHOLDER,
  });

  const makeState = (json: ProseMirrorJSON | null, extra?: Plugin[]) =>
    EditorState.create({
      doc: docFromJSON(json),
      plugins: buildPlugins(cbs, extra ?? propsRef.current.plugins),
    });

  useEffect(() => {
    const v = new EditorView(host.current!, {
      state: makeState(props.doc),
      attributes: () => ({
        class: 'notes-editor__content',
        spellcheck: 'true',
        role: 'textbox',
        'aria-multiline': 'true',
        ...(propsRef.current.label ? { 'aria-label': propsRef.current.label } : {}),
      }),
      dispatchTransaction(tr) {
        const next = v.state.apply(tr);
        v.updateState(next);
        if (tr.docChanged) {
          const json = next.doc.toJSON() as ProseMirrorJSON;
          lastEmitted.current = json;
          emitted.current.add(json);
          propsRef.current.onChange(json);
        }
        setTick((n) => n + 1);
      },
    });
    viewRef.current = v;
    lastEmitted.current = props.doc;
    if (props.doc) emitted.current.add(props.doc);
    setView(v);
    props.onReady?.(v);
    return () => {
      props.onReady?.(null);
      v.destroy();
      viewRef.current = null;
    };
  }, []);

  // The host opened a different document.
  useEffect(() => {
    const v = viewRef.current;
    if (!v || props.doc === lastEmitted.current) return;
    // One of our own, possibly stale: the editor already holds a newer document.
    if (props.doc && emitted.current.has(props.doc)) return;
    lastEmitted.current = props.doc;
    if (props.doc) emitted.current.add(props.doc);
    v.updateState(makeState(props.doc));
    setTick((n) => n + 1);
  }, [props.doc]);

  // Row 8 swaps its decoration plugins in and out.
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.updateState(v.state.reconfigure({ plugins: buildPlugins(cbs, props.plugins) }));
  }, [props.plugins]);

  return (
    <div class={`notes-editor${props.class ? ` ${props.class}` : ''}`}>
      <Toolbar view={view} tick={tick} onInsertRequest={props.onInsertRequest} />
      <div class="notes-editor__scroll" ref={host} />
    </div>
  );
}

export default NotesEditor;
