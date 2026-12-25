package org.keepthyheart.bible;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.keepthyheart.bible.gate.PickedFiles;

/** System file picker (SAF). Returns a same-origin URL the page streams from (into OPFS for a module). */
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {
  @PluginMethod
  public void pick(PluginCall call) {
    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
    intent.addCategory(Intent.CATEGORY_OPENABLE);
    intent.setType("*/*");
    startActivityForResult(call, intent, "pickResult");
  }

  @ActivityCallback
  private void pickResult(PluginCall call, ActivityResult result) {
    if (call == null) return;
    if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
      call.reject("cancelled", "cancelled");
      return;
    }
    Uri uri = result.getData().getData();
    String name = null;
    long size = -1;
    try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
      if (c != null && c.moveToFirst()) {
        int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
        int s = c.getColumnIndex(OpenableColumns.SIZE);
        if (n >= 0) name = c.getString(n);
        if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
      }
    }
    String id = PickedFiles.put(uri);
    JSObject r = new JSObject();
    r.put("id", id);
    r.put("url", "https://localhost" + PickedFiles.PREFIX + id);
    r.put("name", name);
    r.put("size", size);
    call.resolve(r);
  }

  @PluginMethod
  public void release(PluginCall call) {
    PickedFiles.release(call.getString("id", ""));
    call.resolve();
  }
}
