package org.keepthyheart.bible;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import org.keepthyheart.bible.gate.GateWebViewClient;
import org.keepthyheart.bible.gate.NetGate;

public class MainActivity extends BridgeActivity {
  /** One gate per process; NetGatePlugin drives it. */
  public static final NetGate GATE = new NetGate();

  private boolean store;

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // The neutral flavor's application id ends in ".neutral" (see app/build.gradle).
    store = !getPackageName().endsWith(".neutral");
    registerPlugin(UserDbPlugin.class);
    registerPlugin(SecretsPlugin.class);
    registerPlugin(NetGatePlugin.class);
    registerPlugin(FilesPlugin.class);
    registerPlugin(TtsFilePlugin.class);
    // Share-in and the widget feed are store-flavor features: the neutral app has neither (its JS side stays a no-op).
    if (store) {
      registerPlugin(IntentInPlugin.class);
      registerPlugin(WidgetPlugin.class);
    }
    IntentInPlugin.restored = savedInstanceState != null;
    super.onCreate(savedInstanceState);
    getBridge().setWebViewClient(new GateWebViewClient(getBridge(), GATE));
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    if (store) IntentInPlugin.onIntent(intent);
    // Consumed: a later re-creation of the activity must not handle the same share or widget tap again.
    setIntent(new Intent(Intent.ACTION_MAIN));
  }
}
