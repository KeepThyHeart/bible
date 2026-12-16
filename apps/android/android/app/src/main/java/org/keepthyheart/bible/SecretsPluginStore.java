package org.keepthyheart.bible;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.regex.Pattern;

/**
 * Named secrets (the sync token, the unlocked account) as one AEAD blob per file in a private directory. The name is
 * bound to the blob as associated data, so a blob copied under another name does not decrypt. Pure Java over {@link Box}
 * (the Android build uses a Keystore-held AES-GCM key), so it is unit-testable on the JVM.
 */
public final class SecretsPluginStore {
  /** Authenticated encryption; {@code aad} is the secret's name. */
  public interface Box {
    byte[] seal(byte[] aad, byte[] plain) throws Exception;

    byte[] open(byte[] aad, byte[] sealed) throws Exception;
  }

  private static final Pattern NAME = Pattern.compile("[A-Za-z0-9._-]{1,64}");
  private static final String SUFFIX = ".sec";
  private final File dir;
  private final Box box;

  public SecretsPluginStore(File dir, Box box) {
    this.dir = dir;
    this.box = box;
  }

  private File file(String name) {
    if (name == null || !NAME.matcher(name).matches() || name.startsWith(".")) throw new IllegalArgumentException("bad secret name");
    return new File(dir, name + SUFFIX);
  }

  /** The secret, or null when there is none. A blob that does not decrypt throws (never returns garbage). */
  public synchronized byte[] get(String name) throws Exception {
    File f = file(name);
    if (!f.exists()) return null;
    return box.open(name.getBytes("UTF-8"), read(f));
  }

  public synchronized void set(String name, byte[] value) throws Exception {
    File f = file(name);
    if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create the secrets directory");
    byte[] sealed = box.seal(name.getBytes("UTF-8"), value);
    File tmp = new File(f.getPath() + ".tmp");
    try (FileOutputStream out = new FileOutputStream(tmp)) {
      out.write(sealed);
      out.getFD().sync();
    }
    if (!tmp.renameTo(f)) {
      //noinspection ResultOfMethodCallIgnored
      tmp.delete();
      throw new IOException("cannot store the secret");
    }
  }

  public synchronized void delete(String name) {
    //noinspection ResultOfMethodCallIgnored
    file(name).delete();
  }

  /** Sign-out wipe: every secret. */
  public synchronized void deleteAll() {
    File[] files = dir.listFiles();
    if (files == null) return;
    for (File f : files) {
      //noinspection ResultOfMethodCallIgnored
      f.delete();
    }
  }

  private static byte[] read(File f) throws IOException {
    try (FileInputStream in = new FileInputStream(f)) {
      byte[] b = new byte[(int) f.length()];
      int off = 0;
      while (off < b.length) {
        int r = in.read(b, off, b.length - off);
        if (r < 0) break;
        off += r;
      }
      return b;
    }
  }
}
