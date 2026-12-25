package org.keepthyheart.bible;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Small named secrets (the sync token, the unlocked account) sealed with an Android Keystore key and kept in no-backup
 * storage ({@link SecretsPluginStore}). Values cross the bridge as base64. Methods run one at a time, in order.
 */
@CapacitorPlugin(name = "Secrets")
public class SecretsPlugin extends Plugin {
  private final ExecutorService serial = Executors.newSingleThreadExecutor();
  private SecretsPluginStore store;

  private synchronized SecretsPluginStore store() {
    if (store == null) store = new SecretsPluginStore(new File(getContext().getNoBackupFilesDir(), "secrets"), new SecretsPluginKeystoreBox());
    return store;
  }

  /** {@code { name }} resolves {@code { value: base64 | null }}. */
  @PluginMethod
  public void get(PluginCall call) {
    serial.execute(() -> {
      try {
        byte[] v = store().get(call.getString("name"));
        JSObject r = new JSObject();
        r.put("value", v == null ? null : Base64.encodeToString(v, Base64.NO_WRAP));
        call.resolve(r);
      } catch (Exception e) {
        call.reject("get failed: " + e.getMessage(), e);
      }
    });
  }

  /** {@code { name, value: base64 }}. */
  @PluginMethod
  public void set(PluginCall call) {
    serial.execute(() -> {
      try {
        String value = call.getString("value");
        if (value == null) throw new IllegalArgumentException("value is required");
        store().set(call.getString("name"), Base64.decode(value, Base64.NO_WRAP));
        call.resolve();
      } catch (Exception e) {
        call.reject("set failed: " + e.getMessage(), e);
      }
    });
  }

  @PluginMethod
  public void delete(PluginCall call) {
    serial.execute(() -> {
      try {
        store().delete(call.getString("name"));
        call.resolve();
      } catch (Exception e) {
        call.reject("delete failed: " + e.getMessage(), e);
      }
    });
  }

  @PluginMethod
  public void deleteAll(PluginCall call) {
    serial.execute(() -> {
      try {
        store().deleteAll();
        call.resolve();
      } catch (Exception e) {
        call.reject("deleteAll failed: " + e.getMessage(), e);
      }
    });
  }
}
