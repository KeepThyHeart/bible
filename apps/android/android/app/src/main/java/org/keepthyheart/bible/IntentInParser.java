package org.keepthyheart.bible;

/** Pure rules for what an incoming intent means to the web client. Kept free of Android classes for JVM tests. */
final class IntentInParser {
  static final String ACTION_SEND = "android.intent.action.SEND";
  static final String EXTRA_REF = "kth.ref";
  static final int MAX_TEXT = 4000;

  /** What the page should do: kind is "ref" (open a passage) or "text" (shared text, to search or parse). */
  static final class Pending {
    final String kind;
    final String value;

    Pending(String kind, String value) {
      this.kind = kind;
      this.value = value;
    }
  }

  private IntentInParser() {}

  /** Returns null when the intent carries nothing for the page. A widget reference wins over shared text. */
  static Pending parse(String action, String type, String sharedText, String refExtra) {
    if (refExtra != null && !refExtra.trim().isEmpty()) return new Pending("ref", refExtra.trim());
    if (ACTION_SEND.equals(action) && type != null && type.startsWith("text/") && sharedText != null) {
      String t = sharedText.trim();
      if (t.isEmpty()) return null;
      if (t.length() > MAX_TEXT) t = t.substring(0, MAX_TEXT);
      return new Pending("text", t);
    }
    return null;
  }
}
