import { describe, expect, it, vi } from 'vitest';
import { b64urlEncode, deterministicRandom, hexEncode } from '../../../Crypto';
import { HistoryClient, HistoryError, summarize, versionText, verseToken, expandVerseTokens } from '../../../Sync/history';
import { createRecordCipher } from '../../../Sync/crypto/RecordCipher';
import type { UnlockedAccount } from '../../../Sync/crypto/keys';
import { SYSTEM_BATCH } from '../../../Sync/api';
import type { HistoryItem, HistoryQuery, HistoryResponse, HistoryWire } from '../../../Sync/api';
import type { RecordPlaintext } from '../../../Sync/types';
import type { RestoreItem, RestoreReport } from '../../../Sync/engine/SyncEngine';

const r = deterministicRandom(7);
const U: UnlockedAccount = {
  accountId: hexEncode(r.bytes(16)), accountKey: r.bytes(32), recordIdKey: r.bytes(32),
  dataKeys: new Map([[1, r.bytes(32)]]), currentEpoch: 1,
};
const cipher = createRecordCipher(U, deterministicRandom(9));
const rid = (n: number): string => n.toString(16).padStart(32, '0');
const B1 = 'aaaaaaaaaaaaaaaa', B2 = 'bbbbbbbbbbbbbbbb';
const H = (ms: number): string => `${ms.toString(16).padStart(12, '0')}:0000:${'1'.repeat(16)}`;

async function wire(id: string, seq: number, pt: Partial<RecordPlaintext> & { t: string }, deleted = false): Promise<HistoryWire> {
  const full: RecordPlaintext = { cv: 1, h: H(seq * 1000), dev: '1'.repeat(16), d: {}, ...pt };
  if (deleted) full.del = true;
  return { seq, deleted, blob: b64urlEncode(await cipher.seal(id, full)) };
}
let cur = 1000;
async function item(id: string, o: {
  batch?: string | null; before?: [number, Partial<RecordPlaintext> & { t: string }] | null;
  after: [number, Partial<RecordPlaintext> & { t: string }, boolean?]; currentSeq?: number;
  current?: [number, Partial<RecordPlaintext> & { t: string }] | null; cursor?: number;
}): Promise<HistoryItem> {
  const afterDeleted = o.after[2] === true;
  return {
    id, cursor: o.cursor ?? cur--, at: 5000 + cur, batch: o.batch === undefined ? B1 : o.batch,
    afterSeq: o.after[0], afterDeleted, currentSeq: o.currentSeq ?? o.after[0],
    before: o.before ? await wire(id, o.before[0], o.before[1]) : null,
    after: await wire(id, o.after[0], o.after[1], afterDeleted),
    current: o.current ? await wire(id, o.current[0], o.current[1]) : null,
  };
}

function fakeApi(feeds: Partial<Record<HistoryQuery['kind'], HistoryItem[]>>, pageSize = 100) {
  const calls: HistoryQuery[] = [];
  return {
    calls,
    async history(q: HistoryQuery): Promise<HistoryResponse> {
      calls.push(q);
      let all = (feeds[q.kind] ?? []).filter((i) => (q.batch === undefined || i.batch === q.batch) && (q.record === undefined || i.id === q.record));
      all = [...all].sort((a, b) => b.cursor - a.cursor).filter((i) => q.before === undefined || i.cursor < q.before);
      const items = all.slice(0, pageSize);
      const more = all.length > pageSize;
      return { items, more, ...(more ? { before: items[items.length - 1].cursor } : {}) };
    },
  };
}

function make(feeds: Parameters<typeof fakeApi>[0], o: { pageSize?: number; state?: string; writing?: boolean; dirty?: string[]; syncThrows?: boolean; fk?: Record<string, string[]>; paused?: boolean } = {}) {
  const api = fakeApi(feeds, o.pageSize);
  const restores: Array<{ items: RestoreItem[]; batch: string }> = [];
  const allowed: string[] = [];
  const engine = {
    syncNow: vi.fn(async () => { if (o.syncThrows) throw new Error('x'); }),
    restoreVersions: vi.fn(async (items: RestoreItem[], batch: string): Promise<RestoreReport> => {
      restores.push({ items, batch });
      return { restored: items.filter((i) => i.pt).map((i) => i.id), deleted: items.filter((i) => !i.pt).map((i) => i.id), skipped: [] };
    }),
    allowBatch: (b: string) => { allowed.push(b); },
    getSyncWriting: () => o.writing ?? true,
    recordCategory: (t: string) => (t === 'user_note' ? 'writing' as const : 'general' as const),
  };
  const fk = o.fk ?? { note_verse_link: ['note_id'] };
  const client = new HistoryClient({
    api, cipher, engine,
    status: { getSnapshot: () => ({ state: (o.state ?? 'idle') as 'idle', ...(o.paused ? { paused: { direction: 'send' as const, deletes: 1, byKind: {} } } : {}) }) },
    tracker: { lookupByRecordId: (id) => (o.dirty?.includes(id) ? { dirty: true } : undefined) },
    codecs: { byType: (t) => (fk[t] ? ({ fkFields: fk[t] } as never) : undefined) },
    random: () => 'cccccccccccccccc',
  });
  return { client, api, engine, restores, allowed };
}

describe('summaries', () => {
  it('summarises by type', () => {
    expect(summarize('user_note', { title: 'T', content: 'x' })).toBe('T');
    expect(summarize('user_note', { content: '<p>Hello <b>world</b></p>' })).toBe('Hello world');
    expect(summarize('user_note', { content: 'x'.repeat(100) }).length).toBe(61);
    expect(summarize('note_verse_link', { verse_id_start: 1001003, verse_id_end: 1001005 })).toBe(verseToken(1001003, 1001005));
    expect(expandVerseTokens(summarize('verse_link', { verse_id_start: 1001003 }), (a, b) => `R${a}${b ?? ''}`)).toBe('R1001003');
    expect(expandVerseTokens(summarize('verse_link', { verse_id_start: 1001003, verse_id_end: 1001005 }), (a, b) => `R${a}-${b}`)).toBe('R1001003-1001005');
    expect(summarize('collection', { name: 'C' })).toBe('C');
    expect(summarize('journal_entry', { title: 'J' })).toBe('J');
    expect(summarize('pinned_item', {})).toBe('');
    expect(summarize('mystery', { a: 1 })).toBe('');
    expect(versionText('user_note', { title: 'T', content: '<p>a</p>' })).toBe('T\na');
  });
});

describe('deleted', () => {
  it('lists deleted records, skips unreadable ones, pages', async () => {
    const a = rid(1), b = rid(2), c = rid(3);
    const good = await item(a, { before: [1, { t: 'collection', d: { name: 'Keep' } }], after: [2, { t: 'collection', del: true }, true] });
    const good2 = await item(b, { before: [3, { t: 'user_note', d: { title: 'N' } }], after: [4, { t: 'user_note', del: true }, true] });
    const bad = await item(c, { before: [5, { t: 'collection' }], after: [6, { t: 'collection', del: true }, true] });
    bad.before!.blob = b64urlEncode(new Uint8Array(64));
    const { client } = make({ deleted: [good, good2, bad] }, { pageSize: 2 });
    const p1 = await client.deleted();
    expect(p1.more).toBe(true);
    const p2 = await client.deleted({ before: p1.before });
    expect(p1.items.length + p2.items.length).toBe(2);
    expect(p1.unreadable + p2.unreadable).toBe(1);
    const all = [...p1.items, ...p2.items];
    expect(all.find((i) => i.id === a)).toMatchObject({ type: 'collection', summary: 'Keep' });
  });
});

describe('versions', () => {
  it('lists retained versions newest first with text', async () => {
    const id = rid(5);
    const i1 = await item(id, { before: [1, { t: 'user_note', d: { content: 'one' } }], after: [2, { t: 'user_note', d: { content: 'two' } }], currentSeq: 3,
      current: [3, { t: 'user_note', d: { content: 'three' } }], cursor: 10 });
    const i2 = await item(id, { before: null, after: [1, { t: 'user_note', d: { content: 'one' } }], currentSeq: 3, cursor: 5 });
    const { client } = make({ record: [i1, i2] });
    const v = await client.versions(id);
    expect(v.map((x) => x.text)).toEqual(['three', 'two', 'one']);
    expect(v[0].current).toBe(true);
    expect(v[2].at).toBe(i2.at);
  });
});

describe('activity', () => {
  it('groups by tag, one item alone for a null tag, ops, system, device, undoDeletes', async () => {
    const items = [
      await item(rid(1), { batch: B1, before: null, after: [1, { t: 'collection', d: { name: 'A' }, b: B1 }] }),
      await item(rid(2), { batch: B1, before: [1, { t: 'collection', d: { name: 'B' } }], after: [3, { t: 'collection', d: { name: 'B2' }, b: B1, dev: '2'.repeat(16) }] }),
      await item(rid(3), { batch: B1, before: [1, { t: 'collection', d: { name: 'C' } }], after: [4, { t: 'collection', del: true, b: B1 }, true] }),
      await item(rid(4), { batch: null, before: null, after: [5, { t: 'collection', d: { name: 'N' } }] }),
      await item(rid(5), { batch: null, before: null, after: [6, { t: 'collection', d: { name: 'M' } }] }),
      await item(rid(6), { batch: SYSTEM_BATCH, before: null, after: [7, { t: 'collection', d: { name: 'S' }, b: SYSTEM_BATCH }] }),
    ];
    const { client } = make({ activity: items });
    const p = await client.activity();
    expect(p.batches.length).toBe(4);
    const sys = p.batches.find((b) => b.system)!;
    expect(sys.items[0].op).toBe('add');
    const b1 = p.batches.find((b) => b.items.length === 3)!;
    expect(b1.items.map((x) => x.op).sort()).toEqual(['add', 'delete', 'edit']);
    expect(b1.items.find((x) => x.op === 'delete')!.summary).toBe('C');
    expect(b1.undoDeletes).toBe(1);
    expect(p.batches.filter((b) => b.id.startsWith('u-')).length).toBe(2);
  });

  it('flags a mismatching sealed b as unverified', async () => {
    const it1 = await item(rid(1), { batch: B1, before: null, after: [1, { t: 'collection', d: { name: 'A' }, b: B2 }] });
    const { client } = make({ activity: [it1] });
    expect((await client.activity()).batches[0].items[0].unverified).toBe(true);
  });

  it('does not split a tagged batch across pages', async () => {
    const mk = (n: number, tag: string) => item(rid(n), { batch: tag, before: null, after: [n, { t: 'collection', d: { name: String(n) }, b: tag }], cursor: 100 - n });
    const items = [await mk(1, B1), await mk(2, B1), await mk(3, B2), await mk(4, B2)];
    const { client } = make({ activity: items }, { pageSize: 3 });
    const p1 = await client.activity();
    expect(p1.batches.map((b) => b.items.length)).toEqual([2]);
    expect(p1.more).toBe(true);
    const p2 = await client.activity({ before: p1.before });
    expect(p2.batches.map((b) => b.items.length)).toEqual([2]);
    expect(p2.more).toBe(false);
  });
});

describe('activity of a huge batch', () => {
  it('shows a bounded read as a partial entry and does not repeat the rest; undo counts all', async () => {
    const mk = (n: number) => item(rid(n), { batch: B1, before: null, after: [n, { t: 'collection', d: { name: String(n) }, b: B1 }], cursor: 1000 - n });
    const items = [];
    for (let n = 1; n <= 40; n++) items.push(await mk(n));
    const { client, api } = make({ activity: items, batch: items }, { pageSize: 4 });
    const p1 = await client.activity();
    expect(p1.batches).toHaveLength(1);
    expect(p1.batches[0].partial).toBe(true);
    expect(p1.batches[0].items.length).toBe(20);
    expect(api.calls.filter((c) => c.kind === 'batch').length).toBe(5);
    expect(p1.more).toBe(true);
    const p2 = await client.activity({ before: p1.before });
    expect(p2.batches).toHaveLength(0);
    const r = await client.undo(B1);
    expect(r.needsConfirm).toBe(40);
  });
});

describe('restore', () => {
  async function trashed() {
    const note = rid(1), link = rid(2), other = rid(3);
    const items = [
      await item(note, { batch: B1, before: [1, { t: 'user_note', d: { title: 'N' }, h: H(1000) }], after: [2, { t: 'user_note', del: true, h: H(2000) }, true] }),
      await item(link, { batch: B1, before: [3, { t: 'note_verse_link', d: { note_id: note, verse_id_start: 1 } }], after: [4, { t: 'note_verse_link', del: true }, true] }),
      await item(other, { batch: B1, before: [5, { t: 'note_verse_link', d: { note_id: rid(99) } }], after: [6, { t: 'note_verse_link', del: true }, true] }),
    ];
    return { items, note, link, other };
  }

  it('restores a note with its links from the same batch', async () => {
    const { items, note, link, other } = await trashed();
    const { client, restores, engine } = make({ deleted: items, batch: items });
    const rep = await client.restore([note]);
    expect(engine.syncNow).toHaveBeenCalled();
    expect(restores).toHaveLength(1);
    expect(restores[0].batch).toBe('cccccccccccccccc');
    const ids = restores[0].items.map((i) => i.id).sort();
    expect(ids).toEqual([note, link].sort());
    expect(ids).not.toContain(other);
    expect(restores[0].items.find((i) => i.id === note)!.current).toEqual({ seq: 2, h: H(2000) });
    expect(rep.restored.length).toBe(2);
  });

  it('withLinks false restores only the ids', async () => {
    const { items, note } = await trashed();
    const { client, restores } = make({ deleted: items, batch: items });
    await client.restore([note], { withLinks: false });
    expect(restores[0].items.map((i) => i.id)).toEqual([note]);
  });

  it('refuses unless idle', async () => {
    const { items, note } = await trashed();
    for (const o of [{ state: 'error' }, { paused: true }, { syncThrows: true }]) {
      const { client, restores } = make({ deleted: items }, o);
      await expect(client.restore([note])).rejects.toMatchObject({ code: 'not_idle' });
      expect(restores).toHaveLength(0);
    }
    expect(new HistoryError('not_idle').message).not.toMatch(/[0-9a-f]{16}/);
  });

  it('skips writing types while sync-writing is off', async () => {
    const { items, note, link } = await trashed();
    const { client, restores } = make({ deleted: items, batch: items }, { writing: false });
    const rep = await client.restore([note, link]);
    expect(rep.skipped).toEqual(expect.arrayContaining([{ id: note, reason: 'sync-writing-off' }]));
    expect(restores[0].items.map((i) => i.id)).toEqual([link]);
  });

  it('reports ids not in the trash', async () => {
    const { client } = make({ deleted: [] });
    const rep = await client.restore([rid(42)]);
    expect(rep.skipped).toEqual([{ id: rid(42), reason: 'not-found' }]);
  });

  it('finds ids on later pages', async () => {
    const { items, note } = await trashed();
    const { client, api } = make({ deleted: items }, { pageSize: 1 });
    const rep = await client.restore([items[2].id], { withLinks: false });
    expect(rep.restored).toEqual([items[2].id]);
    expect(api.calls.filter((c) => c.kind === 'deleted').length).toBeGreaterThan(1);
    void note;
  });
});

describe('undo', () => {
  async function batch() {
    const a = rid(1), b = rid(2), c = rid(3), d = rid(4);
    const items = [
      await item(a, { before: null, after: [1, { t: 'collection', d: { name: 'new' }, b: B1, h: H(1000) }] }),
      await item(b, { before: [1, { t: 'collection', d: { name: 'old' } }], after: [2, { t: 'collection', d: { name: 'edited' }, b: B1, h: H(2000) }] }),
      await item(c, { before: [1, { t: 'collection', d: { name: 'gone' } }], after: [2, { t: 'collection', del: true, b: B1, h: H(3000) }, true] }),
      await item(d, { before: [1, { t: 'collection', d: { name: 'later' } }], after: [2, { t: 'collection', d: { name: 'x' }, b: B1 }], currentSeq: 3,
        current: [3, { t: 'collection', d: { name: 'y' }, h: H(9000) }] }),
    ];
    return { items, a, b, c, d };
  }

  it('undoes, skipping changed-later', async () => {
    const { items, a, b, c, d } = await batch();
    const { client, restores } = make({ batch: items });
    const rep = await client.undo(B1);
    expect(rep.skipped).toEqual([{ id: d, reason: 'changed-later' }]);
    const m = new Map(restores[0].items.map((i) => [i.id, i]));
    expect(m.get(a)!.pt).toBeNull();
    expect(m.get(a)!.current).toEqual({ seq: 1, h: H(1000) });
    expect(m.get(b)!.pt!.d).toEqual({ name: 'old' });
    expect(m.get(c)!.pt!.d).toEqual({ name: 'gone' });
    expect(m.get(c)!.current).toEqual({ seq: 2, h: H(3000) });
    expect(m.has(d)).toBe(false);
  });

  it('skips a dirty local row; force overrides and uses the current h', async () => {
    const { items, a, d } = await batch();
    const dirty = make({ batch: items }, { dirty: [a] });
    expect((await dirty.client.undo(B1)).skipped.map((s) => s.id).sort()).toEqual([a, d].sort());
    const forced = make({ batch: items }, { dirty: [a] });
    const rep = await forced.client.undo(B1, { force: true });
    expect(rep.skipped).toEqual([]);
    expect(forced.restores[0].items.find((i) => i.id === d)!.current).toEqual({ seq: 3, h: H(9000) });
  });

  it('never undoes an unverified item, even with force', async () => {
    const x = rid(7);
    const it1 = await item(x, { before: [1, { t: 'collection', d: {} }], after: [2, { t: 'collection', d: {}, b: B2 }] });
    const { client, restores } = make({ batch: [it1] });
    const rep = await client.undo(B1, { force: true });
    expect(rep.skipped).toEqual([{ id: x, reason: 'unverified' }]);
    expect(restores).toHaveLength(0);
  });

  it('refuses system batches and unknown batches', async () => {
    const { client } = make({ batch: [] });
    await expect(client.undo(SYSTEM_BATCH)).rejects.toMatchObject({ code: 'system_batch' });
    await expect(client.undo(B2)).rejects.toMatchObject({ code: 'unknown_batch' });
  });

  it('asks for confirmation above the threshold, then allows the batch', async () => {
    const items = [];
    for (let n = 1; n <= 6; n++) items.push(await item(rid(n), { before: null, after: [n, { t: 'collection', d: {}, b: B1 }] }));
    const { client, restores, allowed } = make({ batch: items });
    const first = await client.undo(B1);
    expect(first.needsConfirm).toBe(6);
    expect(restores).toHaveLength(0);
    const rep = await client.undo(B1, { confirm: true });
    expect(rep.deleted).toHaveLength(6);
    expect(allowed).toEqual(['cccccccccccccccc']);
    expect(restores[0].batch).toBe('cccccccccccccccc');
  });

  it('does not allowBatch below the threshold, and refuses when not idle', async () => {
    const items = [await item(rid(1), { before: null, after: [1, { t: 'collection', d: {}, b: B1 }] })];
    const m = make({ batch: items });
    await m.client.undo(B1);
    expect(m.allowed).toEqual([]);
    const n = make({ batch: items }, { state: 'syncing' });
    await expect(n.client.undo(B1)).rejects.toMatchObject({ code: 'not_idle' });
  });

  it('pages through a large batch', async () => {
    const items = [];
    for (let n = 1; n <= 5; n++) items.push(await item(rid(n), { before: [1, { t: 'collection', d: { name: String(n) } }], after: [2, { t: 'collection', d: {}, b: B1 }] }));
    const { client, restores } = make({ batch: items }, { pageSize: 2 });
    await client.undo(B1);
    expect(restores[0].items).toHaveLength(5);
  });

  it('undoes an untagged item via its activity id', async () => {
    const x = rid(9);
    const it1 = await item(x, { batch: null, before: [1, { t: 'collection', d: { name: 'o' } }], after: [2, { t: 'collection', d: {} }] });
    const { client, restores } = make({ activity: [it1], record: [it1] });
    const id = (await client.activity()).batches[0].id;
    await client.undo(id);
    expect(restores[0].items[0].pt!.d).toEqual({ name: 'o' });
  });
});

describe('activity: a batch bigger than one page', () => {
  it('is one entry with the whole count, and the next page continues after it', async () => {
    const items = [];
    for (let n = 1; n <= 5; n++) items.push(await item(rid(n), { before: null, after: [n, { t: 'collection', d: { name: `c${n}` }, b: B1 }] }));
    const other = await item(rid(9), { batch: B2, before: null, after: [1, { t: 'collection', d: { name: 'z' }, b: B2 }], cursor: 1 });
    const { client } = make({ activity: [...items, other], batch: items }, { pageSize: 2 });
    const p1 = await client.activity();
    expect(p1.batches).toHaveLength(1);
    expect(p1.batches[0].items).toHaveLength(5);
    expect(p1.batches[0].undoDeletes).toBe(5);
    expect(p1.more).toBe(true);
    const p2 = await client.activity({ before: p1.before });
    expect(p2.batches.map((b) => b.id)).toEqual([B2]);
  });
});

describe('restoreVersion', () => {
  it('restores an older version over the live one', async () => {
    const id = rid(5);
    const i1 = await item(id, { before: [1, { t: 'user_note', d: { content: 'one' } }], after: [2, { t: 'user_note', d: { content: 'two' }, h: H(2000) }], cursor: 10 });
    const { client, restores } = make({ record: [i1] });
    await client.restoreVersion(id, '1');
    expect(restores[0].items[0]).toMatchObject({ id, type: 'user_note', current: { seq: 2, h: H(2000) } });
    expect(restores[0].items[0].pt!.d).toEqual({ content: 'one' });
  });
});

describe('link churn (display only)', () => {
  const note = rid(1), l1 = rid(2), l2 = rid(3), l3 = rid(4);
  const lk = (n: string, v: number) => ({ t: 'note_verse_link', d: { note_id: n, verse_id_start: v } });
  const typeLabel = (t: string) => (t === 'user_note' ? 'Note' : t === 'note_verse_link' ? 'Verse link' : t);

  it('hides links of a note in the same batch and add+delete pairs of one target', async () => {
    const items = [
      await item(note, { before: [1, { t: 'user_note', d: { title: 'N' } }], after: [2, { t: 'user_note', d: { title: 'N2' }, b: B1, h: H(1000) }] }),
      await item(l1, { before: [1, lk(note, 1001003)], after: [2, { t: 'note_verse_link', del: true, b: B1, h: H(1001) }, true] }),
      await item(l2, { before: null, after: [3, { ...lk(note, 1001003), b: B1, h: H(1002) }] }),
      // a link of another (not-in-batch) parent: add + delete of one target collapses
      await item(l3, { before: [1, lk(rid(50), 1002001)], after: [2, { t: 'note_verse_link', del: true, b: B1, h: H(1003) }, true] }),
      await item(rid(5), { before: null, after: [3, { ...lk(rid(50), 1002001), b: B1, h: H(1004) }] }),
      await item(rid(6), { before: null, after: [3, { ...lk(rid(50), 1003001), b: B1, h: H(1005) }] }),
    ];
    const api = fakeApi({ activity: items, batch: items });
    const m = make({ activity: items, batch: items });
    const client = new HistoryClient({
      ...(m.client as unknown as { d: ConstructorParameters<typeof HistoryClient>[0] }).d,
      api, typeLabel,
    });
    const page = await client.activity();
    const rows = page.batches[0].items;
    expect(rows.map((r) => r.typeLabel).sort()).toEqual(['Note', 'Verse link']);
    expect(rows.find((r) => r.typeLabel === 'Verse link')!.id).toBe(rid(6));
    // Undo still acts on every item of the batch.
    const m2 = make({ activity: items, batch: items });
    await m2.client.undo(B1);
    expect(m2.restores[0].items).toHaveLength(6);
  });

  it('deleted() omits links whose note is listed or live, but not orphan links', async () => {
    const items = [
      await item(note, { batch: B1, before: [1, { t: 'user_note', d: { title: 'N' }, h: H(1000) }], after: [2, { t: 'user_note', del: true, h: H(2000) }, true] }),
      await item(l1, { batch: B1, before: [3, lk(note, 1001003)], after: [4, { t: 'note_verse_link', del: true }, true] }),
      await item(l2, { batch: B2, before: [3, lk(rid(60), 1001003)], after: [4, { t: 'note_verse_link', del: true }, true] }),
      await item(l3, { batch: B2, before: [3, lk(rid(61), 1001004)], after: [4, { t: 'note_verse_link', del: true }, true] }),
    ];
    const m = make({ deleted: items }, {});
    const base = (m.client as unknown as { d: ConstructorParameters<typeof HistoryClient>[0] }).d;
    const client = new HistoryClient({
      ...base, tracker: { lookupByRecordId: (id) => (id === rid(60) ? { dirty: false, kind: 'user_note' } : undefined) },
    });
    const page = await client.deleted();
    expect(page.items.map((i) => i.id).sort()).toEqual([note, l3].sort());
    // restore with links still brings the hidden link back
    const rep = await make({ deleted: items, batch: items }).client.restore([note]);
    expect(rep.restored).toContain(l1);
  });
});
