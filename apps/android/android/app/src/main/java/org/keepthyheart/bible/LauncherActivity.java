package org.keepthyheart.bible;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The launcher entry. It looks at the installed WebView before the Capacitor activity creates one: a WebView that is
 * missing or too old would otherwise end in a blank page or a crash, so the user gets a plain native screen that says
 * what to update. No WebView is touched on this path.
 */
public class LauncherActivity extends Activity {
  private static final String WEBVIEW_PACKAGE = "com.google.android.webview";
  private static final String PLAY_URI = "market://details?id=" + WEBVIEW_PACKAGE;
  private static final String PLAY_WEB = "https://play.google.com/store/apps/details?id=" + WEBVIEW_PACKAGE;

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    int major = webViewMajor();
    if (!WebViewVersion.tooOld(major)) {
      Intent i = new Intent(this, MainActivity.class);
      i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      // This activity is exported, so its caller is untrusted: forward only a plain-text share, never other extras
      // (kth.ref is for our own widget, which targets MainActivity directly).
      Intent in = getIntent();
      if (in != null && Intent.ACTION_SEND.equals(in.getAction()) && "text/plain".equals(in.getType())) {
        try {
          String text = in.getStringExtra(Intent.EXTRA_TEXT);
          i.setAction(Intent.ACTION_SEND);
          i.setType("text/plain");
          if (text != null) i.putExtra(Intent.EXTRA_TEXT, text);
        } catch (RuntimeException ignored) {
          // malformed extras: open the app without the share
        }
      }
      startActivity(i);
      finish();
      return;
    }
    showUpdateScreen(major);
  }

  /** Chromium major of the WebView the system would use, or -1 when there is none. */
  private int webViewMajor() {
    try {
      PackageInfo info;
      if (Build.VERSION.SDK_INT >= 26) info = WebView.getCurrentWebViewPackage();
      else info = firstInstalled(WEBVIEW_PACKAGE, "com.android.webview", "com.android.chrome");
      return info == null ? -1 : WebViewVersion.major(info.versionName);
    } catch (Throwable t) {
      return -1;
    }
  }

  private PackageInfo firstInstalled(String... packages) {
    PackageManager pm = getPackageManager();
    for (String p : packages) {
      try {
        return pm.getPackageInfo(p, 0);
      } catch (PackageManager.NameNotFoundException ignored) {
        // try the next one
      }
    }
    return null;
  }

  private void showUpdateScreen(int major) {
    int pad = (int) (24 * getResources().getDisplayMetrics().density);
    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setGravity(Gravity.CENTER);
    root.setPadding(pad, pad, pad, pad);
    TextView title = new TextView(this);
    title.setText(R.string.webview_old_title);
    title.setTextSize(22);
    title.setGravity(Gravity.CENTER);
    TextView body = new TextView(this);
    body.setText(getString(R.string.webview_old_body, major < 0 ? "-" : String.valueOf(major), WebViewVersion.MIN_MAJOR));
    body.setTextSize(16);
    body.setGravity(Gravity.CENTER);
    body.setPadding(0, pad, 0, pad);
    Button update = new Button(this);
    update.setText(R.string.webview_old_button);
    update.setOnClickListener((View v) -> openPlay());
    root.addView(title);
    root.addView(body);
    root.addView(update);
    setContentView(root);
  }

  private void openPlay() {
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(PLAY_URI)));
    } catch (Exception e) {
      try {
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(PLAY_WEB)));
      } catch (Exception ignored) {
        // no store and no browser: the text still says what to do
      }
    }
  }
}
