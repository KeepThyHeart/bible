/** Minimal MaxMind DB writer (IPv4 tree, 24-bit records) for tests. */

type Node = [number | Leaf | null, number | Leaf | null];
interface Leaf { data: number }

function encStr(s: string): Buffer {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([ctrl(2, b.length), b]);
}
function ctrl(type: number, size: number): Buffer {
  const sz = size < 29 ? size : 29;
  const extra = size < 29 ? Buffer.alloc(0) : Buffer.from([size - 29]);
  if (type <= 7) return Buffer.concat([Buffer.from([(type << 5) | sz]), extra]);
  return Buffer.concat([Buffer.from([sz, type - 7]), extra]);
}
function encUint(type: 5 | 6, n: number): Buffer {
  const bytes: number[] = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v = Math.floor(v / 256); }
  return Buffer.concat([ctrl(type, bytes.length), Buffer.from(bytes)]);
}
function encDouble(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeDoubleBE(n);
  return Buffer.concat([ctrl(3, 8), b]);
}
function enc(v: unknown): Buffer {
  if (typeof v === 'string') return encStr(v);
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) return encDouble(v);
    return encUint(v < 65536 ? 5 : 6, v);
  }
  if (Array.isArray(v)) return Buffer.concat([ctrl(11, v.length), ...v.map(enc)]);
  const entries = Object.entries(v as Record<string, unknown>);
  return Buffer.concat([ctrl(7, entries.length), ...entries.flatMap(([k, x]) => [encStr(k), enc(x)])]);
}

export function writeMmdb(entries: Array<{ cidr: string; data: object }>): Buffer {
  const nodes: Node[] = [[null, null]];
  const dataParts: Buffer[] = [];
  let dataLen = 0;
  for (const { cidr, data } of entries) {
    const [addr, bitsStr] = cidr.split('/');
    const bits = Number(bitsStr ?? 32);
    const octets = addr.split('.').map(Number);
    const buf = enc(data);
    const leaf: Leaf = { data: dataLen };
    dataParts.push(buf);
    dataLen += buf.length;
    let idx = 0;
    for (let i = 0; i < bits; i++) {
      const bit = (octets[i >> 3] >> (7 - (i & 7))) & 1;
      if (i === bits - 1) { nodes[idx][bit] = leaf; break; }
      let next = nodes[idx][bit];
      if (typeof next !== 'number') {
        nodes.push([null, null]);
        next = nodes.length - 1;
        nodes[idx][bit] = next;
      }
      idx = next;
    }
  }
  const nodeCount = nodes.length;
  const rec = (r: number | Leaf | null): number =>
    r === null ? nodeCount : typeof r === 'number' ? r : nodeCount + 16 + r.data;
  const tree = Buffer.alloc(nodeCount * 6);
  nodes.forEach(([l, r], i) => {
    for (const [off, v] of [[0, rec(l)], [3, rec(r)]] as const) {
      tree.writeUIntBE(v, i * 6 + off, 3);
    }
  });
  const meta = enc({
    node_count: nodeCount,
    record_size: 24,
    ip_version: 4,
    database_type: 'Test-City',
    languages: ['en'],
    binary_format_major_version: 2,
    binary_format_minor_version: 0,
    build_epoch: 1700000000,
    description: { en: 'test' },
  });
  return Buffer.concat([tree, Buffer.alloc(16), ...dataParts, Buffer.from('\xAB\xCD\xEFMaxMind.com', 'latin1'), meta]);
}
