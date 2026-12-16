package org.keepthyheart.bible;

/** Pure helpers for the "WebView too old" check. */
public final class WebViewVersion {
  /**
   * The oldest Chromium major the bundled UI is built for: the web build targets Chrome 107 (Vite default), and
   * sqlite-wasm's in-memory database needs WebAssembly + BigInt (Chrome 85). Raised after spike P0.1 finds the real floor.
   */
  public static final int MIN_MAJOR = 107;

  private WebViewVersion() {}

  /** "120.0.6099.144" -> 120; null or garbage -> -1. */
  public static int major(String versionName) {
    if (versionName == null) return -1;
    int i = 0;
    while (i < versionName.length() && Character.isDigit(versionName.charAt(i))) i++;
    if (i == 0) return -1;
    try {
      return Integer.parseInt(versionName.substring(0, i));
    } catch (NumberFormatException e) {
      return -1;
    }
  }

  /** Unknown (-1) counts as too old: a missing WebView cannot run the app either. */
  public static boolean tooOld(int major) {
    return major < MIN_MAJOR;
  }
}
