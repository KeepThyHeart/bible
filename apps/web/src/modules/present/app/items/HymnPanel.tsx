import { useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '../../../../utils/apiUrl';
import type { HymnDetail, HymnSummary } from '../../lib/hymns';
import { searchHymns } from '../../lib/command/searchProviders';
import type { PresentHymnItem } from '../../lib/protocol';
import { buildVerseOrder } from '../notes/verseOrder';
import type { PanelOutput } from './types';

const DEBOUNCE_MS = 180;

/** Each section's text, once, in order: the detail carries slides, and a section may span several or repeat. */
function sectionTexts(detail: HymnDetail | null): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let last = '';
  for (const slide of detail?.slides ?? []) {
    if (slide.token === last) { out.get(slide.token)?.push(...slide.lines); continue; }
    last = slide.token;
    if (!out.has(slide.token)) out.set(slide.token, [...slide.lines]);
  }
  return out;
}

/** Search a hymn, tick the verses to sing (and a refrain after each), see the resulting order. */
export function HymnPanel(props: { seed?: PresentHymnItem; query?: string; onChange(out: PanelOutput | null): void }) {
  const { t } = useTranslation();
  const { seed } = props;
  const [query, setQuery] = useState(props.query ?? '');
  const [results, setResults] = useState<HymnSummary[]>([]);
  const [hymnId, setHymnId] = useState<string | undefined>(seed?.hymnId);
  const [picked, setPicked] = useState<HymnSummary | undefined>();
  const [detail, setDetail] = useState<HymnDetail | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [refrain, setRefrain] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());

  const chosen: HymnSummary | undefined = picked ?? (detail && detail.id === hymnId ? detail : undefined);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      searchHymns(query)
        .then((hymns) => { if (!cancelled) setResults(hymns); })
        .catch(() => { if (!cancelled) setResults([]); });
    }, query ? DEBOUNCE_MS : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  useEffect(() => {
    if (!hymnId) { setDetail(null); return; }
    let cancelled = false;
    fetch(`${API_BASE}/api/hymns/${encodeURIComponent(hymnId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((d: HymnDetail) => { if (!cancelled) setDetail(d); })
      .catch(() => { if (!cancelled) setDetail(null); });
    return () => { cancelled = true; };
  }, [hymnId]);

  // Seed the toggles when a hymn becomes known (from the existing item's order when it is the same hymn).
  const knownId = chosen?.id;
  const knownCount = chosen?.verseCount ?? 0;
  useEffect(() => {
    if (!knownId) return;
    const order = seed && seed.hymnId === knownId ? seed.verseOrder : undefined;
    const verses = order ? order.filter((tok) => /^\d+$/.test(tok)).map(Number) : [];
    setSelected(verses.length ? [...new Set(verses)] : Array.from({ length: knownCount }, (_, i) => i + 1));
    setRefrain(order ? order.includes('R') : !!chosen?.hasRefrain);
    setOpen(new Set());
  }, [knownId, knownCount]);

  const texts = useMemo(() => sectionTexts(detail && detail.id === knownId ? detail : null), [detail, knownId]);

  // All verses with the refrain off would give `undefined` (the hymn's own order, often with its refrain),
  // so for a hymn that has a refrain spell the plain order out: what the preview shows is what is used.
  const plain = [...selected].sort((a, b) => a - b).map(String);
  const order = chosen && selected.length > 0
    ? buildVerseOrder(chosen.verseCount, chosen.hasRefrain, selected, refrain) ?? (chosen.hasRefrain ? plain : undefined)
    : undefined;
  const orderPreview = chosen ? (order ?? plain).join(' ') : '';

  useEffect(() => {
    if (!chosen || selected.length === 0) { props.onChange(null); return; }
    const item: PresentHymnItem = { kind: 'hymn', hymnId: chosen.id, ...(order ? { verseOrder: order } : {}) };
    props.onChange({ item, index: 0, label: chosen.title });
  }, [chosen?.id, selected, refrain]);

  const toggle = (n: number) => setSelected((cur) => (cur.includes(n) ? cur.filter((v) => v !== n) : [...cur, n]));
  const toggleOpen = (n: number) => setOpen((cur) => {
    const next = new Set(cur);
    if (!next.delete(n)) next.add(n);
    return next;
  });
  const choose = (h: HymnSummary) => { setPicked(h); setHymnId(h.id); };

  const refrainLines = texts.get('R');

  return (
    <div class="pz-item-dialog__hymn">
      <div class="pz-item-dialog__hymn-search">
        <input
          type="search"
          value={query}
          autoFocus
          placeholder={String(t('present.hymnSearchPlaceholder'))}
          aria-label={String(t('present.hymnSearchPlaceholder'))}
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
        />
        <ul class="pz-item-dialog__results" aria-label={String(t('present.item.hymnResults', { defaultValue: 'Hymns' }))}>
          {results.slice(0, 30).map((h) => (
            <li key={h.id}>
              <button
                type="button"
                class={`pz-item-dialog__hymn-row${chosen?.id === h.id ? ' is-chosen' : ''}`}
                aria-pressed={chosen?.id === h.id}
                onClick={() => choose(h)}
              >
                <span class="pz-item-dialog__hymn-title">{h.title}</span>
                <span class="pz-item-dialog__hymn-first">{h.firstLine}</span>
                {h.hymnals.length > 0 && <span class="pz-item-dialog__hymn-num">{h.hymnals.map((r) => r.number).join(', ')}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div class="pz-item-dialog__hymn-detail">
        {!chosen && <p class="pz-item-dialog__hint">{t('present.item.pickHymn', { defaultValue: 'Pick a hymn to choose its verses.' })}</p>}
        {chosen && (
          <>
            <h3 class="pz-item-dialog__hymn-name">{chosen.title}</h3>
            <ul class="pz-item-dialog__verses">
              {Array.from({ length: chosen.verseCount }, (_, i) => i + 1).map((n) => {
                const lines = texts.get(String(n));
                const expanded = open.has(n);
                const id = `pz-item-verse-${n}`;
                return (
                  <li key={n} class="pz-item-dialog__verse">
                    <div class="pz-item-dialog__verse-head">
                      <label>
                        <input type="checkbox" checked={selected.includes(n)} onChange={() => toggle(n)} />
                        <span class="pz-item-dialog__verse-n">{t('present.item.verse', { defaultValue: 'Verse {n}', n })}</span>
                        {!expanded && lines?.[0] && <span class="pz-item-dialog__verse-first">{lines[0]}</span>}
                      </label>
                      <button
                        type="button"
                        class="pz-item-dialog__view"
                        aria-expanded={expanded}
                        aria-controls={id}
                        onClick={() => toggleOpen(n)}
                      >
                        {t('present.item.view', { defaultValue: 'View' })}
                      </button>
                    </div>
                    {expanded && <pre id={id} class="pz-item-dialog__verse-text">{(lines ?? []).join('\n')}</pre>}
                  </li>
                );
              })}
            </ul>
            {chosen.hasRefrain && (
              <div class="pz-item-dialog__refrain">
                <label>
                  <input type="checkbox" checked={refrain} onChange={(e) => setRefrain((e.target as HTMLInputElement).checked)} />
                  {t('present.notes.chooser.refrainAfterEach', { defaultValue: 'Refrain after each verse' })}
                </label>
                {refrainLines && <pre class="pz-item-dialog__verse-text">{refrainLines.join('\n')}</pre>}
              </div>
            )}
            <p class="pz-item-dialog__order" aria-live="polite">
              {t('present.item.order', { defaultValue: 'Order:' })} <strong>{orderPreview || '-'}</strong>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
