import { useLayoutEffect, useState } from 'react';
import type { Move } from './orderMoves';

/** Width (px) of the edge column the arrows live in (where the up and down buttons were). */
const COLUMN = 52;
/** How far an arrow sits from the outer edge of the list where it turns, and where its head stops. */
const BASE = 44;
const BULGE = 30;
const HEAD = 8;
const BADGE = 8;

interface Geo { width: number; rows: Array<{ top: number; height: number }>; rtl: boolean }

function measure(list: HTMLElement, row: (k: number) => HTMLElement | undefined, n: number): Geo {
  const rows: Geo['rows'] = [];
  for (let k = 0; k < n; k++) {
    const el = row(k);
    rows.push({ top: el?.offsetTop ?? 0, height: el?.offsetHeight ?? 0 });
  }
  return { width: list.clientWidth, rows, rtl: getComputedStyle(list).direction === 'rtl' };
}

export interface OrderArrowsProps {
  list: HTMLElement | null;
  /** The element of the card shown at a position. */
  row: (k: number) => HTMLElement | undefined;
  n: number;
  moves: Move[];
  sides: Array<0 | 1>;
}

/**
 * Curved arrows over the list, one for each move: from the card (or a bracket for a block) to the boundary where it belongs.
 * They run in the edge columns, never over text. Measured from the real layout and drawn again when it changes.
 */
export function OrderArrows({ list, row, n, moves, sides }: OrderArrowsProps) {
  const [geo, setGeo] = useState<Geo | null>(null);
  useLayoutEffect(() => {
    if (!list) return;
    const update = () => setGeo(measure(list, row, n));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(list);
    for (let k = 0; k < n; k++) { const el = row(k); if (el) ro.observe(el); }
    return () => ro.disconnect();
    // `row` reads a ref map: the rows themselves do not change after the check.
  }, [list, n, moves]);

  const ok = geo && geo.width > 0 && geo.rows.every((r) => r.height > 0);
  const h = geo && geo.rows.length ? geo.rows[n - 1]!.top + geo.rows[n - 1]!.height : 0;
  return (
    <svg className="kth-explore-q__arrows" aria-hidden="true" focusable="false" width={geo?.width ?? 0} height={h}>
      {ok && moves.map((m, i) => arrow(geo, m, sides[i]!, i))}
    </svg>
  );
}

function arrow(geo: Geo, m: Move, side: 0 | 1, key: number) {
  const { rows, width, rtl } = geo, n = rows.length;
  // Logical x (0 = start edge) to drawing x.
  const X = (x: number) => (rtl ? width - x : x);
  const inward = side === 0 ? 1 : -1;
  const base = side === 0 ? BASE : width - BASE;
  const top = rows[m.from]!.top, bottom = rows[m.from + m.len - 1]!.top + rows[m.from + m.len - 1]!.height;
  const ys = (b: number) => (b <= 0 ? rows[0]!.top - 3 : b >= n ? rows[n - 1]!.top + rows[n - 1]!.height + 3 : (rows[b - 1]!.top + rows[b - 1]!.height + rows[b]!.top) / 2);
  const y0 = (top + bottom) / 2, y1 = ys(m.tip);
  const up = y1 < y0 ? -1 : 1;
  // The head stops short of the text; the curve leaves the card's middle and comes back to the boundary.
  const x1 = base + inward * (COLUMN - BASE - 2);
  const bulge = base - inward * BULGE;
  const c = `M ${X(base)} ${y0} C ${X(bulge)} ${y0 + up * 6}, ${X(bulge)} ${y1 - up * 6}, ${X(x1 - inward * HEAD)} ${y1}`;
  const head = `${X(x1)},${y1} ${X(x1 - inward * HEAD)},${y1 - 5} ${X(x1 - inward * HEAD)},${y1 + 5}`;
  const bx = X(base);
  return (
    <g key={key} className="kth-explore-q__arrow-move">
      {m.len > 1 && <path className="kth-explore-q__arrow-bracket" d={`M ${X(x1)} ${top + 3} L ${bx} ${top + 3} L ${bx} ${bottom - 3} L ${X(x1)} ${bottom - 3}`} fill="none" />}
      <path className="kth-explore-q__arrow-line" d={c} fill="none" pathLength={1} />
      <circle className="kth-explore-q__arrow-dot" cx={bx} cy={y0} r={3} />
      <polygon className="kth-explore-q__arrow-head" points={head} />
      {m.sharing > 1 && (
        <g className="kth-explore-q__arrow-order" transform={`translate(${X(base - inward * 12)} ${y1})`}>
          <circle r={BADGE} />
          <text textAnchor="middle" dominantBaseline="central">{m.order}</text>
        </g>
      )}
    </g>
  );
}
