import { useTranslation } from 'react-i18next';
import { presentStore } from '../../stores/presentStore';
import { describeItem, usePresenter } from '../../study/usePresenter';
import { usePresenterState } from '../presenterSink';
import { HighlightChips } from './HighlightChips';
import type { PresentItem } from '../../lib/protocol';
import { CommandArea } from './CommandArea';
import { HistoryList } from './HistoryList';
import { Transport } from './Transport';
import { AddSplitButton } from '../items/AddSplitButton';
import { itemDialogStore } from '../items/itemDialogStore';

/**
 * The Control tab body: the command box and its results, what is showing now, transport,
 * "+ Display", highlight chips and the history of everything shown. Session and screen
 * controls live in the Displays and Settings tabs; the tab strip belongs to the page.
 *
 * It takes only two optional props:
 *  - `onAddToNotes`: called by the command box's "Add to notes" buttons.
 *  - `onOpenHelp`: opens the presenter help (owned by the page).
 */
export function ControlPane(props: {
  onAddToNotes?: (item: PresentItem, label?: string) => void;
  onOpenHelp: () => void;
}) {
  const { t } = useTranslation();
  const view = usePresenter();
  const state = usePresenterState();
  const showing = state?.live ? describeItem(state.live, state.position?.index ?? 0) : null;

  return (
    <section class="pz-pane pz-control" aria-label={t('present.app.control')}>
      <CommandArea state={state} onAddToNotes={props.onAddToNotes} onHelp={props.onOpenHelp} />

      <div class="pz-pane__body">
        <p class="pz-control__showing" role="status">
          <span>{t('present.control.showing', { defaultValue: 'Showing: {label}', label: showing ?? t('present.control.nothing', { defaultValue: 'nothing yet' }) })}</span>
          {state?.display.blanked && (
            <span class="pz-badge pz-control__hidden">{t('present.control.screenHidden', { defaultValue: 'Screen hidden' })}</span>
          )}
        </p>
        {view.error && (
          <div class="pz-error" role="status">
            {view.error}
            <button type="button" onClick={() => presentStore.clearError()} aria-label={t('common.close')}>
              <i class="fa-solid fa-xmark" aria-hidden="true" />
            </button>
          </div>
        )}
        <Transport />
        <AddSplitButton destination="display" onPick={(kind) => itemDialogStore.open({ mode: 'new', destination: 'display', kind })} />
        <HighlightChips />
        <HistoryList />
      </div>
    </section>
  );
}
