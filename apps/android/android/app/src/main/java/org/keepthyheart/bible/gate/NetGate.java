package org.keepthyheart.bible.gate;

import java.net.URI;

/**
 * The hard network backstop (P0.4). While {@code enabled}, the WebView may load only the app's own origin
 * ({@code https://localhost}) unless a one-shot grant is open. A grant is a short time window opened by the page after
 * the user agreed to one online action (see NetGatePlugin); it is never persisted. Pure Java: unit-testable.
 */
public final class NetGate {
  public static final String APP_HOST = "localhost";

  private boolean enabled;
  private long grantUntil;
  private int blocked;
  private int allowedExternal;

  public synchronized void setEnabled(boolean on) {
    enabled = on;
    if (on) grantUntil = 0;
  }

  public synchronized boolean isEnabled() {
    return enabled;
  }

  /** Opens a grant for {@code ttlMs} (capped at 2 minutes). */
  public synchronized void grant(long ttlMs, long now) {
    grantUntil = now + Math.max(0, Math.min(ttlMs, 120_000));
  }

  public synchronized void revoke() {
    grantUntil = 0;
  }

  /** True when the request may go ahead. */
  public synchronized boolean allow(String url, long now) {
    if (isOwnOrigin(url)) return true;
    if (!enabled) return true;
    if (now < grantUntil) {
      allowedExternal++;
      return true;
    }
    blocked++;
    return false;
  }

  public synchronized int blockedCount() {
    return blocked;
  }

  public synchronized int allowedExternalCount() {
    return allowedExternal;
  }

  static boolean isOwnOrigin(String url) {
    try {
      URI u = new URI(url);
      return "https".equalsIgnoreCase(u.getScheme()) && APP_HOST.equalsIgnoreCase(u.getHost());
    } catch (Exception e) {
      return false;
    }
  }
}
