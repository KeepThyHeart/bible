import { GeoMap, type Metric } from './GeoMap';
import { ExportButton } from './ExportButton';
import { fmtNum, pct } from '../format';
import type { GeoResponse, GeoRow } from '../types';

export interface GeoPath { country?: { code: string; name: string }; region?: string }

const tagText = (r: GeoRow, level: GeoResponse['level']): string =>
  r.tag === 'redacted' ? 'Redacted' : r.tag === 'unknown' ? 'Unknown' : r.tag === 'not-recorded' ? (level === 'world' ? 'Country only' : 'Not recorded') : '';

export const tagTitle = (r: GeoRow, level: GeoResponse['level'], k: number): string =>
  r.tag === 'redacted' ? `Places with fewer than ${k} visitors a day are folded into this bucket before anything is stored.`
  : r.tag === 'unknown' ? 'The GeoIP data had no location for these visitors.'
  : r.tag === 'not-recorded' ? (level === 'world' ? 'Restricted country: region and city are never recorded.' : 'Restricted country: only the country is ever collected.')
  : '';

export function GeoSection({ geo, path, metric, k, note, loading, onMetric, onPick, onCrumb }: {
  geo: GeoResponse | null;
  path: GeoPath;
  metric: Metric;
  k: number;
  /** Message shown for a restricted country the operator clicked. */
  note: string | null;
  loading: boolean;
  onMetric: (m: Metric) => void;
  onPick: (r: GeoRow) => void;
  onCrumb: (to: 'world' | 'country') => void;
}) {
  const level = geo?.level ?? (path.region ? 'region' : path.country ? 'country' : 'world');
  const rows = geo?.rows ?? [];
  const val = (r: GeoRow) => (metric === 'views' ? r.views : r.visitors);
  const total = rows.reduce((a, r) => a + val(r), 0);
  const placeHeader = level === 'world' ? 'Country' : level === 'country' ? 'State' : 'City';
  const metricHeader = metric === 'views' ? 'Page views' : 'Visitors';
  const isUs = path.country?.code === 'US';
  const showNote = note ?? (geo?.restricted ? `${geo.country?.name ?? 'This country'} is a restricted country: only the country total is ever recorded, so there is nothing to drill into.` : null);

  const crumbs: Array<{ label: string; go?: () => void }> = [{ label: 'World', go: path.country ? () => onCrumb('world') : undefined }];
  if (path.country) crumbs.push({ label: path.country.name, go: path.region ? () => onCrumb('country') : undefined });
  if (path.region) crumbs.push({ label: path.region });

  const caption =
    level === 'world' ? 'Countries shaded by ' + (metric === 'views' ? 'page views' : 'visitors') + '. Click a country to drill down.'
    : level === 'country' ? (isUs ? 'States shaded by ' + (metric === 'views' ? 'page views' : 'visitors') + '. Click a state for its cities.' : 'Region shapes are available for the United States.')
    : 'City markers at the GeoIP city centre (rounded). Cities under ' + k + ' visitors a day are folded into Redacted.';

  return (
    <section class="card geo" aria-labelledby="geo-h">
      <div class="row between wrap gap8">
        <div class="col gap4">
          <h2 id="geo-h">Where visitors are</h2>
          <nav aria-label="Drill-down" class="crumbs">
            {crumbs.map((c, i) => (
              <span key={i} class="crumb">
                {c.go ? <button type="button" class="linkbtn underline" onClick={c.go}>{c.label}</button> : <strong aria-current="location">{c.label}</strong>}
                {i < crumbs.length - 1 && <span class="sep" aria-hidden="true">›</span>}
              </span>
            ))}
          </nav>
        </div>
        <div class="row gap8 center muted small">
          <label for="map-metric">Metric</label>
          <select id="map-metric" aria-label="Map metric" value={metric} onChange={(e) => onMetric((e.currentTarget as HTMLSelectElement).value as Metric)}>
            <option value="visitors">Visitors</option>
            <option value="views">Page views</option>
          </select>
          <ExportButton
            name={`places-${(path.country?.code ?? 'world').toLowerCase()}${path.region ? '-' + path.region.toLowerCase().replace(/\W+/g, '-') : ''}`}
            header={[placeHeader, 'Visitors', 'Page views', 'Share', 'Note']}
            rows={rows.map((r) => [r.name, r.visitors, r.views, pct(val(r), total), tagText(r, level)])}
          />
        </div>
      </div>

      <div class="geo-body">
        <div class="geo-left">
          <div class="mapbox" aria-busy={loading}>
            <div class="small muted">{caption}</div>
            {geo ? (
              <GeoMap level={level} countryCode={path.country?.code} region={path.region} rows={rows} markers={geo.markers} metric={metric} onPick={onPick} />
            ) : (
              <div class="map placeholder">Loading…</div>
            )}
            <div class="legend small muted" aria-label="Legend">
              <span>Fewer</span>
              {[0, 1, 2, 3, 4].map((i) => <span key={i} class={`sw s${i}`} />)}
              <span>More</span>
              <span class="sw hatch" /><span>Country only (restricted)</span>
            </div>
          </div>
          {showNote && <div role="status" class="notice">{showNote}</div>}
        </div>

        <div class="geo-right">
          <div class="geo-head"><span>{placeHeader}</span><span class="num">{metricHeader}</span><span>Share</span></div>
          {rows.map((r, i) => {
            const clickable = r.drill || r.tag === 'not-recorded' && !!r.code;
            const tag = tagText(r, level);
            const title = tagTitle(r, level, k) || (r.drill ? `Drill down into ${r.name}` : r.name);
            return (
              <button key={`${r.name}-${i}`} type="button" class={`geo-row${clickable ? ' click' : ''}`} disabled={!clickable} title={title} onClick={() => onPick(r)}>
                <span class="name">
                  <span class="ell">{r.name}</span>
                  {tag && <span class={`tag ${r.tag}`} title={title}>{tag}</span>}
                  {r.drill && <span class="sep" aria-hidden="true">›</span>}
                </span>
                <span class="num">{fmtNum(val(r))}</span>
                <span class="share">
                  <span class="meter"><span class={r.tag ? 'fill muted' : 'fill'} style={{ width: `${total ? Math.round((val(r) / total) * 100) : 0}%` }} /></span>
                  <span class="small muted pctn">{pct(val(r), total)}</span>
                </span>
              </button>
            );
          })}
          {geo && rows.length === 0 && <div class="small muted pad">No data for this range.</div>}
          <dl class="defs">
            <dt>Redacted</dt><dd>Places with fewer than {k} visitors a day, folded up for privacy. Never stored.</dd>
            <dt>Unknown</dt><dd>The GeoIP data had no location.</dd>
            <dt>Not recorded</dt><dd>Restricted country: only the country is ever collected.</dd>
          </dl>
        </div>
      </div>
    </section>
  );
}
