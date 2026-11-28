/**
 * HistoryClient (0235 section 5, 14 B1/B2/B6/B7): the client logic behind Recently deleted, note history and
 * Activity / Undo. It reads server history (`GET history`), opens the sealed versions, and restores through
 * `SyncEngine.restoreVersions`. Never call it from `onApplied` / `afterApply` (the engine holds its exclusive lock
 * there). Nothing here logs; errors never contain record content, ids of people, or keys.
 */
import { b64urlDecode } from '../../Crypto';
import type { HistoryItem, HistoryQuery, HistoryResponse, HistoryWire } from '../api';
import { SYSTEM_BATCH } from '../api';
import type { CodecRegistry } from '../codecs/RecordCodec';
import type { RecordCipher } from '../crypto/RecordCipher';
import { BRAKE_LIMITS } from '../engine/SyncEngine';
import type { RestoreItem, RestoreReport } from '../engine/SyncEngine';
import type { SyncStatus } from '../engine/SyncStatus';
import { parseHlc } from '../tracking/Hlc';
import type { RecordId, RecordPlaintext } from '../types';
import { summarize, versionText } from './summaries';

export type HistoryErrorCode = 'not_idle' | 'system_batch' | 'unknown_batch' | 'failed';
/** Typed refusal; the message is a fixed phrase (never content). */
export class HistoryError extends Error {
  constructor(readonly code: HistoryErrorCode) {
    super(code === 'not_idle' ? 'Sync is not idle; try again when it has finished'
      : code === 'system_batch' ? 'A system change cannot be undone'
        : code === 'unknown_batch' ? 'That change is no longer available' : 'History request failed');
    this.name = 'HistoryError';
  }
}

export type HistorySkipReason =
  | 'changed-later' | 'unverified' | 'unreadable' | 'sync-writing-off' | 'not-found'
  | 'missing-parent' | 'unknown-type' | 'failed';

export interface HistorySkip { id: RecordId; reason: HistorySkipReason }
export interface HistoryReport { restored: RecordId[]; deleted: RecordId[]; skipped: HistorySkip[]; needsConfirm?: number }

export interface HistoryApi { history(q: HistoryQuery): Promise<HistoryResponse> }
export interface HistoryEngine {
  syncNow(): Promise<unknown>;
  restoreVersions(items: RestoreItem[], batch: string): Promise<RestoreReport>;
  allowBatch(batch: string): void;
  getSyncWriting(): boolean;
  recordCategory(t: string, d: Record<string, unknown>): 'writing' | 'general';
}
export interface HistoryClientDeps {
  api: HistoryApi;
  cipher: Pick<RecordCipher, 'open'>;
  engine: HistoryEngine;
  /** The engine's status store (only `getSnapshot`): a restore needs `state === 'idle'` after the pre-sync. */
  status: { getSnapshot(): Pick<SyncStatus, 'state' | 'paused'> };
  tracker: { lookupByRecordId(id: RecordId): { dirty: boolean; deleted?: boolean; kind?: string } | undefined };
  codecs: Pick<CodecRegistry, 'byType'>;
  /** Optional: turns a device id into its name for `device` fields (hosts may do it instead). */
  deviceName?(dev: string): string | undefined;
  /** Optional: a human label for a record type (hosts pass their localized one); default: the type string. */
  typeLabel?(type: string): string;
  now?: () => number;
  random?: () => string;
  /** Undo / restore needing at least this many deletes asks first (default BRAKE_LIMITS.minDeletes). */
  confirmAtDeletes?: number;
}

export interface TrashItem {
  id: RecordId; type: string; deletedAt: number; summary: string; device?: string;
  /** The version to bring back. */
  pt: RecordPlaintext;
  /** The server batch of the delete (null from older clients). */
  batch: string | null;
}
export interface DeletedPage { items: TrashItem[]; more: boolean; before?: number; /** Items whose blobs did not open. */ unreadable: number }

export interface Version {
  /** The server seq as text: stable id for `restoreVersion`. */
  id: string; seq: number; at: number; device: string | undefined; deleted: boolean; text: string;
  /** The live version. */
  current: boolean;
  pt: RecordPlaintext | null;
}

export type BatchOp = 'add' | 'edit' | 'delete';
export interface BatchItem {
  id: RecordId; type: string; typeLabel: string; summary: string; op: BatchOp;
  /** The sealed batch tag in the version did not match the server's: excluded from Undo. */
  unverified: boolean;
}
export interface Batch {
  id: string; at: number; device: string | undefined; system: boolean; items: BatchItem[];
  /** The batch is bigger than what was read for display: `items` is a lower bound ("N+ items"). Undo still counts all. */
  partial?: boolean;
  /** How many items an Undo would delete (creations still live). */
  undoDeletes: number;
}
export interface ActivityPage { batches: Batch[]; more: boolean; before?: number; unreadable: number }

export interface RestoreOptions { withLinks?: boolean; confirm?: boolean }
export interface UndoOptions { force?: boolean; confirm?: boolean }

/** Link rows a note re-creates on every save (hidden under their note; they come back with it on restore). */
const LINK_TYPES: ReadonlySet<string> = new Set(['note_verse_link', 'content_verse_link', 'verse_link']);
const PAGE_CAP = 50;
/** Pages of a huge batch read for the Activity display (undo reads it whole). */
const DISPLAY_PAGES = 5;
const HEX16 = /^[0-9a-f]{16}$/;
const hex16 = (): string => {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

interface Opened { it: HistoryItem; before: RecordPlaintext | null; after: RecordPlaintext | null; current: RecordPlaintext | null }

export class HistoryClient {
  private readonly trash = new Map<RecordId, { it: HistoryItem; before: RecordPlaintext }>();
  private readonly partialTags = new Set<string>();
  private readonly untagged = new Map<string, { id: RecordId; cursor: number }>();
  private readonly rnd: () => string;
  private readonly confirmAt: number;

  constructor(private readonly d: HistoryClientDeps) {
    this.rnd = d.random ?? hex16;
    this.confirmAt = d.confirmAtDeletes ?? BRAKE_LIMITS.minDeletes;
  }

  // --- reads -----------------------------------------------------------------------------------------------

  /** Recently deleted, newest first; a page at a time (`before` = the previous page's `before`). */
  async deleted(q: { before?: number } = {}): Promise<DeletedPage> {
    const res = await this.d.api.history({ kind: 'deleted', ...(q.before !== undefined ? { before: q.before } : {}) });
    const items: TrashItem[] = [];
    let unreadable = 0;
    const opened: Array<{ it: HistoryItem; before: RecordPlaintext }> = [];
    for (const it of res.items) {
      const before = await this.open(it.id, it.before);
      if (!before || it.before?.deleted) { unreadable++; continue; }
      this.trash.set(it.id, { it, before });
      opened.push({ it, before });
    }
    const listedNotes = new Set(opened.filter((o) => o.before.t === 'user_note').map((o) => o.it.id));
    for (const { it, before } of opened) {
      // A link row of a note is brought back with the note (`restore` withLinks): do not list it on its own when
      // the note is live or is itself listed.
      if (this.isChildOfNote(before, (id) => listedNotes.has(id) || this.isLive(id))) continue;
      const after = await this.open(it.id, it.after ?? it.current);
      const dev = after?.dev ?? before.dev;
      items.push({
        id: it.id, type: before.t, deletedAt: it.at, summary: summarize(before.t, before.d),
        ...(this.name(dev) !== undefined ? { device: this.name(dev) } : {}), pt: before, batch: it.batch,
      });
    }
    return { items, more: res.more, ...(res.before !== undefined ? { before: res.before } : {}), unreadable };
  }

  /** The retained versions of one record, newest first. */
  async versions(id: RecordId): Promise<Version[]> {
    const bySeq = new Map<number, { w: HistoryWire; at: number | null }>();
    const note = (w: HistoryWire | null, at: number | null): void => {
      if (!w) return;
      const have = bySeq.get(w.seq);
      if (!have) bySeq.set(w.seq, { w, at });
      else if (at !== null && have.at === null) have.at = at;
    };
    for (const it of await this.pages({ kind: 'record', record: id })) {
      note(it.after, it.at);
      note(it.before, null);
      note(it.current, null);
    }
    const out: Version[] = [];
    for (const { w, at } of bySeq.values()) {
      const pt = await this.open(id, w);
      const hlcMs = pt ? hlcMsOf(pt.h) : null;
      out.push({
        id: String(w.seq), seq: w.seq, at: at ?? hlcMs ?? 0, device: pt ? this.name(pt.dev) : undefined,
        deleted: w.deleted, text: pt && !w.deleted ? versionText(pt.t, pt.d) : '', current: false, pt: pt && !w.deleted ? pt : null,
      });
    }
    out.sort((a, b) => b.seq - a.seq);
    if (out[0]) out[0].current = true;
    return out;
  }

  /** The change feed, newest first, grouped by server batch tag. */
  async activity(q: { before?: number } = {}): Promise<ActivityPage> {
    const res = await this.d.api.history({ kind: 'activity', ...(q.before !== undefined ? { before: q.before } : {}) });
    const items = res.items;
    let unreadable = 0;
    const groups: Array<{ tag: string | null; items: HistoryItem[] }> = [];
    for (const it of items) {
      const last = groups[groups.length - 1];
      if (it.batch !== null && last && last.tag === it.batch) last.items.push(it);
      else groups.push({ tag: it.batch, items: [it] });
    }
    // A tagged batch may continue on the next page: hold the last group back and re-read it there.
    let before = res.before;
    // The rest of a batch cut short on an earlier page must not show up again as a second entry.
    if (q.before !== undefined) {
      while (groups.length > 0 && groups[0].tag !== null && this.partialTags.has(groups[0].tag)) groups.shift();
    }
    let partialTag: string | null = null;
    if (res.more && groups.length > 1 && groups[groups.length - 1].tag !== null) {
      const held = groups.pop()!;
      before = held.items[0].cursor + 1;
    } else if (res.more && groups.length === 1 && groups[0].tag !== null) {
      // One tagged batch fills the page (it may be bigger): read it whole so it is one entry with the full count.
      // Bounded: a huge batch (a first upload) is shown from its first pages as "N+ items", not fetched whole.
      const got = await this.pagesBounded({ kind: 'batch', batch: groups[0].tag }, DISPLAY_PAGES);
      const all = got.items.slice().sort((a, b) => b.cursor - a.cursor);
      if (all.length > groups[0].items.length) {
        groups[0].items = all;
        before = Math.min(...all.map((i) => i.cursor));
        if (got.more) { partialTag = groups[0].tag; this.partialTags.add(partialTag); }
      }
    }
    const batches: Batch[] = [];
    for (const g of groups) {
      const rows: BatchItem[] = [];
      const opened: Array<{ it: HistoryItem; pt: RecordPlaintext | null; row: BatchItem }> = [];
      let device: string | undefined;
      let undoDeletes = 0;
      for (const it of g.items) {
        const o = await this.openItem(it);
        const pt = o.before ?? o.after ?? o.current;
        if (!pt) unreadable++;
        const type = pt?.t ?? 'unknown';
        const op: BatchOp = it.before === null ? 'add' : it.afterDeleted ? 'delete' : 'edit';
        const unverified = isUnverified(it, o.after);
        if (device === undefined && o.after) device = this.name(o.after.dev);
        if (op === 'add' && it.currentSeq === it.afterSeq && !it.afterDeleted) undoDeletes++;
        opened.push({ it, pt, row: { id: it.id, type, typeLabel: this.label(type), summary: pt ? summarize(type, pt.d) : '', op, unverified } });
      }
      // Display only (Undo still acts on every item of the batch): a note's link rows are re-created on every save,
      // so hide the ones that belong to a note in the same batch and add+delete pairs of the same target.
      const noteIds = new Set(opened.filter((x) => x.row.type === 'user_note').map((x) => x.it.id));
      const hidden = new Set<typeof opened[number]>();
      for (const x of opened) if (x.pt && this.isChildOfNote(x.pt, (id) => noteIds.has(id))) hidden.add(x);
      const seen = new Map<string, typeof opened[number]>();
      for (const x of opened) {
        if (hidden.has(x) || !x.pt || x.row.op === 'edit' || x.row.summary === '') continue;
        const key = `${x.row.type}|${x.row.summary}|${this.parentKey(x.pt)}`;
        const other = seen.get(key);
        if (other && other.row.op !== x.row.op) { hidden.add(other); hidden.add(x); seen.delete(key); }
        else seen.set(key, x);
      }
      for (const x of opened) if (!hidden.has(x)) rows.push(x.row);
      if (rows.length === 0) continue;
      const first = g.items[0];
      const id = g.tag ?? `u-${first.cursor}-${first.id}`;
      if (g.tag === null) this.untagged.set(id, { id: first.id, cursor: first.cursor });
      batches.push({ id, at: first.at, device, system: g.tag === SYSTEM_BATCH, items: rows, undoDeletes,
        ...(partialTag !== null && g.tag === partialTag ? { partial: true } : {}) });
    }
    return { batches, more: res.more, ...(before !== undefined ? { before } : {}), unreadable };
  }

  // --- writes ----------------------------------------------------------------------------------------------

  /** Brings deleted records back (notes bring their links along unless `withLinks` is false). */
  async restore(ids: RecordId[], opts: RestoreOptions = {}): Promise<HistoryReport> {
    await this.requireIdle();
    const report: HistoryReport = { restored: [], deleted: [], skipped: [] };
    const found = await this.findTrash(ids);
    const wanted = new Map<RecordId, { pt: RecordPlaintext; item: HistoryItem }>();
    for (const id of ids) {
      const t = found.get(id);
      if (t) wanted.set(id, { pt: t.before, item: t.it });
      else report.skipped.push({ id, reason: 'not-found' });
    }
    if (opts.withLinks !== false) await this.addLinks(wanted, found);

    const items: RestoreItem[] = [];
    const writingOff = !this.d.engine.getSyncWriting();
    for (const [id, w] of wanted) {
      if (writingOff && this.d.engine.recordCategory(w.pt.t, w.pt.d) === 'writing') {
        report.skipped.push({ id, reason: 'sync-writing-off' });
        continue;
      }
      const cur = await this.open(id, w.item.current ?? w.item.after);
      if (!cur) { report.skipped.push({ id, reason: 'unreadable' }); continue; }
      items.push({ id, type: w.pt.t, pt: w.pt, current: { seq: w.item.currentSeq, h: cur.h } });
    }
    return this.run(items, report);
  }

  /** Restores one retained version of a record (a delete version deletes it). */
  async restoreVersion(id: RecordId, versionId: string): Promise<HistoryReport> {
    await this.requireIdle();
    const report: HistoryReport = { restored: [], deleted: [], skipped: [] };
    const vs = await this.versions(id);
    const live = vs[0];
    const target = vs.find((v) => v.id === versionId);
    if (!live || !target || !live.pt && !live.deleted) { report.skipped.push({ id, reason: 'not-found' }); return report; }
    const livePt = await this.openLive(id);
    if (!livePt) { report.skipped.push({ id, reason: 'unreadable' }); return report; }
    const type = (target.pt ?? livePt).t;
    if (target.pt && !this.d.engine.getSyncWriting() && this.d.engine.recordCategory(type, target.pt.d) === 'writing') {
      report.skipped.push({ id, reason: 'sync-writing-off' });
      return report;
    }
    return this.run([{ id, type, pt: target.deleted ? null : target.pt, current: { seq: live.seq, h: livePt.h } }], report);
  }

  /** Undoes one activity batch (by its id from `activity()`). */
  async undo(batchId: string, opts: UndoOptions = {}): Promise<HistoryReport> {
    if (batchId === SYSTEM_BATCH) throw new HistoryError('system_batch');
    await this.requireIdle();
    const report: HistoryReport = { restored: [], deleted: [], skipped: [] };
    const items = await this.batchItems(batchId);
    if (items.length === 0) throw new HistoryError('unknown_batch');
    if (items.some((i) => i.batch === SYSTEM_BATCH)) throw new HistoryError('system_batch');

    const todo: RestoreItem[] = [];
    let deletes = 0;
    const writingOff = !this.d.engine.getSyncWriting();
    for (const it of items) {
      const o = await this.openItem(it);
      if (isUnverified(it, o.after)) { report.skipped.push({ id: it.id, reason: 'unverified' }); continue; }
      if (!opts.force && (it.currentSeq !== it.afterSeq || this.d.tracker.lookupByRecordId(it.id)?.dirty)) {
        report.skipped.push({ id: it.id, reason: 'changed-later' });
        continue;
      }
      const type = (o.before ?? o.after ?? o.current)?.t;
      const cur = it.current ? o.current : o.after;
      if (!type || !cur) { report.skipped.push({ id: it.id, reason: 'unreadable' }); continue; }
      let pt: RecordPlaintext | null;
      if (it.before === null || it.before.deleted) pt = null;
      else if (o.before) pt = o.before;
      else { report.skipped.push({ id: it.id, reason: 'unreadable' }); continue; }
      if (writingOff && this.d.engine.recordCategory(type, (pt ?? cur).d) === 'writing') {
        report.skipped.push({ id: it.id, reason: 'sync-writing-off' });
        continue;
      }
      if (pt === null && !(it.afterDeleted && it.currentSeq === it.afterSeq)) deletes++;
      todo.push({ id: it.id, type, pt, current: { seq: it.currentSeq, h: cur.h } });
    }
    if (deletes >= this.confirmAt && !opts.confirm) return { ...report, needsConfirm: deletes };
    return this.run(todo, report, deletes >= this.confirmAt);
  }

  // --- internals -------------------------------------------------------------------------------------------

  private async run(items: RestoreItem[], report: HistoryReport, allow = false): Promise<HistoryReport> {
    if (items.length === 0) return report;
    const batch = this.rnd();
    if (!HEX16.test(batch)) throw new HistoryError('failed');
    if (allow) this.d.engine.allowBatch(batch);
    const r = await this.d.engine.restoreVersions(items, batch);
    report.restored.push(...r.restored);
    report.deleted.push(...r.deleted);
    for (const s of r.skipped) report.skipped.push({ id: s.id, reason: s.reason });
    return report;
  }

  /** Pre-sync; the local base must match the server and nothing may be paused (14 B7). */
  private async requireIdle(): Promise<void> {
    try { await this.d.engine.syncNow(); } catch { throw new HistoryError('not_idle'); }
    const s = this.d.status.getSnapshot();
    if (s.state !== 'idle' || s.paused) throw new HistoryError('not_idle');
  }

  private async openLive(id: RecordId): Promise<RecordPlaintext | null> {
    const items = await this.pages({ kind: 'record', record: id }, 1);
    const it = items[0];
    return it ? this.open(id, it.current ?? it.after) : null;
  }

  private label(type: string): string { return this.d.typeLabel?.(type) ?? type; }

  private isLive(id: RecordId): boolean {
    const r = this.d.tracker.lookupByRecordId(id);
    return r !== undefined && r.deleted !== true && (r.kind === undefined || r.kind === 'user_note');
  }

  private fkTargets(pt: RecordPlaintext): string[] {
    const out: string[] = [];
    for (const f of this.d.codecs.byType(pt.t)?.fkFields ?? []) {
      const v = pt.d[f];
      if (typeof v === 'string') out.push(v);
    }
    return out;
  }

  private parentKey(pt: RecordPlaintext): string { return this.fkTargets(pt).join(','); }

  /** A link / child record (not a note itself) that points through a codec FK field at a note `isNote` accepts. */
  private isChildOfNote(pt: RecordPlaintext, isNote: (id: string) => boolean): boolean {
    return LINK_TYPES.has(pt.t) && this.fkTargets(pt).some(isNote);
  }

  private name(dev: string): string | undefined { return this.d.deviceName?.(dev) ?? dev; }

  private async open(id: RecordId, w: HistoryWire | null): Promise<RecordPlaintext | null> {
    if (!w) return null;
    try { return await this.d.cipher.open(id, b64urlDecode(w.blob)); } catch { return null; }
  }

  private async openItem(it: HistoryItem): Promise<Opened> {
    return {
      it, before: await this.open(it.id, it.before), after: await this.open(it.id, it.after),
      current: await this.open(it.id, it.current),
    };
  }

  private async pages(q: Omit<HistoryQuery, 'before'>, maxPages = PAGE_CAP): Promise<HistoryItem[]> {
    return (await this.pagesBounded(q, maxPages)).items;
  }

  /** Like `pages`, also saying whether the server still had more when the page cap was reached. */
  private async pagesBounded(q: Omit<HistoryQuery, 'before'>, maxPages: number): Promise<{ items: HistoryItem[]; more: boolean }> {
    const out: HistoryItem[] = [];
    let before: number | undefined;
    let more = false;
    for (let i = 0; i < maxPages; i++) {
      const res = await this.d.api.history({ ...q, ...(before !== undefined ? { before } : {}) });
      out.push(...res.items);
      more = res.more && res.before !== undefined && res.before !== before;
      if (!more) break;
      before = res.before;
    }
    return { items: out, more };
  }

  private async batchItems(batchId: string): Promise<HistoryItem[]> {
    if (HEX16.test(batchId)) return this.pages({ kind: 'batch', batch: batchId });
    const u = this.untagged.get(batchId);
    if (!u) throw new HistoryError('unknown_batch');
    return (await this.pages({ kind: 'record', record: u.id })).filter((i) => i.cursor === u.cursor);
  }

  /** The trash entries for `ids`, from the cache of `deleted()` or by paging through it. */
  private async findTrash(ids: RecordId[]): Promise<Map<RecordId, { it: HistoryItem; before: RecordPlaintext }>> {
    const out = new Map<RecordId, { it: HistoryItem; before: RecordPlaintext }>();
    const missing = new Set<RecordId>();
    for (const id of ids) {
      const c = this.trash.get(id);
      if (c) out.set(id, c); else missing.add(id);
    }
    let before: number | undefined;
    for (let i = 0; i < PAGE_CAP && missing.size > 0; i++) {
      const page = await this.deleted(before !== undefined ? { before } : {});
      for (const id of [...missing]) {
        const c = this.trash.get(id);
        if (c) { out.set(id, c); missing.delete(id); }
      }
      if (!page.more || page.before === undefined || page.before === before) break;
      before = page.before;
    }
    return out;
  }

  /** Notes: add the records deleted in the same batch that point at a wanted note through a codec FK field. */
  private async addLinks(wanted: Map<RecordId, { pt: RecordPlaintext; item: HistoryItem }>,
    found: Map<RecordId, { it: HistoryItem; before: RecordPlaintext }>): Promise<void> {
    const batches = new Set<string>();
    for (const w of wanted.values()) {
      if (w.pt.t === 'user_note' && w.item.batch && w.item.batch !== SYSTEM_BATCH) batches.add(w.item.batch);
    }
    for (const tag of batches) {
      const cands: Array<{ it: HistoryItem; pt: RecordPlaintext }> = [];
      for (const it of await this.pages({ kind: 'batch', batch: tag })) {
        if (!it.afterDeleted || it.currentSeq !== it.afterSeq || it.before === null || wanted.has(it.id)) continue;
        const pt = await this.open(it.id, it.before);
        if (pt) cands.push({ it, pt });
      }
      // Fixpoint: children of children come along too.
      let grew = true;
      while (grew) {
        grew = false;
        for (let i = cands.length - 1; i >= 0; i--) {
          const c = cands[i];
          const fks = this.d.codecs.byType(c.pt.t)?.fkFields ?? [];
          const hit = fks.some((f) => {
            const v = c.pt.d[f];
            return typeof v === 'string' && wanted.has(v) && wanted.get(v)!.item.batch === tag;
          });
          if (!hit) continue;
          wanted.set(c.it.id, { pt: c.pt, item: c.it });
          found.set(c.it.id, { it: c.it, before: c.pt });
          cands.splice(i, 1);
          grew = true;
        }
      }
    }
  }
}

function isUnverified(it: HistoryItem, after: RecordPlaintext | null): boolean {
  return after !== null && after.b !== undefined && after.b !== it.batch;
}

function hlcMsOf(h: string): number | null {
  try { return parseHlc(h).ms; } catch { return null; }
}
