package org.keepthyheart.bible;

import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;
import org.keepthyheart.bible.userdb.CipherBackend;
import org.keepthyheart.bible.userdb.KeyVault;
import org.keepthyheart.bible.userdb.UserDbStore;

/**
 * Native, SQLCipher-encrypted store for the user's data (notes, highlights, plans ...). The page keeps a working copy
 * in sqlite-wasm and ships every committed transaction here ({@link UserDbStore}). Methods run one at a time, in order.
 */
@CapacitorPlugin(name = "UserDb")
public class UserDbPlugin extends Plugin {
  private static final String DB_NAME = "user.db";
  private final ExecutorService serial = Executors.newSingleThreadExecutor();
  private UserDbStore store;

  private File dbFile() {
    return new File(getContext().getNoBackupFilesDir(), DB_NAME);
  }

  private KeyVault vault() {
    return new KeyVault(getContext().getNoBackupFilesDir());
  }

  private UserDbStore ensure() throws Exception {
    if (store == null) store = new UserDbStore(new CipherBackend(dbFile(), vault().key()));
    return store;
  }

  /** Opens (creating if needed) and returns {@code { image: base64 | null, journalMode, synchronous, cipherVersion }}. */
  @PluginMethod
  public void open(PluginCall call) {
    serial.execute(() -> {
      try {
        UserDbStore s = ensure();
        File scratch = new File(getContext().getNoBackupFilesDir(), "export.tmp.db");
        byte[] image = s.exportImage(scratch);
        JSObject r = new JSObject();
        r.put("image", image == null ? null : Base64.encodeToString(image, Base64.NO_WRAP));
        r.put("journalMode", s.pragma("journal_mode"));
        r.put("synchronous", s.pragma("synchronous"));
        r.put("cipherVersion", s.pragma("cipher_version"));
        call.resolve(r);
      } catch (Exception e) {
        call.reject("open failed: " + e.getMessage(), e);
      }
    });
  }

  /** {@code statements: [{sql, params: [...]}]}: one transaction. A blob parameter is {@code {"b64": "..."}}. */
  @PluginMethod
  public void apply(PluginCall call) {
    serial.execute(() -> {
      try {
        JSArray arr = call.getArray("statements");
        List<UserDbStore.Stmt> batch = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
          JSONObject o = arr.getJSONObject(i);
          JSONArray p = o.optJSONArray("params");
          Object[] args = new Object[p == null ? 0 : p.length()];
          for (int j = 0; j < args.length; j++) args[j] = decode(p.get(j));
          batch.add(new UserDbStore.Stmt(o.getString("sql"), args));
        }
        int n = ensure().apply(batch);
        JSObject r = new JSObject();
        r.put("applied", n);
        call.resolve(r);
      } catch (Exception e) {
        call.reject("apply failed: " + e.getMessage(), e);
      }
    });
  }

  /** Closes and deletes the database, its journal files and its key (sign-out with wipe, quick wipe). */
  @PluginMethod
  public void wipe(PluginCall call) {
    serial.execute(() -> {
      try {
        if (store != null) store.close();
        store = null;
        File f = dbFile();
        for (String suffix : new String[] {"", "-wal", "-shm", "-journal"}) new File(f.getPath() + suffix).delete();
        vault().delete();
        call.resolve();
      } catch (Exception e) {
        call.reject("wipe failed: " + e.getMessage(), e);
      }
    });
  }

  static Object decode(Object v) throws Exception {
    if (v == null || v == JSONObject.NULL) return null;
    if (v instanceof JSONObject) return Base64.decode(((JSONObject) v).getString("b64"), Base64.NO_WRAP);
    if (v instanceof Boolean) return ((Boolean) v) ? 1L : 0L;
    if (v instanceof Integer) return ((Integer) v).longValue();
    return v; // Long, Double, String
  }
}
