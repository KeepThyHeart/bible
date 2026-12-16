import { useTranslation } from 'react-i18next';
import { useStore } from '../../../../hooks/useStore';
import { shownStore } from '../../stores/shownStore';
import { presenterShow } from '../presenterSink';
import './HistoryList.css';

/** Everything shown so far (newest first); a click shows it again. */
export function HistoryList() {
  const { t } = useTranslation();
  const items = useStore(shownStore, () => shownStore.items);
  if (!items.length) return null;
  const heading = t('present.history.heading', { defaultValue: 'History' });
  return (
    <section class="pz-history" aria-label={heading}>
      <div class="pz-history__head">
        <span class="pz-history__title">{heading}</span>
        <button type="button" class="pz-btn" onClick={() => shownStore.clear()}
          aria-label={t('present.history.clearAria', { defaultValue: 'Clear the history' })}>
          {t('present.history.clear', { defaultValue: 'Clear' })}
        </button>
      </div>
      <ul class="pz-history__list">
        {items.map((entry) => (
          <li key={entry.id}>
            <button type="button" class="pz-history__item" title={entry.label}
              aria-label={t('present.history.showAria', { defaultValue: 'Show {label} again', label: entry.label })}
              onClick={() => { void presenterShow(entry.item, entry.index ?? (entry.item.kind === 'passage' ? entry.item.verseStart : undefined)); }}>
              {entry.label}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
