import { useTranslation } from 'react-i18next';
import { itemDialogStore } from '../items/itemDialogStore';
import type { ItemKind } from '../items/types';

/**
 * Verse / Hymn / Quote across the full width. Each opens the shared item dialog for display; what it
 * shows is adopted into the plan by the phone layout's history watcher.
 */
export function PhoneAddRow() {
  const { t } = useTranslation();
  const button = (kind: ItemKind, icon: string, label: string) => (
    <button
      type="button"
      class="pzp-add"
      aria-haspopup="dialog"
      onClick={() => itemDialogStore.open({ mode: 'new', destination: 'display', kind })}
    >
      <i class={`fa-solid ${icon}`} aria-hidden="true" />
      {label}
    </button>
  );
  return (
    <div class="pzp-addrow">
      {button('passage', 'fa-book-bible', t('present.control.verse'))}
      {button('hymn', 'fa-music', t('present.control.hymn'))}
      {button('quote', 'fa-quote-left', t('present.control.quote'))}
    </div>
  );
}
