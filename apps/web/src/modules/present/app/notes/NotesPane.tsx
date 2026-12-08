import { useEffect, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../../../hooks/useStore';
import { SegmentedControl } from '@bible/ui';
import { AddSplitButton } from '../items/AddSplitButton';
import { itemDialogStore } from '../items/itemDialogStore';
import { LazyNotesEditor } from './editor/LazyNotesEditor';
import type { InsertKind } from './editor/Toolbar';
import { ItemChooser } from './ItemChooser';
import { notesStore } from './notesStore';
import { PlanOutline } from './PlanOutline';
import { SelectionPopup } from './SelectionPopup';
import { SuggestionBar } from './SuggestionBar';
import './notesPane.css';

const PHONE_QUERY = '(max-width: 759px)';

/** True on phones (<760px), where there is no rich-text editor at all (07-me; row 11 builds the phone plan). */
function useIsPhone(): boolean {
  const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(PHONE_QUERY) : null);
  const [phone, setPhone] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

type View = 'notes' | 'plan';

const VIEW_KEY = 'present-notes-view';
function readView(): View {
  try { return localStorage.getItem(VIEW_KEY) === 'notes' ? 'notes' : 'plan'; } catch { return 'plan'; }
}

/**
 * The left column: the service plan (default) or the raw rich-text notes, a
 * Plan | Raw notes switch (remembered per device) and "+ Add". Items open in
 * the shared item dialog; only highlight clicks use the small chooser popover.
 */
export function NotesPane() {
  const { t } = useTranslation();
  const phone = useIsPhone();
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => {
    setViewState(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode: not remembered */ }
  };
  useStore(notesStore, () => notesStore.doc);
  const initialized = useStore(notesStore, () => notesStore.initialized);
  const chooser = notesStore.chooser;

  useEffect(() => {
    notesStore.setTranslate((key, params) => t(key, params) as string);
    void notesStore.init();
  }, [t]);

  // "+ Insert" in the editor toolbar: the same dialog as "+ Add" (a verse is a passage).
  const onInsertRequest = (kind: InsertKind) => {
    itemDialogStore.open({ mode: 'new', destination: 'plan', kind: kind === 'verse' ? 'passage' : kind });
  };

  const showEditor = !phone && view === 'notes';

  return (
    <section class="pz-pane pz-notes" aria-label={t('present.app.notes')}>
      <div class="pz-notes__head">
        <h2 class="pz-pane__title pz-notes__title">{t('present.app.notes')}</h2>
        {!phone && (
          <SegmentedControl
            label={t('present.notes.viewsLabel', { defaultValue: 'Notes views' })}
            value={view}
            onChange={(id) => setView(id === 'notes' ? 'notes' : 'plan')}
            options={[
              { id: 'plan', label: t('present.notes.view.plan', { defaultValue: 'Plan' }) },
              { id: 'notes', label: t('present.notes.view.notes', { defaultValue: 'Raw notes' }) },
            ]}
          />
        )}
        <div class="pz-notes__head-actions">
          <AddSplitButton destination="plan" onPick={(kind) => itemDialogStore.open({ mode: 'new', destination: 'plan', kind })} />
        </div>
      </div>
      <div class="pz-notes__body">
        {showEditor && <SuggestionBar />}
        {showEditor && !initialized ? (
          <div class="notes-editor notes-editor--loading" aria-busy="true" />
        ) : showEditor ? (
          <LazyNotesEditor
            doc={notesStore.doc}
            onChange={notesStore.onDocChange}
            plugins={notesStore.plugins}
            onReady={notesStore.attachView}
            onShowAtCaret={notesStore.showAtCaret}
            onInsertRequest={onInsertRequest}
            label={t('present.app.notes')}
            placeholder={t('present.notes.placeholder', { defaultValue: 'Type or paste notes here. References such as John 3:16, lines such as “Hymn: Amazing Grace” and “Quote: …” become things to show. Press the ▶ beside one to put it on the screen.' })}
          />
        ) : (
          <PlanOutline />
        )}
      </div>
      {showEditor && <SelectionPopup />}
      {chooser && chooser.mode === 'highlight' && <ItemChooser key={chooser.id} target={chooser} />}
    </section>
  );
}
