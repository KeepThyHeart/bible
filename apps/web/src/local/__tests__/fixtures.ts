/** Small module fixtures built with sqlite-wasm in memory, and a fake `opfs-sahpool` that serves them. */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { getSchemaSql } from '@bible/core/browser';
import type { SahPoolLike } from '../modulePool';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
export type Db = InstanceType<Sqlite3['oo1']['DB']>;
export const v = (b: number, c: number, n: number) => b * 1000000 + c * 1000 + n;

let uuid = 0;
const uuidFor = () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`;

export async function initSqlite(): Promise<Sqlite3> {
  return sqlite3InitModule();
}

function info(db: Db, o: { type: string; abbr: string; name: string; format: string; lang?: string; compression?: string }): void {
  db.exec({
    sql: `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, language_code, author,
      year_published, description, copyright, license_spdx, license_url, source_url, created_date, content_version, compression)
      VALUES (1, ?, ?, ?, ?, ?, ?, 'A', 1900, 'fixture', 'PD', 'CC0-1.0', 'https://x.org/l', 'https://x.org/s', '2026-01-01T00:00:00Z', '1.0', ?)`,
    bind: [uuidFor(), o.type, o.abbr, o.name, o.format, o.lang ?? 'en', o.compression ?? 'none'],
  });
}

export function exportBytes(s: Sqlite3, db: Db): Uint8Array {
  const bytes = s.capi.sqlite3_js_db_export(db.pointer!);
  db.close();
  return bytes;
}

export function buildFixtures(s: Sqlite3): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  const mk = (schema: string): Db => {
    const db = new s.oo1.DB(':memory:');
    db.exec(getSchemaSql(schema));
    return db;
  };

  let db = mk('BibleTranslation');
  info(db, { type: 'bible', abbr: 'KJV', name: 'King James Version', format: 'bible-module' });
  for (const [id, t] of [[v(43, 3, 16), 'For God so loved the world'], [v(43, 3, 17), 'For God sent not his Son'], [v(1, 1, 1), 'In the beginning']] as const) {
    db.exec({ sql: 'INSERT INTO bible_verse (verse_id, text, formatting, word_count, metadata) VALUES (?, ?, NULL, 5, NULL)', bind: [id, t] });
  }
  db.exec({
    sql: `INSERT INTO interlinear_word (verse_id, word_position_start, word_position_end, original_word, transliteration, strongs_number, morphology, lemma, gloss)
      VALUES (?, 0, 0, 'ἠγάπησεν', 'ēgapēsen', 'G25', 'V-AAI-3S', 'ἀγαπάω', 'loved')`,
    bind: [v(43, 3, 16)],
  });
  out['KJV.db'] = exportBytes(s, db);

  db = mk('Commentary');
  info(db, { type: 'commentary', abbr: 'MHC', name: 'Matthew Henry', format: 'commentary-module' });
  db.exec({ sql: `INSERT INTO commentary_entry (verse_id_start, verse_id_end, entry_level, content, word_count, metadata) VALUES (?, ?, 'verse', '<p>God so loved.</p>', 3, NULL)`, bind: [v(43, 3, 16), v(43, 3, 16)] });
  out['MHC.db'] = exportBytes(s, db);

  db = mk('Dictionary');
  info(db, { type: 'dictionary', abbr: 'WEBSTER', name: 'Webster', format: 'dictionary-module' });
  db.exec(`INSERT INTO dictionary_entry (entry_key, word, transliteration, pronunciation, part_of_speech, definition, etymology, related_words, metadata)
    VALUES ('love', 'love', NULL, 'luv', 'noun', 'A strong affection.', NULL, '[]', NULL)`);
  out['WEBSTER.db'] = exportBytes(s, db);

  db = mk('TopicalIndex');
  info(db, { type: 'topical_index', abbr: 'NAVE', name: "Nave's", format: 'topical-module' });
  db.exec(`INSERT INTO topic (topic_id, parent_topic_id, name, description, sort_order) VALUES (1, NULL, 'Love', 'Affection', 1);
    INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, sort_order, context)
    VALUES ('topic', 1, ${v(43, 3, 16)}, ${v(43, 3, 16)}, 'reference', 1, 'God so loved')`);
  out['NAVE.db'] = exportBytes(s, db);

  db = mk('CrossReference');
  info(db, { type: 'cross_reference', abbr: 'TSK', name: 'TSK', format: 'cross-reference-module' });
  db.exec(`INSERT INTO cross_reference_group (group_id, verse_id_start, verse_id_end, phrase, sort_order) VALUES (1, ${v(43, 3, 16)}, ${v(43, 3, 16)}, 'God so loved', 1);
    INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end, link_type, sort_order, context)
    VALUES ('cross_reference_group', 1, ${v(45, 5, 8)}, ${v(45, 5, 8)}, 'cross_reference', 1, 'love shown')`);
  out['TSK.db'] = exportBytes(s, db);

  // A module whose content is zstd with a dictionary: this build must report it unsupported, not crash.
  db = mk('Commentary');
  info(db, { type: 'commentary', abbr: 'ZDICT', name: 'Zstd Dictionary Commentary', format: 'commentary-module', compression: 'zstd' });
  db.exec({ sql: `INSERT INTO compression_dictionary (codec, dict_id, dict_blob) VALUES ('zstd', 1, ?)`, bind: [new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])] });
  out['ZDICT.db'] = exportBytes(s, db);

  return out;
}

/** In-memory stand-in for the sqlite-wasm SAH pool util: files are byte arrays, `OpfsSAHPoolDb` deserializes one. */
export function createFakePool(s: Sqlite3, files: Record<string, Uint8Array> = {}): SahPoolLike & { files: Map<string, Uint8Array>; opened: string[]; flagsSeen: string[]; exports: number } {
  const store = new Map<string, Uint8Array>(Object.entries(files).map(([k, b]) => [`/${k}`, b]));
  const opened: string[] = [];
  const flagsSeen: string[] = [];
  class PoolDb {
    constructor(arg: string | { filename: string; flags?: string }) {
      const name = typeof arg === 'string' ? arg : arg.filename;
      if (typeof arg !== 'string') flagsSeen.push(arg.flags ?? 'c');
      const bytes = store.get(name);
      if (typeof arg !== 'string' && arg.flags === 'r' && !bytes) throw new Error(`no such file: ${name}`);
      const db = new s.oo1.DB(':memory:');
      if (bytes) {
        const p = s.wasm.allocFromTypedArray(bytes);
        const rc = s.capi.sqlite3_deserialize(db.pointer!, 'main', p, bytes.length, bytes.length, s.capi.SQLITE_DESERIALIZE_FREEONCLOSE | s.capi.SQLITE_DESERIALIZE_RESIZEABLE);
        if (rc) throw new Error(`deserialize failed: ${rc}`);
      }
      opened.push(name);
      return db as never;
    }
  }
  return {
    files: store,
    opened,
    flagsSeen,
    exports: 0,
    OpfsSAHPoolDb: PoolDb as never,
    getFileNames: () => [...store.keys()],
    unlink: (n) => store.delete(n),
    reserveMinimumCapacity: async (n) => n,
    exportFile(n) {
      (this as unknown as { exports: number }).exports++;
      const b = store.get(n);
      if (!b) throw new Error('no such file');
      return b.slice();
    },
    importDb: async (name, data) => {
      const parts: Uint8Array[] = [];
      if (typeof data === 'function') {
        for (;;) {
          const c = await data();
          if (!c || (c as Uint8Array).length === 0) break;
          parts.push(new Uint8Array(c as Uint8Array));
        }
      } else parts.push(new Uint8Array(data));
      const total = parts.reduce((a, b) => a + b.length, 0);
      const all = new Uint8Array(total);
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      if (new TextDecoder('latin1').decode(all.subarray(0, 16)) !== 'SQLite format 3\u0000') throw new Error('Input does not contain an SQLite database header.');
      store.set(name, all);
      return total;
    },
  };
}
