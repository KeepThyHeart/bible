package org.keepthyheart.bible.userdb;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.security.KeyStore;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The database passphrase: 32 random bytes, encrypted with an AES-GCM key that never leaves the Android Keystore and
 * stored in the app's no-backup directory. The PIN-derived key of the neutral variant (P4) replaces this later.
 */
public final class KeyVault {
  private static final String ALIAS = "kth_userdb_wrap";
  private final File file;

  public KeyVault(File noBackupDir) {
    this.file = new File(noBackupDir, "userdb.key");
  }

  /** The raw key string for SQLCipher: x'<64 hex>'. Created on first use. */
  public synchronized String key() throws Exception {
    byte[] raw;
    if (file.exists()) raw = unwrap(read());
    else {
      raw = new byte[32];
      new SecureRandom().nextBytes(raw);
      write(wrap(raw));
    }
    StringBuilder sb = new StringBuilder("x'");
    for (byte b : raw) sb.append(String.format("%02x", b));
    return sb.append("'").toString();
  }

  public synchronized void delete() {
    //noinspection ResultOfMethodCallIgnored
    file.delete();
  }

  private SecretKey wrapKey() throws Exception {
    KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
    ks.load(null);
    if (!ks.containsAlias(ALIAS)) {
      KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
      g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .setKeySize(256)
          .build());
      g.generateKey();
    }
    return (SecretKey) ks.getKey(ALIAS, null);
  }

  private byte[] wrap(byte[] raw) throws Exception {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, wrapKey());
    byte[] iv = c.getIV();
    byte[] ct = c.doFinal(raw);
    byte[] out = new byte[1 + iv.length + ct.length];
    out[0] = (byte) iv.length;
    System.arraycopy(iv, 0, out, 1, iv.length);
    System.arraycopy(ct, 0, out, 1 + iv.length, ct.length);
    return out;
  }

  private byte[] unwrap(byte[] blob) throws Exception {
    int n = blob[0];
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE, wrapKey(), new GCMParameterSpec(128, blob, 1, n));
    return c.doFinal(blob, 1 + n, blob.length - 1 - n);
  }

  private byte[] read() throws Exception {
    try (FileInputStream in = new FileInputStream(file)) {
      byte[] b = new byte[(int) file.length()];
      int off = 0;
      while (off < b.length) {
        int r = in.read(b, off, b.length - off);
        if (r < 0) break;
        off += r;
      }
      return b;
    }
  }

  private void write(byte[] b) throws Exception {
    File tmp = new File(file.getPath() + ".tmp");
    try (FileOutputStream out = new FileOutputStream(tmp)) {
      out.write(b);
      out.getFD().sync();
    }
    if (!tmp.renameTo(file)) throw new java.io.IOException("cannot store the database key");
  }
}
