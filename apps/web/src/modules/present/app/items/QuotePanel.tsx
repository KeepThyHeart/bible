import { useEffect, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { PresentQuoteItem } from '../../lib/protocol';
import { notesStore } from '../notes/notesStore';
import type { PanelOutput } from './types';

/** Someone else's words, set apart on the wall: text plus attribution (as `PresentQuote` builds them). */
export function QuotePanel(props: { seed?: PresentQuoteItem; query?: string; onChange(out: PanelOutput | null): void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(props.seed?.text ?? props.query ?? '');
  const [attribution, setAttribution] = useState(props.seed?.attribution ?? '');

  useEffect(() => {
    const trimmed = text.trim();
    if (!trimmed) { props.onChange(null); return; }
    const item: PresentQuoteItem = { kind: 'quote', text: trimmed };
    if (attribution.trim()) item.attribution = attribution.trim();
    props.onChange({ item, index: 0, label: notesStore.labelFor(item) });
  }, [text, attribution]);

  return (
    <div class="pz-item-dialog__quote">
      <label class="pz-field">
        <span>{t('present.item.quoteText', { defaultValue: 'Quote' })}</span>
        <textarea
          class="pz-item-dialog__textarea"
          rows={4}
          value={text}
          placeholder={String(t('present.quoteTextPlaceholder', { defaultValue: 'The words to show' }))}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        />
      </label>
      <label class="pz-field">
        <span>{t('present.item.quoteAttribution', { defaultValue: 'Attribution' })}</span>
        <input
          type="text"
          value={attribution}
          placeholder={String(t('present.quoteAttributionPlaceholder', { defaultValue: 'Who said it (optional)' }))}
          onInput={(e) => setAttribution((e.target as HTMLInputElement).value)}
        />
      </label>
    </div>
  );
}
