/**
 * Test support: reads a QR code back out (copied from the web app's `presentQr.test.ts` decoder, which is not
 * importable). It derives the alignment positions from the spec, so a wrong code fails the round trip.
 * `decodeQrSvg` reads the SVG that `qrSvg` makes (one path of horizontal runs) back into text.
 */

// ---------------------------------------------------------------------------
// A decoder
// ---------------------------------------------------------------------------

/** Alignment centres from the spec's construction rule, not from a table. */
function alignmentCentres(version: number): number[] {
  if (version === 1) return [];
  const size = version * 4 + 17;
  const last = size - 7;
  const intervals = Math.floor(version / 7) + 1;
  const step = Math.ceil((last - 6) / intervals / 2) * 2;
  const centres = [6];
  for (let i = intervals - 1; i >= 0; i--) centres.push(last - i * step);
  return centres;
}

/** Which modules are function patterns, and so not data. */
function functionModules(version: number): boolean[][] {
  const size = version * 4 + 17;
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (r: number, c: number): void => {
    if (r >= 0 && c >= 0 && r < size && c < size) reserved[r][c] = true;
  };

  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) mark(top + dy, left + dx);
  }
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }

  const centres = alignmentCentres(version);
  for (const r of centres) {
    for (const c of centres) {
      const nearFinder = (r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6);
      if (nearFinder) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(r + dy, c + dx);
    }
  }

  for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(8, size - 1 - i); mark(size - 1 - i, 8); }

  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const r = Math.floor(i / 3);
      const c = i % 3;
      mark(r, size - 11 + c);
      mark(size - 11 + c, r);
    }
  }
  return reserved;
}

const MASKS: Array<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Data and EC codewords per block, level M, versions 1-10. */
const BLOCKS: Record<number, { ec: number; sizes: number[] }> = {
  1: { ec: 10, sizes: [16] },
  2: { ec: 16, sizes: [28] },
  3: { ec: 26, sizes: [44] },
  4: { ec: 18, sizes: [32, 32] },
  5: { ec: 24, sizes: [43, 43] },
  6: { ec: 16, sizes: [27, 27, 27, 27] },
  7: { ec: 18, sizes: [31, 31, 31, 31] },
  8: { ec: 22, sizes: [38, 38, 39, 39] },
  9: { ec: 22, sizes: [36, 36, 36, 37, 37] },
  10: { ec: 26, sizes: [43, 43, 43, 43, 44] },
};

interface Decoded {
  text: string;
  mask: number;
  ecLevel: number;
  blocks: number[][];
}

function decode(matrix: { version: number; size: number; modules: Uint8Array }): Decoded {
  const { version, size, modules } = matrix;
  const at = (r: number, c: number): number => modules[r * size + c];

  // --- format string, from the copy around the top-left finder --------------
  let format = 0;
  const formatCells: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) formatCells.push([8, i]);
  formatCells.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) formatCells.push([14 - i, 8]);
  formatCells.forEach(([r, c], i) => { if (at(r, c)) format |= 1 << i; });
  format ^= 0x5412;
  const ecLevel = (format >> 13) & 0b11;
  const mask = (format >> 10) & 0b111;

  // --- codewords, read in the zig-zag order and unmasked --------------------
  const reserved = functionModules(version);
  const maskFn = MASKS[mask];
  const bits: number[] = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const column of [right, right - 1]) {
        if (reserved[row][column]) continue;
        bits.push((at(row, column) === 1) !== maskFn(row, column) ? 1 : 0);
      }
    }
    upward = !upward;
  }

  const spec = BLOCKS[version];
  const total = spec.sizes.reduce((a, b) => a + b, 0) + spec.sizes.length * spec.ec;
  const stream: number[] = [];
  for (let i = 0; i < total; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    stream.push(byte);
  }

  // --- de-interleave --------------------------------------------------------
  const dataBlocks: number[][] = spec.sizes.map(() => []);
  let at2 = 0;
  const longest = Math.max(...spec.sizes);
  for (let i = 0; i < longest; i++) {
    for (let b = 0; b < spec.sizes.length; b++) {
      if (i < spec.sizes[b]) dataBlocks[b].push(stream[at2++]);
    }
  }
  const ecBlocks: number[][] = spec.sizes.map(() => []);
  for (let i = 0; i < spec.ec; i++) {
    for (let b = 0; b < spec.sizes.length; b++) ecBlocks[b].push(stream[at2++]);
  }

  // --- payload --------------------------------------------------------------
  const data = dataBlocks.flat();
  let cursor = 0;
  const take = (width: number): number => {
    let value = 0;
    for (let i = 0; i < width; i++, cursor++) {
      value = (value << 1) | ((data[cursor >> 3] >> (7 - (cursor & 7))) & 1);
    }
    return value;
  };
  const mode = take(4);
  if (mode !== 0b0100) throw new Error('not byte mode');
  const length = take(version < 10 ? 8 : 16);
  const bytes: number[] = [];
  for (let i = 0; i < length; i++) bytes.push(take(8));

  return {
    text: new TextDecoder().decode(Uint8Array.from(bytes)),
    mask,
    ecLevel,
    blocks: dataBlocks.map((block, i) => [...block, ...ecBlocks[i]]),
  };
}


/** Reads the text out of an SVG made by `qrSvg` (quiet zone 4). */
export function decodeQrSvg(svg: string, quiet = 4): string {
  const extent = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1]);
  const size = extent - quiet * 2;
  const version = (size - 17) / 4;
  const d = /<path fill="[^"]*" d="([^"]*)"/.exec(svg)?.[1] ?? '';
  const modules = new Uint8Array(size * size);
  for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const column = Number(m[1]) - quiet; const row = Number(m[2]) - quiet; const run = Number(m[3]);
    for (let i = 0; i < run; i++) modules[row * size + column + i] = 1;
  }
  return decode({ version, size, modules }).text;
}

/** Reads the text out of a grid of modules (1 = dark), `size` modules a side, quiet zone not included. */
export function decodeQrModules(size: number, modules: Uint8Array): string {
  return decode({ version: (size - 17) / 4, size, modules }).text;
}
