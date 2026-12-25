package org.keepthyheart.bible.userdb;

import android.database.Cursor;
import java.io.File;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import net.zetetic.database.sqlcipher.SQLiteDatabase;

/** SQLCipher (net.zetetic:sqlcipher-android) connection. {@code key} is a raw key string like {@code x'64 hex chars'}, or "" for plaintext. */
public final class CipherBackend implements SqlBackend {
  static {
    System.loadLibrary("sqlcipher");
  }

  private final SQLiteDatabase db;
  private final File file;
  private final String key;

  public CipherBackend(File file, String key) {
    this.file = file;
    this.key = key;
    this.db = SQLiteDatabase.openOrCreateDatabase(file, key, null, null, null);
  }

  @Override
  public void exec(String sql, Object[] args) {
    if (args == null || args.length == 0) db.execSQL(sql);
    else db.execSQL(sql, args);
  }

  @Override
  public List<Map<String, Object>> query(String sql, Object[] args) {
    String[] sargs = null;
    if (args != null) {
      sargs = new String[args.length];
      for (int i = 0; i < args.length; i++) sargs[i] = String.valueOf(args[i]);
    }
    List<Map<String, Object>> out = new ArrayList<>();
    try (Cursor c = db.rawQuery(sql, sargs)) {
      while (c.moveToNext()) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (int i = 0; i < c.getColumnCount(); i++) {
          switch (c.getType(i)) {
            case Cursor.FIELD_TYPE_NULL: row.put(c.getColumnName(i), null); break;
            case Cursor.FIELD_TYPE_INTEGER: row.put(c.getColumnName(i), c.getLong(i)); break;
            case Cursor.FIELD_TYPE_FLOAT: row.put(c.getColumnName(i), c.getDouble(i)); break;
            case Cursor.FIELD_TYPE_BLOB: row.put(c.getColumnName(i), c.getBlob(i)); break;
            default: row.put(c.getColumnName(i), c.getString(i));
          }
        }
        out.add(row);
      }
    }
    return out;
  }

  @Override public void begin() { db.beginTransaction(); }

  @Override
  public void commit() {
    db.setTransactionSuccessful();
    db.endTransaction();
  }

  @Override
  public void rollback() {
    if (db.inTransaction()) db.endTransaction(); // no setTransactionSuccessful: rolls back
  }

  @Override
  public String attachSql(String alias) {
    return "ATTACH DATABASE '" + file.getPath().replace("'", "''") + "' AS " + alias + " KEY " + (key.isEmpty() ? "''" : "\"" + key + "\"");
  }

  @Override
  public SqlBackend openPlain(File f) {
    return new CipherBackend(f, "");
  }

  @Override
  public void close() {
    if (db.isOpen()) db.close();
  }
}
