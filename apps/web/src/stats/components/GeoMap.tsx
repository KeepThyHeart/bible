import { useMemo, useState } from 'preact/hooks';
import { geoAlbersUsa, geoEqualEarth, geoPath, type GeoProjection } from 'd3-geo';
import { feature } from 'topojson-client';
// Bundled into this page only: no tiles, no CDN.
import worldTopo from 'world-atlas/countries-110m.json';
import usTopo from 'us-atlas/states-10m.json';
import { featureIso2 } from '../isoNumeric';
import { fmtNum } from '../format';
import type { GeoMarker, GeoRow } from '../types';

interface Shape { type: 'Feature'; id?: string | number; properties: { name?: string }; geometry: any }

const W = 640;
const H = 340;

const WORLD: Shape[] = (feature(worldTopo as any, (worldTopo as any).objects.countries) as any).features
  .filter((f: Shape) => String(f.id) !== '010'); // no Antarctica: it eats a third of the map
const US_STATES: Shape[] = (feature(usTopo as any, (usTopo as any).objects.states) as any).features;

export type Metric = 'visitors' | 'views';

export interface GeoMapProps {
  level: 'world' | 'country' | 'region';
  /** ISO2 of the selected country (country and region level). */
  countryCode?: string;
  region?: string;
  rows: GeoRow[];
  markers?: GeoMarker[];
  metric: Metric;
  onPick: (row: GeoRow) => void;
}

/** Index 0..4 of the sequential scale for `v` against `max`. */
export function shadeIndex(v: number, max: number): number {
  if (max <= 0 || v <= 0) return 0;
  return Math.min(4, Math.floor((v / max) * 4.999));
}

/** Choropleth (world / US states), country outline, or region outline with city markers. */
export function GeoMap({ level, countryCode, region, rows, markers, metric, onPick }: GeoMapProps) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const val = (r: GeoRow) => (metric === 'views' ? r.views : r.visitors);
  const max = Math.max(0, ...rows.filter((r) => !r.tag).map(val));

  const byCode = useMemo(() => new Map(rows.filter((r) => r.code).map((r) => [r.code!, r])), [rows]);
  const byName = useMemo(() => new Map(rows.map((r) => [r.name, r])), [rows]);

  const scene = useMemo(() => {
    let shapes: Shape[] = [];
    let projection: GeoProjection;
    let kind: 'world' | 'us-states' | 'outline' | 'region';
    if (level === 'world') {
      shapes = WORLD;
      projection = geoEqualEarth();
      kind = 'world';
    } else if (countryCode === 'US' && level === 'country') {
      shapes = US_STATES;
      projection = geoAlbersUsa();
      kind = 'us-states';
    } else if (countryCode === 'US') {
      shapes = US_STATES.filter((s) => s.properties.name === region);
      projection = geoAlbersUsa();
      kind = 'region';
    } else {
      shapes = WORLD.filter((s) => featureIso2(s.id, s.properties.name) === countryCode);
      projection = geoEqualEarth();
      kind = level === 'region' ? 'region' : 'outline';
    }
    if (shapes.length > 0) projection.fitSize([W, H], { type: 'FeatureCollection', features: shapes } as any);
    const path = geoPath(projection);
    return { kind, projection, shapes: shapes.map((s) => ({ s, d: path(s as any) ?? '' })) };
  }, [level, countryCode, region]);

  const move = (text: string) => (e: MouseEvent) => {
    const box = (e.currentTarget as Element).closest('.map')?.getBoundingClientRect();
    setTip({ x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0), text });
  };

  const rowFor = (s: Shape): GeoRow | undefined => {
    if (scene.kind === 'world') {
      const iso = featureIso2(s.id, s.properties.name);
      return iso ? byCode.get(iso) : undefined;
    }
    if (scene.kind === 'us-states') return s.properties.name ? byName.get(s.properties.name) : undefined;
    return undefined;
  };

  const maxMarker = Math.max(1, ...(markers ?? []).map((m) => m.visitors));
  const metricLabel = metric === 'views' ? 'page views' : 'visitors';

  return (
    <div class="map" data-kind={scene.kind}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Map of visitors" onMouseLeave={() => setTip(null)}>
        <defs>
          <pattern id="stats-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="7" class="hatch-bg" />
            <line x1="0" y1="0" x2="0" y2="7" class="hatch-line" />
          </pattern>
        </defs>
        {scene.shapes.map(({ s, d }, i) => {
          const row = rowFor(s);
          const restricted = row?.tag === 'not-recorded' || (scene.kind === 'outline' && rows.some((r) => r.tag === 'not-recorded'));
          const drill = !!row && row.drill && !restricted;
          const cls = restricted ? 'shape restricted' : row && !row.tag ? `shape s${shadeIndex(val(row), max)}` : scene.kind === 'world' || scene.kind === 'us-states' ? 'shape nodata' : 'shape outline';
          const name = row?.name ?? s.properties.name ?? '';
          const text = row
            ? `${name}: ${restricted ? 'country only · ' : ''}${fmtNum(val(row))} ${metricLabel}`
            : scene.kind === 'world' || scene.kind === 'us-states' ? `${name}: no data` : name;
          return (
            <path
              key={i}
              d={d}
              class={`${cls}${drill ? ' drillable' : ''}`}
              data-iso={scene.kind === 'world' ? featureIso2(s.id, s.properties.name) : undefined}
              onMouseMove={move(text)}
              onClick={() => { if (row && (drill || restricted)) onPick(row); }}
            />
          );
        })}
        {scene.kind === 'region' && (markers ?? []).map((m) => {
          const p = scene.projection([m.lon, m.lat]);
          if (!p) return null;
          const r = 4 + 10 * Math.sqrt(m.visitors / maxMarker);
          return (
            <circle
              key={m.name}
              class="marker"
              cx={p[0]}
              cy={p[1]}
              r={r}
              onMouseMove={move(`${m.name}: ${fmtNum(m.visitors)} visitors`)}
            >
              <title>{`${m.name}: ${fmtNum(m.visitors)} visitors`}</title>
            </circle>
          );
        })}
      </svg>
      {/* rtl-physical: tooltip placed at the mouse x/y in pixels */}
      {tip && <div class="maptip" style={{ left: `${tip.x + 12}px`, top: `${tip.y + 12}px` }} role="tooltip">{tip.text}</div>}
    </div>
  );
}
