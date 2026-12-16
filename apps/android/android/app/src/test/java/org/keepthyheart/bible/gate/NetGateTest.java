package org.keepthyheart.bible.gate;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NetGateTest {
  @Test
  public void offByDefaultAllowsEverything() {
    assertTrue(new NetGate().allow("https://example.com/x", 0));
  }

  @Test
  public void enabledBlocksEverythingButTheAppOrigin() {
    NetGate g = new NetGate();
    g.setEnabled(true);
    assertTrue(g.allow("https://localhost/index.html", 0));
    assertTrue(g.allow("https://localhost/_picked/abc", 0));
    assertFalse(g.allow("https://example.com/", 0));
    assertFalse(g.allow("http://localhost/", 0)); // cleartext is not the app origin
    assertFalse(g.allow("https://localhost.evil.com/", 0));
    assertFalse(g.allow("https://evil.com/?https://localhost/", 0));
    assertFalse(g.allow("not a url", 0));
    assertEquals(5, g.blockedCount());
  }

  @Test
  public void aGrantIsATimeWindowAndRevocable() {
    NetGate g = new NetGate();
    g.setEnabled(true);
    g.grant(1000, 10_000);
    assertTrue(g.allow("https://example.com/", 10_500));
    assertFalse(g.allow("https://example.com/", 11_001));
    g.grant(1000, 20_000);
    g.revoke();
    assertFalse(g.allow("https://example.com/", 20_001));
    assertEquals(1, g.allowedExternalCount());
  }

  @Test
  public void aGrantIsCappedAndEnablingClearsIt() {
    NetGate g = new NetGate();
    g.setEnabled(true);
    g.grant(10_000_000, 0);
    assertFalse(g.allow("https://example.com/", 121_000));
    g.grant(1000, 0);
    g.setEnabled(true);
    assertFalse(g.allow("https://example.com/", 1));
  }
}
