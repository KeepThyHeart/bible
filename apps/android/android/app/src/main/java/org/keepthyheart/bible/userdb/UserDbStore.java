package org.keepthyheart.bible.userdb;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The durable user database, kept by the native layer. The web side keeps a working copy in sqlite-wasm and ships every
 * committed top-level transaction here as one {@link #apply batch}: each batch runs in one SQLite transaction, with
 * WAL and {@code synchronous=FULL}, so a kill at any instant leaves either all of a batch or none of it, and the file
 * is never corrupt. At most the batches the web side had not yet been told about are lost.
 *
 * Pure Java over {@link SqlBackend}: no Android classes, so it is unit-testable on the JVM.
 */
public final class UserDbStore implements AutoCloseable {
  public static final class Stmt {
    public final String sql;
    public final Object[] args;

    public Stmt(String sql, Object[] args) {
      this.sql = sql;
      this.args = args == null ? new Object[0] : args;
    }
  }

  private final SqlBackend db;

  /** Applies the durability settings. Must be the first thing done to a freshly opened connection. */
  public UserDbStore(SqlBackend db) throws Exception {
    this.db = db;
    db.query("PRAGMA journal_mode = WAL", null);
    db.query("PRAGMA synchronous = FULL", null);
    db.query("PRAGMA foreign_keys = ON", null);
  }

  public String pragma(String name) throws Exception {
    List<Map<String, Object>> rows = db.query("PRAGMA " + name, null);
    return rows.isEmpty() ? null : String.valueOf(rows.get(0).values().iterator().next());
  }

  /** One transaction. Any failure rolls the whole batch back and rethrows. */
  public synchronized int apply(List<Stmt> batch) throws Exception {
    db.begin();
    try {
      for (Stmt s : batch) db.exec(s.sql, s.args);
      db.commit();
      return batch.size();
    } catch (Exception | Error e) {
      db.rollback();
      throw e;
    }
  }

  public synchronized boolean isEmpty() throws Exception {
    return db.query("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1", null).isEmpty();
  }

  /**
   * A byte-exact plaintext copy of the database, for the web side to deserialize, or null when it is empty.
   * Built in {@code scratch} (private, never backed up) and deleted before returning. Method: create the schema in a
   * new plaintext database (tables and indexes first), copy the rows of the ordinary tables, then add the triggers
   * (a trigger firing during the copy would write twice) and rebuild each full-text index. Virtual tables and their
   * shadow tables are never copied row by row.
   */
  public synchronized byte[] exportImage(File scratch) throws Exception {
    if (isEmpty()) return null;
    //noinspection ResultOfMethodCallIgnored
    scratch.delete();
    try (SqlBackend plain = db.openPlain(scratch)) {
      List<Map<String, Object>> master = db.query("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid", null);
      List<String> virtuals = new ArrayList<>();
      for (Map<String, Object> m : master) {
        String sql = String.valueOf(m.get("sql"));
        if ("table".equals(m.get("type")) && sql.toUpperCase().startsWith("CREATE VIRTUAL TABLE")) virtuals.add(String.valueOf(m.get("name")));
      }
      List<String> copy = new ArrayList<>();
      for (Map<String, Object> m : master) {
        String type = String.valueOf(m.get("type"));
        String name = String.valueOf(m.get("name"));
        String sql = String.valueOf(m.get("sql"));
        if (name.startsWith("sqlite_")) continue;
        boolean shadow = false;
        for (String v : virtuals) if (name.startsWith(v + "_")) shadow = true;
        if (shadow) continue;
        if ("table".equals(type)) {
          plain.exec(sql, null);
          if (!virtuals.contains(name)) copy.add(name);
        } else if ("index".equals(type)) {
          boolean onShadow = false;
          for (String v : virtuals) if (String.valueOf(m.get("tbl_name")).startsWith(v + "_")) onShadow = true;
          if (!onShadow) plain.exec(sql, null);
        }
      }
      plain.exec(db.attachSql("src"), null);
      plain.begin();
      for (String t : copy) plain.exec("INSERT INTO main.\"" + t + "\" SELECT * FROM src.\"" + t + "\"", null);
      plain.exec("DELETE FROM main.sqlite_sequence", null);
      plain.exec("INSERT INTO main.sqlite_sequence SELECT * FROM src.sqlite_sequence", null);
      plain.commit();
      plain.exec("DETACH DATABASE src", null);
      for (Map<String, Object> m : master) {
        if ("trigger".equals(m.get("type")) || "view".equals(m.get("type"))) plain.exec(String.valueOf(m.get("sql")), null);
      }
      for (String v : virtuals) plain.exec("INSERT INTO \"" + v + "\"(\"" + v + "\") VALUES('rebuild')", null);
      plain.query("PRAGMA journal_mode = DELETE", null); // fold the plaintext copy into one file
    }
    try {
      return readAll(scratch);
    } finally {
      //noinspection ResultOfMethodCallIgnored
      scratch.delete();
      new File(scratch.getPath() + "-wal").delete();
      new File(scratch.getPath() + "-shm").delete();
      new File(scratch.getPath() + "-journal").delete();
    }
  }

  private static byte[] readAll(File f) throws IOException {
    try (InputStream in = new FileInputStream(f)) {
      ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(f.length(), 16));
      byte[] buf = new byte[65536];
      int n;
      while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
      return out.toByteArray();
    }
  }

  @Override
  public synchronized void close() {
    db.close();
  }
}
