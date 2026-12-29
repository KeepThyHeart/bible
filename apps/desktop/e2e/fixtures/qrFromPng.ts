/**
 * Reads a QR code out of a screenshot, for the e2e check that the code a user would scan is the address shown.
 * Test support only: a small PNG reader (8-bit, not interlaced) plus the grid sampler, then the spec-derived decoder
 * the unit tests use.
 */
import { inflateSync } from 'zlib';
import { decodeQrModules } from '../../src/ui/modules/reading-plans/qrTestDecoder';

interface Pixels { width: number; height: number; dark: (x: number, y: number) => boolean }

export function readPng(buf: Buffer): Pixels {
  let p = 8;
  let width = 0; let height = 0; let depth = 0; let colour = 0;
  const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p); const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; colour = data[9]; if (data[12] !== 0) throw new Error('interlaced PNG'); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || (colour !== 2 && colour !== 6)) throw new Error(`unsupported PNG (depth ${depth}, colour ${colour})`);
  const bpp = colour === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let r = v;
      if (f === 1) r = v + a; else if (f === 2) r = v + b; else if (f === 3) r = v + ((a + b) >> 1);
      else if (f === 4) { const pp = a + b - c; const pa = Math.abs(pp - a); const pb = Math.abs(pp - b); const pc = Math.abs(pp - c); r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      out[y * stride + x] = r & 255;
    }
  }
  return { width, height, dark: (x, y) => { const i = y * stride + x * bpp; return (out[i] + out[i + 1] + out[i + 2]) / 3 < 128; } };
}

/** Decodes the QR code inside `box` (CSS pixels of the screenshot) by finding its dark extent and sampling its modules. */
export function decodeQrFromScreenshot(png: Buffer, box: { x: number; y: number; width: number; height: number }): string {
  const px = readPng(png);
  let x0 = Infinity; let y0 = Infinity; let x1 = -1; let y1 = -1;
  for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(px.height, Math.ceil(box.y + box.height)); y++) {
    for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(px.width, Math.ceil(box.x + box.width)); x++) {
      if (px.dark(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
  }
  if (x1 < 0) throw new Error('no dark pixels in the code box');
  const w = x1 - x0 + 1; const h = y1 - y0 + 1;
  let last: unknown = null;
  for (let version = 1; version <= 10; version++) { // the decoder knows versions 1-10, level M (up to 216 bytes)
    const size = version * 4 + 17;
    const m = w / size;
    if (m < 2 || Math.abs(w - h) > 2) continue; // the pop-up scales the code, so a module need not be a whole number of pixels
    const modules = new Uint8Array(size * size);
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      modules[r * size + c] = px.dark(Math.floor(x0 + (c + 0.5) * m), Math.floor(y0 + (r + 0.5) * m)) ? 1 : 0;
    }
    try { return decodeQrModules(size, modules); } catch (e) { last = e; }
  }
  throw new Error(`could not read the code (${String(last)})`);
}
