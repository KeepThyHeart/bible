package org.keepthyheart.bible;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import org.keepthyheart.bible.gate.GateWebViewClient;
import org.keepthyheart.bible.gate.NetGate;

public class MainActivity extends BridgeActivity {
  /** One gate per process; NetGatePlugin drives it. */
  public static final NetGate GATE = new NetGate();

  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(UserDbPlugin.class);
    registerPlugin(SecretsPlugin.class);
    registerPlugin(NetGatePlugin.class);
    registerPlugin(FilesPlugin.class);
    registerPlugin(TtsFilePlugin.class);
    registerPlugin(IntentInPlugin.class);
    registerPlugin(WidgetPlugin.class);
    super.onCreate(savedInstanceState);
    getBridge().setWebViewClient(new GateWebViewClient(getBridge(), GATE));
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    IntentInPlugin.onIntent(intent);
  }
}
