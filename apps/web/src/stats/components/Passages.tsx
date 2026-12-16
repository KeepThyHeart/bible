import { ExportButton } from './ExportButton';
import { shadeIndex } from './GeoMap';
import { BOOK_ABBR, BOOK_NAMES, chapterLabel } from '../books';
import { delta, fmtNum } from '../format';
import type { BreakdownResponse } from '../types';

export function Passages({ data, countries, country, compare, onCountry }: {
  data: BreakdownResponse | null;
  countries: Array<{ code: string; name: string }>;
  country: string;
  compare: boolean;
  onCountry: (code: string) => void;
}) {
  const top = data?.chapters.top ?? [];
  const byBook = data?.chapters.byBook ?? [];
  const max = Math.max(0, ...byBook);
  return (
    <section class="card passages" aria-labelledby="pass-h">
      <div class="row between wrap gap8 baseline">
        <h2 id="pass-h">Passages read</h2>
        <div class="row gap8 center muted small wrap">
          <span>Site-wide or by country only</span>
          <select aria-label="Country filter for passages" value={country} onChange={(e) => onCountry((e.currentTarget as HTMLSelectElement).value)}>
            <option value="">All countries</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
          <ExportButton
            name={`top-chapters${country ? '-' + country.toLowerCase() : ''}`}
            header={['Rank', 'Chapter', 'Reads', 'Previous reads']}
            rows={top.map((t, i) => [i + 1, chapterLabel(t.book, t.chapter), t.reads, compare ? t.prev ?? '' : ''])}
          />
        </div>
      </div>
      <div class="small strong muted">Chapter reads by book</div>
      <div class="books" role="list">
        {BOOK_ABBR.map((abbr, i) => {
          const v = byBook[i] ?? 0;
          return (
            <div key={abbr} role="listitem" class={`book s${shadeIndex(v, max)}`} title={`${BOOK_NAMES[i]}: ${fmtNum(v)} reads`}>{abbr}</div>
          );
        })}
      </div>
      <div class="scrollx">
        <table>
          <thead>
            <tr><th class="rank">#</th><th>Chapter</th><th class="num">Reads</th><th class="num">Change</th></tr>
          </thead>
          <tbody>
            {top.map((t, i) => {
              const d = compare ? delta(t.reads, t.prev) : null;
              return (
                <tr key={`${t.book}.${t.chapter}`}>
                  <td class="muted">{i + 1}</td>
                  <td>{chapterLabel(t.book, t.chapter)}</td>
                  <td class="num">{fmtNum(t.reads)}</td>
                  <td class={`num small ${d?.dir ?? ''}`}>{d?.text ?? ''}</td>
                </tr>
              );
            })}
            {data && top.length === 0 && <tr><td colSpan={4} class="muted">No chapter reads recorded for this range.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
