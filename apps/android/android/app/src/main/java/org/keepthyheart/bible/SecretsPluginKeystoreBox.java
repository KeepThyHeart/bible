package org.keepthyheart.bible;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** AES-GCM with a key that never leaves the Android Keystore. Blob: {@code ivLen | iv | ciphertext+tag}. */
final class SecretsPluginKeystoreBox implements SecretsPluginStore.Box {
  private static final String ALIAS = "kth_secrets_wrap";

  private SecretKey key() throws Exception {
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

  @Override
  public byte[] seal(byte[] aad, byte[] plain) throws Exception {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, key());
    c.updateAAD(aad);
    byte[] iv = c.getIV();
    byte[] ct = c.doFinal(plain);
    byte[] out = new byte[1 + iv.length + ct.length];
    out[0] = (byte) iv.length;
    System.arraycopy(iv, 0, out, 1, iv.length);
    System.arraycopy(ct, 0, out, 1 + iv.length, ct.length);
    return out;
  }

  @Override
  public byte[] open(byte[] aad, byte[] sealed) throws Exception {
    int n = sealed[0];
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, sealed, 1, n));
    c.updateAAD(aad);
    return c.doFinal(sealed, 1 + n, sealed.length - 1 - n);
  }
}
