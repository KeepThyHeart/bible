package org.keepthyheart.bible.widget;

import java.util.ArrayList;
import java.util.List;

/**
 * Pure model of the widget's verse feed: a list of dated verses (the web client sends about 14 days ahead), stored as
 * one string in SharedPreferences. No Android classes, so it runs in JVM tests.
 */
public final class VotdStore {
  public static final int MAX_TEXT = 400;
  public static final int MAX_ENTRIES = 60;
  private static final char FIELD = '\u001f';
  private static final char RECORD = '\u001e';

  /** One verse for one local day. */
  public static final class Entry {
    public final String date; // YYYY-MM-DD, local
    public final String ref;
    public final String text;
    public final String module;

    public Entry(String date, String ref, String text, String module) {
      this.date = clean(date);
      this.ref = clean(ref);
      this.text = cap(clean(text));
      this.module = clean(module);
    }
  }

  private VotdStore() {}

  private static String clean(String s) {
    if (s == null) return "";
    return s.replace(FIELD, ' ').replace(RECORD, ' ').trim();
  }

  static String cap(String s) {
    if (s.length() <= MAX_TEXT) return s;
    int end = MAX_TEXT - 1;
    // do not split a surrogate pair
    if (Character.isHighSurrogate(s.charAt(end - 1))) end--;
    return s.substring(0, end).trim() + "…";
  }

  /** Entries with a plausible date, sorted by date, capped in number. */
  public static List<Entry> normalize(List<Entry> in) {
    List<Entry> out = new ArrayList<>();
    for (Entry e : in) {
      if (e.date.matches("\\d{4}-\\d{2}-\\d{2}") && !e.text.isEmpty()) out.add(e);
    }
    out.sort((a, b) -> a.date.compareTo(b.date));
    return out.size() > MAX_ENTRIES ? new ArrayList<>(out.subList(0, MAX_ENTRIES)) : out;
  }

  public static String serialize(List<Entry> entries) {
    StringBuilder sb = new StringBuilder();
    for (Entry e : normalize(entries)) {
      if (sb.length() > 0) sb.append(RECORD);
      sb.append(e.date).append(FIELD).append(e.ref).append(FIELD).append(e.text).append(FIELD).append(e.module);
    }
    return sb.toString();
  }

  public static List<Entry> parse(String raw) {
    List<Entry> out = new ArrayList<>();
    if (raw == null || raw.isEmpty()) return out;
    for (String rec : raw.split(String.valueOf(RECORD))) {
      String[] f = rec.split(String.valueOf(FIELD), -1);
      if (f.length >= 4) out.add(new Entry(f[0], f[1], f[2], f[3]));
    }
    return normalize(out);
  }

  /**
   * The entry for a local date: the exact day when present, else the latest earlier one (the feed ran out), else null.
   * A feed that only holds future days gives null.
   */
  public static Entry pick(List<Entry> entries, String date) {
    Entry best = null;
    for (Entry e : entries) {
      if (e.date.compareTo(date) <= 0 && (best == null || e.date.compareTo(best.date) >= 0)) best = e;
    }
    return best;
  }
}
