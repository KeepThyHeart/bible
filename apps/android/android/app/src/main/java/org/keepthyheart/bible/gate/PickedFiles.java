package org.keepthyheart.bible.gate;

import android.net.Uri;
import java.util.concurrent.ConcurrentHashMap;

/** Files the user picked with the system file picker, served to the page as https://localhost/_picked/{id} (streamed, never copied through the bridge). */
public final class PickedFiles {
  public static final String PREFIX = "/_picked/";
  private static final ConcurrentHashMap<String, Uri> FILES = new ConcurrentHashMap<>();
  private static long counter = 0;

  private PickedFiles() {}

  public static synchronized String put(Uri uri) {
    String id = Long.toString(++counter, 36) + Long.toString(System.nanoTime() & 0xffffff, 36);
    FILES.put(id, uri);
    return id;
  }

  public static Uri get(String id) {
    return FILES.get(id);
  }

  public static void release(String id) {
    FILES.remove(id);
  }
}
