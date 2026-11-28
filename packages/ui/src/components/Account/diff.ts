/** Line diff (LCS) for the ItemHistory view. Pure, no dependencies. */
export type DiffKind = 'same' | 'add' | 'del';
export interface DiffOp { op: DiffKind; text: string }
export const DIFF_MAX_LINES = 2000;

function lines(s: string): string[] { return s === '' ? [] : s.split('\n'); }

/** Ops that turn `a` into `b`. Beyond DIFF_MAX_LINES on either side the result is a whole replace. */
export function diffLines(a: string, b: string): DiffOp[] {
  const x = lines(a);
  const y = lines(b);
  if (x.length > DIFF_MAX_LINES || y.length > DIFF_MAX_LINES) {
    return [...x.map((text) => ({ op: 'del' as const, text })), ...y.map((text) => ({ op: 'add' as const, text }))];
  }
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let endX = x.length;
  let endY = y.length;
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) { endX--; endY--; }
  const mx = x.slice(start, endX);
  const my = y.slice(start, endY);
  const n = mx.length;
  const m = my.length;
  const w = m + 1;
  const t = new Uint16Array((n + 1) * w); // t[i][j] = LCS length of mx[i..] and my[j..]
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i * w + j] = mx[i] === my[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
  }
  const out: DiffOp[] = x.slice(0, start).map((text) => ({ op: 'same' as const, text }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (mx[i] === my[j]) { out.push({ op: 'same', text: mx[i] }); i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) { out.push({ op: 'del', text: mx[i] }); i++; }
    else { out.push({ op: 'add', text: my[j] }); j++; }
  }
  while (i < n) out.push({ op: 'del', text: mx[i++] });
  while (j < m) out.push({ op: 'add', text: my[j++] });
  for (const text of x.slice(endX)) out.push({ op: 'same', text });
  return out;
}
