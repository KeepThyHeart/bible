import { useState } from 'preact/hooks';
import './items.css';
import { useTranslation } from 'react-i18next';
import { Dialog, Tabs, tabPanelProps } from '@bible/ui';
import type { PresentHymnItem, PresentItem, PresentPassageItem, PresentQuoteItem } from '../../lib/protocol';
import { presenterShow } from '../presenterSink';
import { notesStore } from '../notes/notesStore';
import { HymnPanel } from './HymnPanel';
import { itemDialogStore } from './itemDialogStore';
import { PassagePanel } from './PassagePanel';
import { QuotePanel } from './QuotePanel';
import type { ItemDialogTarget, ItemKind, PanelOutput } from './types';

export type { ItemDialogTarget, ItemKind } from './types';

const ID_PREFIX = 'pz-item';
const KINDS: ItemKind[] = ['passage', 'hymn', 'quote'];

function kindOf(item: PresentItem | null | undefined, fallback: ItemKind): ItemKind {
  if (item?.kind === 'passage' || item?.kind === 'hymn' || item?.kind === 'quote') return item.kind;
  return fallback;
}

/**
 * One dialog for creating and editing a passage, hymn or quote, wherever it is asked for (Plan, notes,
 * selection popup, Control tab). The panels report the item they currently describe; the footer then
 * adds it to the plan, saves it onto the existing note, or puts it on the screen.
 */
export function ItemDialog(props: { target: ItemDialogTarget; onClose(): void }) {
  const { t } = useTranslation();
  const { target, onClose } = props;

  const existing = target.mode === 'edit' ? notesStore.itemById(target.itemId) : undefined;
  const [kind, setKind] = useState<ItemKind>(() => {
    if (target.mode === 'edit') return kindOf(existing?.item, existing?.kind === 'hymn' ? 'hymn' : 'passage');
    return target.kind;
  });
  const [out, setOut] = useState<PanelOutput | null>(null);

  const seedItem = existing?.item ?? undefined;
  const seedQuery = target.mode === 'edit'
    ? (seedItem ? undefined : (existing?.kind === 'hymn' ? existing.label.replace(/^hymn\s+/i, '') : existing?.label))
    : target.mode === 'selection' ? target.query : target.query;

  const choose = (k: string) => {
    const next = k as ItemKind;
    setKind(next);
    setOut(null);
    if (target.mode !== 'edit') itemDialogStore.setLastKind(next);
  };

  const finish = () => onClose();
  const display = () => {
    if (!out) return;
    // Editing a note: save first (so the plan and the screen agree), then show it through the notes so
    // the plan row turns green, at the verse the panel chose.
    if (target.mode === 'edit') {
      notesStore.pinItem(target.itemId, out.item);
      notesStore.showItem(out.item, target.itemId, out.index);
    } else presenterShow(out.item, out.index);
    finish();
  };
  const addToPlan = () => {
    if (!out) return;
    if (target.mode === 'selection') notesStore.pinRange(target.from, target.to, out.item);
    else notesStore.addItem(out.item, out.label);
    finish();
  };
  const save = () => {
    if (!out || target.mode !== 'edit') return;
    notesStore.pinItem(target.itemId, out.item);
    finish();
  };

  const tabs = [
    { id: 'passage', label: t('present.item.kindPassage', { defaultValue: 'Bible passage' }) },
    { id: 'hymn', label: t('present.item.kindHymn', { defaultValue: 'Hymn' }) },
    { id: 'quote', label: t('present.item.kindQuote', { defaultValue: 'Quote' }) },
  ];

  const showLabel = String(t('present.item.displayNow', { defaultValue: 'Display now' }));
  const planLabel = String(t('present.item.addToPlan', { defaultValue: 'Add to plan' }));
  const saveLabel = String(t('present.item.save', { defaultValue: 'Save' }));

  let primary: { label: string; run: () => void };
  let secondary: { label: string; run: () => void };
  if (target.mode === 'edit') {
    primary = { label: saveLabel, run: save };
    secondary = { label: String(t('present.item.saveAndDisplay', { defaultValue: 'Save and display' })), run: display };
  } else if (target.mode === 'new' && target.destination === 'display') {
    primary = { label: showLabel, run: display };
    secondary = { label: planLabel, run: addToPlan };
  } else {
    primary = { label: target.mode === 'selection' ? saveLabel : planLabel, run: addToPlan };
    secondary = { label: showLabel, run: display };
  }

  const title = target.mode === 'edit'
    ? t('present.item.titleEdit', { defaultValue: 'Edit item' })
    : target.mode === 'new' && target.destination === 'display'
      ? t('present.item.titleDisplay', { defaultValue: 'Display an item' })
      : t('present.item.titleAdd', { defaultValue: 'Add an item' });

  const unlinkLabel = existing?.kind === 'hymn'
    ? t('present.notes.chooser.notHymn', { defaultValue: 'Not a hymn' })
    : t('present.notes.chooser.notReference', { defaultValue: 'Not a reference' });

  const footer = (
    <>
      {target.mode === 'edit' && (
        <button
          type="button"
          class="pz-item-dialog__unlink"
          onClick={() => { notesStore.unlinkItem(target.itemId); finish(); }}
        >
          {unlinkLabel}
        </button>
      )}
      <button type="button" class="kth-btn" onClick={finish}>{t('present.item.cancel', { defaultValue: 'Cancel' })}</button>
      <button type="button" class="kth-btn" disabled={!out} onClick={secondary.run}>{secondary.label}</button>
      <button type="button" class="kth-btn kth-btn--primary" disabled={!out} onClick={primary.run}>{primary.label}</button>
    </>
  );

  // Edit mode renders no Tabs, so the panel has no tab to be labelled by.
  const panelProps = target.mode === 'edit' ? {} : tabPanelProps(ID_PREFIX, kind);
  return (
    <Dialog open onClose={finish} size="lg" title={title} footer={footer} className="pz-item-dialog">
      {target.mode !== 'edit' && (
        <Tabs
          tabs={tabs}
          value={kind}
          onChange={choose}
          label={String(t('present.item.kindLabel', { defaultValue: 'Kind of item' }))}
          idPrefix={ID_PREFIX}
        />
      )}
      <div {...panelProps} class="pz-item-dialog__panel">
        {kind === 'passage' && (
          <PassagePanel key="passage" seed={seedItem?.kind === 'passage' ? (seedItem as PresentPassageItem) : undefined} query={seedQuery} onChange={setOut} />
        )}
        {kind === 'hymn' && (
          <HymnPanel key="hymn" seed={seedItem?.kind === 'hymn' ? (seedItem as PresentHymnItem) : undefined} query={seedQuery} onChange={setOut} />
        )}
        {kind === 'quote' && (
          <QuotePanel key="quote" seed={seedItem?.kind === 'quote' ? (seedItem as PresentQuoteItem) : undefined} query={seedQuery} onChange={setOut} />
        )}
      </div>
    </Dialog>
  );
}

export { KINDS as ITEM_KINDS };
