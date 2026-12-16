package org.keepthyheart.bible;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.keepthyheart.bible.widget.VotdStore;

/** The web client sends the next days' verses; the home-screen widget reads them from SharedPreferences. */
@CapacitorPlugin(name = "Widget")
public class WidgetPlugin extends Plugin {
  @PluginMethod
  public void setVerses(PluginCall call) {
    JSArray arr = call.getArray("verses");
    if (arr == null) {
      call.reject("verses required");
      return;
    }
    List<VotdStore.Entry> entries = new ArrayList<>();
    try {
      for (int i = 0; i < arr.length(); i++) {
        JSONObject o = arr.getJSONObject(i);
        entries.add(new VotdStore.Entry(o.optString("date"), o.optString("ref"), o.optString("text"), o.optString("module")));
      }
    } catch (Exception e) {
      call.reject("bad verses", e);
      return;
    }
    Context ctx = getContext();
    ctx.getSharedPreferences(VotdWidgetProvider.PREFS, Context.MODE_PRIVATE)
        .edit()
        .putString(VotdWidgetProvider.KEY_FEED, VotdStore.serialize(entries))
        .apply();
    VotdWidgetProvider.refreshAll(ctx);
    call.resolve(new JSObject());
  }

  @PluginMethod
  public void clear(PluginCall call) {
    SharedPreferences.Editor ed = getContext().getSharedPreferences(VotdWidgetProvider.PREFS, Context.MODE_PRIVATE).edit();
    ed.remove(VotdWidgetProvider.KEY_FEED).apply();
    VotdWidgetProvider.refreshAll(getContext());
    call.resolve(new JSObject());
  }
}
