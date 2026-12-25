package org.keepthyheart.bible;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Hands the page what launched it: a widget tap (extra kth.ref) or text shared from another app. A cold start is read
 * with takePending(); later intents arrive as an "intentIn" event from MainActivity.onNewIntent.
 */
@CapacitorPlugin(name = "IntentIn")
public class IntentInPlugin extends Plugin {
  private static IntentInPlugin instance;
  private static IntentInParser.Pending pending;
  /** Set by MainActivity: the activity is being restored, so its launch intent was handled already. */
  static volatile boolean restored;

  /** Called from MainActivity.onCreate (cold start) and onNewIntent. */
  public static synchronized void onIntent(Intent intent) {
    IntentInParser.Pending p = fromIntent(intent);
    if (p == null) return;
    if (instance != null && instance.hasListeners("intentIn")) {
      instance.notifyListeners("intentIn", toJs(p), true);
    } else {
      pending = p;
    }
  }

  static IntentInParser.Pending fromIntent(Intent intent) {
    if (intent == null) return null;
    return IntentInParser.parse(
        intent.getAction(), intent.getType(), intent.getStringExtra(Intent.EXTRA_TEXT), intent.getStringExtra(IntentInParser.EXTRA_REF));
  }

  private static JSObject toJs(IntentInParser.Pending p) {
    JSObject o = new JSObject();
    o.put("kind", p.kind);
    o.put("value", p.value);
    return o;
  }

  @Override
  public void load() {
    synchronized (IntentInPlugin.class) {
      instance = this;
      if (pending == null && !restored && getActivity() != null) {
        pending = fromIntent(getActivity().getIntent());
        getActivity().setIntent(new Intent(Intent.ACTION_MAIN)); // consumed
      }
    }
  }

  @PluginMethod
  public void takePending(PluginCall call) {
    JSObject r = new JSObject();
    synchronized (IntentInPlugin.class) {
      if (pending != null) {
        r.put("kind", pending.kind);
        r.put("value", pending.value);
        pending = null;
      }
    }
    call.resolve(r); // empty object when nothing is pending
  }
}
