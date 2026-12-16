package org.keepthyheart.bible;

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
    super.onCreate(savedInstanceState);
    getBridge().setWebViewClient(new GateWebViewClient(getBridge(), GATE));
  }
}
