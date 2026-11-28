import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../../../hooks/useStore';
import { API_BASE } from '../../../../utils/apiUrl';
import { moduleStore } from '../../../../stores/moduleStore';
import { settingsStore } from '../../../../stores/settingsStore';
import { parseCommand, type CommandContext } from '../../lib/command/command';
import { buildCommandContext } from '../../lib/command/commandContext';
import type { PresentPassageItem } from '../../lib/protocol';
import { tokenizeVerse } from '../../lib/tokenize';
import type { PanelOutput } from './types';

/** Verses of context shown on each side of the range unless "View whole chapter" is on. */
const CONTEXT = 2;

interface ChapterVerse { verse: number; text: string }
interface Loc { book: number; chapter: number; verseStart?: number; verseEnd?: number; module?: string }

/** Plain text of a verse: the tokenizer already strips the markup, so no HTML is ever injected. */
function plainText(html: string): string {
  return tokenizeVerse(html).map((w) => w.displayText + (w.hasTrailingSpace ? ' ' : '')).join('').trim();
}

/** "John 3:16-18": the app's own reference formatting, with a plain hyphen so the box parses it back. */
function refText(ctx: CommandContext, loc: Loc): string {
  const base = ctx.formatRef(loc.book, loc.chapter, loc.verseStart);
  return loc.verseStart !== undefined && loc.verseEnd !== undefined && loc.verseEnd !== loc.verseStart ? `${base}-${loc.verseEnd}` : base;
}

/**
 * A passage: type a reference ("John 3:16-18", "Ps 23"), pick the translation, and see the chapter with
 * the range highlighted. Click a verse to start the range, Shift+click to end it. The reference box is the
 * single source of truth: clicking rewrites it, typing re-reads it.
 */
export function PassagePanel(props: { seed?: PresentPassageItem; query?: string; onChange(out: PanelOutput | null): void }) {
  const { t } = useTranslation();
  const { seed } = props;
  const bibles = useStore(moduleStore, () => moduleStore.getBibleModules());
  const [module, setModule] = useState(() => seed?.module ?? settingsStore.getDefaultBible());
  const ctx = useMemo(() => buildCommandContext({ defaultModule: module, modules: bibles.map((b) => b.abbreviation) }), [module, bibles.length]);
  const [text, setText] = useState(() => (seed ? refText(buildCommandContext({ defaultModule: seed.module }), seed) : props.query ?? ''));
  const [whole, setWhole] = useState(false);
  const [verses, setVerses] = useState<ChapterVerse[]>([]);
  const [failed, setFailed] = useState(false);

  // The last reference that parsed: a half-typed one keeps showing the previous chapter.
  const lastLoc = useRef<Loc | null>(seed ? { ...seed } : null);
  const cmd = parseCommand(text, ctx);
  if (cmd.type === 'passage') lastLoc.current = cmd;
  const loc = lastLoc.current;
  const valid = cmd.type === 'passage';

  // A translation named in the text ("john 3:16 esv") wins over the select.
  const named = cmd.type === 'passage' ? cmd.module : undefined;
  useEffect(() => { if (named && named !== module) setModule(named); }, [named]);

  const book = loc?.book;
  const chapter = loc?.chapter;
  useEffect(() => {
    if (book === undefined || chapter === undefined) { setVerses([]); return; }
    let cancelled = false;
    setFailed(false);
    fetch(`${API_BASE}/api/bible/${encodeURIComponent(module)}/${book}/${chapter}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { verses?: Array<{ verse: number; text_html: string }> }) => {
        if (cancelled) return;
        setVerses((body.verses ?? []).map((v) => ({ verse: v.verse, text: plainText(v.text_html) })));
      })
      .catch(() => { if (!cancelled) { setVerses([]); setFailed(true); } });
    return () => { cancelled = true; };
  }, [module, book, chapter]);

  const start = loc?.verseStart;
  const end = loc?.verseEnd !== undefined && start !== undefined && loc.verseEnd > start ? loc.verseEnd : start;

  useEffect(() => {
    if (!valid || !loc) { props.onChange(null); return; }
    const item: PresentPassageItem = { kind: 'passage', module, book: loc.book, chapter: loc.chapter };
    if (loc.verseStart !== undefined) {
      item.verseStart = loc.verseStart;
      if (loc.verseEnd !== undefined && loc.verseEnd > loc.verseStart) item.verseEnd = loc.verseEnd;
    }
    props.onChange({ item, index: loc.verseStart ?? 0, label: refText(ctx, loc) });
  }, [text, module, valid]);

  const click = (n: number, shift: boolean) => {
    if (!loc) return;
    let next: Loc;
    if (shift && start !== undefined) next = n >= start ? { ...loc, verseStart: start, verseEnd: n } : { ...loc, verseStart: n, verseEnd: start };
    else next = { ...loc, verseStart: n, verseEnd: undefined };
    setText(refText(ctx, next));
  };

  const shown = whole || start === undefined || end === undefined
    ? verses
    : verses.filter((v) => v.verse >= start - CONTEXT && v.verse <= end + CONTEXT);

  return (
    <div class="pz-item-dialog__passage">
      <div class="pz-item-dialog__passage-head">
        <label class="pz-field pz-item-dialog__grow">
          <span>{t('present.item.reference', { defaultValue: 'Reference' })}</span>
          <input
            type="text"
            value={text}
            autoFocus
            aria-invalid={text.trim() !== '' && !valid}
            placeholder={String(t('present.item.referencePlaceholder', { defaultValue: 'John 3:16-18' }))}
            onInput={(e) => setText((e.target as HTMLInputElement).value)}
          />
        </label>
        <label class="pz-field">
          <span>{t('present.control.translation')}</span>
          <select value={module} onChange={(e) => setModule((e.target as HTMLSelectElement).value)}>
            {!bibles.some((b) => b.abbreviation === module) && <option value={module}>{module}</option>}
            {bibles.map((b) => <option key={b.abbreviation} value={b.abbreviation}>{b.abbreviation}</option>)}
          </select>
        </label>
      </div>
      {text.trim() !== '' && !valid && (
        <p class="pz-item-dialog__hint">{t('present.item.referenceUnknown', { defaultValue: 'Not a Bible reference yet. Try "John 3:16-18".' })}</p>
      )}
      <label class="pz-item-dialog__whole">
        <input type="checkbox" checked={whole} onChange={(e) => setWhole((e.target as HTMLInputElement).checked)} />
        {t('present.item.viewWholeChapter', { defaultValue: 'View whole chapter' })}
      </label>
      <p class="pz-item-dialog__hint">{t('present.item.rangeHint', { defaultValue: 'Click a verse to start; Shift+click to end the range.' })}</p>
      {failed && <p class="pz-item-dialog__hint" role="alert">{t('present.item.chapterFailed', { defaultValue: 'Could not load this chapter.' })}</p>}
      <ol class="pz-item-dialog__chapter" aria-label={String(t('present.item.chapterVerses', { defaultValue: 'Verses' }))}>
        {shown.map((v) => {
          const inRange = start !== undefined && end !== undefined && v.verse >= start && v.verse <= end;
          return (
            <li key={v.verse}>
              <button
                type="button"
                class={`pz-item-dialog__verse-btn${inRange ? ' is-in-range' : ''}`}
                aria-pressed={inRange}
                onClick={(e) => click(v.verse, (e as MouseEvent).shiftKey)}
              >
                <sup>{v.verse}</sup> {v.text}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
