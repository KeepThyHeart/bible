import { useEffect, useState } from 'preact/hooks';
import { BarChart, type BarPoint } from './components/BarChart';
import { ExportButton } from './components/ExportButton';
import { GeoSection, type GeoPath } from './components/GeoSection';
import type { Metric } from './components/GeoMap';
import { Login } from './components/Login';
import { Passages } from './components/Passages';
import { BarPanel, SetupSection, setupLabels } from './components/Panels';
import { useData } from './useData';
import {
  PRESETS, addDays, dayCount, delta, fmtLong, fmtNum, fmtRange, fmtShort, presetRange, type Preset,
} from './format';
import type { GeoRow, Session, StatsApi } from './types';

type Auth = { state: 'loading' } | { state: 'out' } | { state: 'in'; session: Session };

export function App({ api }: { api: StatsApi }) {
  const [auth, setAuth] = useState<Auth>({ state: 'loading' });

  useEffect(() => {
    let live = true;
    api.session().then(
      (s) => { if (live) setAuth(s ? { state: 'in', session: s } : { state: 'out' }); },
      () => { if (live) setAuth({ state: 'out' }); },
    );
    return () => { live = false; };
  }, [api]);

  if (auth.state === 'loading') return <div class="boot muted">Loading…</div>;
  if (auth.state === 'out') {
    return (
      <Login
        onLogin={async (token) => {
          const r = await api.login(token);
          if (r === 'ok') {
            const s = await api.session();
            setAuth(s ? { state: 'in', session: s } : { state: 'out' });
          }
          return r;
        }}
      />
    );
  }
  return (
    <Dashboard
      api={api}
      session={auth.session}
      onSignOut={async () => { await api.logout(); setAuth({ state: 'out' }); }}
      onAuthLost={() => setAuth({ state: 'out' })}
    />
  );
}

function Dashboard({ api, session, onSignOut, onAuthLost }: {
  api: StatsApi; session: Session; onSignOut: () => void; onAuthLost: () => void;
}) {
  const latest = session.latest ?? addDays(session.today, -1);
  const [preset, setPreset] = useState<Preset>('30d');
  const [custom, setCustom] = useState(() => presetRange('30d', latest));
  const [compare, setCompare] = useState(true);
  const [metric, setMetric] = useState<Metric>('visitors');
  const [path, setPath] = useState<GeoPath>({});
  const [note, setNote] = useState<string | null>(null);
  const [passCountry, setPassCountry] = useState('');

  const range = preset === 'custom' ? custom : presetRange(preset, latest);
  const valid = range.from <= range.to && dayCount(range.from, range.to) <= 400;
  const rk = `${range.from}|${range.to}|${compare ? 1 : 0}`;
  const q = { ...range, compare };
  const n = dayCount(range.from, range.to);

  const summary = useData(() => api.summary(q), rk, onAuthLost, valid);
  // The server clamps the range to the last closed day; show what it actually answered.
  const shown = summary.data?.range ?? range;
  const geo = useData(() => api.geo({ ...q, country: path.country?.code, region: path.region }), `${rk}|${path.country?.code ?? ''}|${path.region ?? ''}`, onAuthLost, valid);
  const worldGeo = useData(() => api.geo(q), rk, onAuthLost, valid && !!path.country);
  const site = useData(() => api.breakdown(q), rk, onAuthLost, valid);
  const passages = useData(() => api.breakdown({ ...q, country: passCountry }), `${rk}|${passCountry}`, onAuthLost, valid && !!passCountry);

  const worldRows = (path.country ? worldGeo.data : geo.data)?.rows ?? [];
  const countries = worldRows.filter((r) => r.code && r.tag === undefined).map((r) => ({ code: r.code!, name: r.name }));

  const drill = (r: GeoRow) => {
    if (r.tag === 'not-recorded') {
      setNote(`${r.name} is a restricted country: only the country total is ever recorded, so there is nothing to drill into.`);
      return;
    }
    if (!r.drill) return;
    setNote(null);
    if (!path.country && r.code) setPath({ country: { code: r.code, name: r.name } });
    else if (path.country && !path.region) setPath({ country: path.country, region: r.name });
  };
  const crumb = (to: 'world' | 'country') => {
    setNote(null);
    setPath(to === 'world' ? {} : { country: path.country });
  };

  const points: BarPoint[] = (summary.data?.series ?? []).map((p, i) => ({
    label: fmtShort(p.date),
    title: fmtLong(p.date),
    value: p.visitors,
    prev: summary.data?.prevSeries?.[i]?.visitors,
  }));
  const k = summary.data?.kpis;
  const pk = compare ? summary.data?.prevKpis : undefined;
  const kpis: Array<{ label: string; key: keyof NonNullable<typeof k>; value?: number; prev?: number }> = [
    { label: 'Unique visitors (sum of daily)', key: 'visitors' },
    { label: 'Page views', key: 'views' },
    { label: 'Chapters read', key: 'chapters' },
    { label: 'Searches', key: 'searches' },
  ].map((x) => ({ ...x, key: x.key as 'visitors', value: k?.[x.key as 'visitors'], prev: pk?.[x.key as 'visitors'] }));

  const sb = site.data;
  const err = summary.error ?? geo.error ?? site.error;

  return (
    <div class="dash">
      <header class="top">
        <div class="top-in">
          <div class="brand">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>
            <div>
              <h1>Usage stats</h1>
              <div class="small muted">{session.site} · operator view · aggregates only</div>
            </div>
          </div>
          <div role="group" aria-label="Date range" class="presets">
            {PRESETS.map(([id, label]) => (
              <button key={id} type="button" class={`pill${preset === id ? ' on' : ''}`} aria-pressed={preset === id} onClick={() => { setPreset(id); if (id === 'custom') setCustom(presetRange('30d', latest)); }}>{label}</button>
            ))}
          </div>
          <div class="row gap12 center wrap">
            {preset === 'custom' ? (
              <span class="row gap6 center small">
                <input type="date" aria-label="From date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: (e.currentTarget as HTMLInputElement).value || custom.from })} />
                <span aria-hidden="true">–</span>
                <input type="date" aria-label="To date" value={custom.to} min={custom.from} max={latest} onChange={(e) => setCustom({ ...custom, to: (e.currentTarget as HTMLInputElement).value || custom.to })} />
              </span>
            ) : (
              <span class="rangebox" data-testid="range-text">{fmtRange(shown.from, shown.to)}</span>
            )}
            <label class="row gap6 center small"><input type="checkbox" checked={compare} onChange={(e) => setCompare((e.currentTarget as HTMLInputElement).checked)} /> Compare to previous period</label>
            <button type="button" class="btn" onClick={onSignOut}>Sign out</button>
          </div>
        </div>
      </header>

      <main class="main">
        <div class="row gap8 center small muted">
          <span>All figures are daily totals. No IPs, visitor IDs or search text are stored.</span>
          <span data-testid="today-note">Today is not shown: figures appear after the day closes.</span>
        </div>
        {!valid && <div role="alert" class="error">Choose a range of at most 400 days, starting before it ends.</div>}
        {err && <div role="alert" class="error">{err}</div>}

        <section aria-label="Totals" class="kpis">
          {kpis.map((c) => {
            const d = compare && c.value !== undefined ? delta(c.value, c.prev) : null;
            return (
              <div class="card kpi" key={c.label}>
                <div class="small muted strong">{c.label}</div>
                <div class="kpi-v">{c.value === undefined ? '–' : fmtNum(c.value)}</div>
                {d && <div class={`small strong ${d.dir}`}>{d.text} vs previous {n === 1 ? 'day' : `${n} days`}</div>}
              </div>
            );
          })}
        </section>

        <section class="card" aria-labelledby="vis-h">
          <div class="row between wrap gap8 baseline">
            <h2 id="vis-h">Visitors per day <span class="small muted normal">(unique visitors; hover a bar for the exact count)</span></h2>
            <div class="row gap16 small muted center">
              <span class="row gap6 center"><span class="key-box" />This period</span>
              {compare && <span class="row gap6 center"><span class="key-dash" />Previous period</span>}
              <ExportButton
                name="visitors-per-day"
                header={['Date', 'Visitors', 'Page views', 'Previous period date', 'Previous visitors', 'Previous page views']}
                rows={(summary.data?.series ?? []).map((p, i) => {
                  const pp = summary.data?.prevSeries?.[i];
                  return [p.date, p.visitors, p.views, pp?.date ?? '', pp?.visitors ?? '', pp?.views ?? ''];
                })}
              />
            </div>
          </div>
          <BarChart points={points} unit="visitors" showPrev={compare} />
        </section>

        <GeoSection
          geo={geo.data}
          path={path}
          metric={metric}
          k={session.k}
          note={note}
          loading={geo.loading}
          onMetric={setMetric}
          onPick={drill}
          onCrumb={crumb}
        />

        <div class="split">
          <Passages data={passCountry ? passages.data : sb} countries={countries} country={passCountry} compare={compare} onCountry={setPassCountry} />
          <div class="col gap20 side">
            <BarPanel title="Searches by type" note="counts only, never the text" items={sb?.searches ?? []} file="searches-by-type" />
            <BarPanel title="Translations read" note="chapter reads" items={sb?.translations ?? []} file="translations-read" label={(x) => x} />
            <BarPanel title="Features used" note="opens" items={sb?.features ?? []} file="features-used" />
          </div>
        </div>

        <SetupSection
          groups={[
            { title: 'Device type', file: 'device-type', items: sb?.device ?? [], label: setupLabels.device },
            { title: 'App language', file: 'app-language', items: sb?.lang ?? [], label: setupLabels.lang },
            { title: 'Referring sites (domain only)', file: 'referring-sites', items: sb?.referrer ?? [], label: setupLabels.referrer },
          ]}
        />

        <footer class="foot small muted">
          <span>Counts are daily aggregates. Unique visitors use a salt that exists only in memory for one day, so they can't be traced back to an IP. Visitors who send Global Privacy Control or Do Not Track, or opt out, are not counted.</span>
          <span><a href="https://db-ip.com" rel="noopener noreferrer">IP Geolocation by DB-IP</a></span>
        </footer>
      </main>
    </div>
  );
}
