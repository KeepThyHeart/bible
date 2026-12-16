package org.keepthyheart.bible.gate;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/** Capacitor's WebView client plus the {@link NetGate} and the picked-file route. */
public class GateWebViewClient extends BridgeWebViewClient {
  private final NetGate gate;
  private final Context context;

  public GateWebViewClient(Bridge bridge, NetGate gate) {
    super(bridge);
    this.gate = gate;
    this.context = bridge.getContext();
  }

  @Override
  public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
    Uri uri = request.getUrl();
    String url = uri.toString();
    if (!gate.allow(url, System.currentTimeMillis())) {
      return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked by the network gate", new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }
    String path = uri.getPath();
    if ("localhost".equals(uri.getHost()) && path != null && path.startsWith(PickedFiles.PREFIX)) {
      Uri src = PickedFiles.get(path.substring(PickedFiles.PREFIX.length()));
      if (src == null) return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
      try {
        InputStream in = context.getContentResolver().openInputStream(src);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("application/octet-stream", null, 200, "OK", headers, in);
      } catch (Exception e) {
        return new WebResourceResponse("text/plain", "utf-8", 500, "Cannot read the file", new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
      }
    }
    return super.shouldInterceptRequest(view, request);
  }
}
