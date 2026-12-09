import { useState } from 'preact/hooks';
import { niceTicks } from '../ticks';
import { fmtNum } from '../format';

export interface BarPoint {
  /** Short x label, e.g. "Oct 30". */
  label: string;
  /** Tooltip heading, e.g. "Sat, Oct 30, 2026". */
  title: string;
  value: number;
  prev?: number;
}

/**
 * Time-series bar chart: numeric y-axis (round ticks from 0), light gridlines, a dashed previous-period
 * line and a hover/focus tooltip with the exact counts.
 */
export function BarChart({ points, unit, showPrev, height = 180 }: {
  points: BarPoint[];
  unit: string;
  showPrev: boolean;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const n = points.length;
  const withPrev = showPrev && points.some((p) => p.prev !== undefined);
  const maxVal = Math.max(0, ...points.map((p) => p.value), ...(withPrev ? points.map((p) => p.prev ?? 0) : []));
  const ticks = niceTicks(maxVal, 4);
  const top = ticks[ticks.length - 1];
  const xIdx = n === 0 ? [] : [...new Set([0, 1, 2, 3, 4].map((j) => Math.round((j * (n - 1)) / 4)))];
  const hp = hover !== null ? points[hover] : undefined;
  const prevPath = withPrev
    ? points.map((p, i) => `${i === 0 ? 'M' : 'L'}${((i + 0.5) / n) * 100},${100 - ((p.prev ?? 0) / top) * 100}`).join(' ')
    : '';

  return (
    <div class="chart">
      <div class="chart-body">
        <div class="yaxis" aria-hidden="true" style={{ height: `${height}px` }}>
          {[...ticks].reverse().map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{fmtNum(t)}</span>)}
        </div>
        <div class="plot" style={{ height: `${height}px` }} onMouseLeave={() => setHover(null)}>
          {ticks.slice(1).map((t) => <div key={t} class="grid" style={{ bottom: `${(t / top) * 100}%` }} />)}
          <div class="bars">
            {points.map((p, i) => (
              <div
                key={i}
                class={`cbar${hover === i ? ' on' : ''}`}
                tabIndex={0}
                role="img"
                aria-label={`${p.title}: ${fmtNum(p.value)} ${unit}${withPrev && p.prev !== undefined ? `, previous period ${fmtNum(p.prev)}` : ''}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <div class="bar" style={{ height: `${(p.value / top) * 100}%` }} />
              </div>
            ))}
          </div>
          {withPrev && (
            <svg class="prevline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path d={prevPath} />
            </svg>
          )}
          {hp && hover !== null && (
            <div
              class="tip"
              role="tooltip"
              // rtl-physical: tooltip anchored to a chart x-position (bar index); the bars run left-to-right in data order
              style={{ left: `${((hover + 0.5) / n) * 100}%`, bottom: `${Math.min(92, (Math.max(hp.value, withPrev ? hp.prev ?? 0 : 0) / top) * 100 + 4)}%` }}
            >
              <strong>{hp.title}</strong>
              <span>{fmtNum(hp.value)} {unit}</span>
              {withPrev && hp.prev !== undefined && <span class="tip-prev">Previous period: {fmtNum(hp.prev)}</span>}
            </div>
          )}
        </div>
      </div>
      <div class="xaxis" aria-hidden="true">
        {xIdx.map((i) => <span key={i}>{points[i].label}</span>)}
      </div>
    </div>
  );
}
