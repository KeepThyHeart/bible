package org.keepthyheart.bible;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.keepthyheart.bible.gate.NetGate;

/** JS control of the native network gate (safety mode). The gate itself lives in {@link MainActivity}. */
@CapacitorPlugin(name = "NetGate")
public class NetGatePlugin extends Plugin {
  private NetGate gate() {
    return MainActivity.GATE;
  }

  @PluginMethod
  public void setEnabled(PluginCall call) {
    gate().setEnabled(Boolean.TRUE.equals(call.getBoolean("enabled", false)));
    call.resolve();
  }

  /** One-shot grant: the page asks after the user agreed to one online action. {@code ttlMs} defaults to 30 s. */
  @PluginMethod
  public void grant(PluginCall call) {
    gate().grant(call.getLong("ttlMs", 30_000L), System.currentTimeMillis());
    call.resolve();
  }

  @PluginMethod
  public void revoke(PluginCall call) {
    gate().revoke();
    call.resolve();
  }

  @PluginMethod
  public void stats(PluginCall call) {
    JSObject r = new JSObject();
    r.put("enabled", gate().isEnabled());
    r.put("blocked", gate().blockedCount());
    r.put("allowedExternal", gate().allowedExternalCount());
    call.resolve(r);
  }
}
