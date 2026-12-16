package org.keepthyheart.bible;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class SecretsPluginStoreTest {
  @Rule public TemporaryFolder tmp = new TemporaryFolder();

  /** Same blob format as the Keystore box, with an in-memory key. */
  static final class JceBox implements SecretsPluginStore.Box {
    private final SecretKey key = new SecretKeySpec(new byte[32], "AES");

    @Override
    public byte[] seal(byte[] aad, byte[] plain) throws Exception {
      byte[] iv = new byte[12];
      new SecureRandom().nextBytes(iv);
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
      c.updateAAD(aad);
      byte[] ct = c.doFinal(plain);
      byte[] out = new byte[1 + iv.length + ct.length];
      out[0] = (byte) iv.length;
      System.arraycopy(iv, 0, out, 1, iv.length);
      System.arraycopy(ct, 0, out, 1 + iv.length, ct.length);
      return out;
    }

    @Override
    public byte[] open(byte[] aad, byte[] sealed) throws Exception {
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, sealed, 1, sealed[0]));
      c.updateAAD(aad);
      return c.doFinal(sealed, 1 + sealed[0], sealed.length - 1 - sealed[0]);
    }
  }

  private File dir;
  private SecretsPluginStore store;

  @Before
  public void setUp() throws Exception {
    dir = new File(tmp.getRoot(), "secrets");
    store = new SecretsPluginStore(dir, new JceBox());
  }

  private static byte[] bytes(String s) {
    return s.getBytes(java.nio.charset.StandardCharsets.UTF_8);
  }

  @Test
  public void roundTripsAndSurvivesANewInstance() throws Exception {
    assertNull(store.get("sync.token"));
    store.set("sync.token", bytes("tok-123"));
    assertArrayEquals(bytes("tok-123"), store.get("sync.token"));
    assertArrayEquals(bytes("tok-123"), new SecretsPluginStore(dir, new JceBox()).get("sync.token"));
    store.set("sync.token", bytes("tok-456")); // overwrite
    assertArrayEquals(bytes("tok-456"), store.get("sync.token"));
  }

  @Test
  public void emptyAndBinaryValuesRoundTrip() throws Exception {
    byte[] all = new byte[256];
    for (int i = 0; i < 256; i++) all[i] = (byte) i;
    store.set("sync.unlocked", all);
    store.set("sync.token", new byte[0]);
    assertArrayEquals(all, store.get("sync.unlocked"));
    assertArrayEquals(new byte[0], store.get("sync.token"));
  }

  @Test
  public void nothingOnDiskIsPlaintext() throws Exception {
    store.set("sync.token", bytes("super-secret-token-value"));
    for (File f : dir.listFiles()) {
      String raw = new String(Files.readAllBytes(f.toPath()), java.nio.charset.StandardCharsets.ISO_8859_1);
      assertFalse(raw.contains("super-secret-token-value"));
    }
  }

  @Test
  public void aBlobCopiedUnderAnotherNameDoesNotDecrypt() throws Exception {
    store.set("sync.token", bytes("tok"));
    Files.copy(new File(dir, "sync.token.sec").toPath(), new File(dir, "sync.unlocked.sec").toPath());
    try {
      store.get("sync.unlocked");
      fail("expected an authentication failure");
    } catch (Exception expected) {
      // AAD mismatch
    }
  }

  @Test
  public void aTamperedBlobThrowsInsteadOfReturningGarbage() throws Exception {
    store.set("sync.token", bytes("tok"));
    File f = new File(dir, "sync.token.sec");
    byte[] b = Files.readAllBytes(f.toPath());
    b[b.length - 1] ^= 1;
    Files.write(f.toPath(), b);
    try {
      store.get("sync.token");
      fail("expected an authentication failure");
    } catch (Exception expected) {
      // tag mismatch
    }
  }

  @Test
  public void deleteAndDeleteAll() throws Exception {
    store.set("sync.token", bytes("a"));
    store.set("sync.unlocked", bytes("b"));
    store.delete("sync.token");
    assertNull(store.get("sync.token"));
    assertArrayEquals(bytes("b"), store.get("sync.unlocked"));
    store.delete("sync.token"); // absent: no error
    store.deleteAll();
    assertNull(store.get("sync.unlocked"));
    assertTrue(dir.listFiles().length == 0);
    new SecretsPluginStore(new File(tmp.getRoot(), "never-created"), new JceBox()).deleteAll(); // no directory: no error
  }

  @Test
  public void rejectsNamesThatCouldEscapeTheDirectory() throws Exception {
    for (String bad : Arrays.asList("../x", "a/b", "", ".hidden", null)) {
      try {
        store.set(bad, bytes("x"));
        fail("accepted " + bad);
      } catch (IllegalArgumentException expected) {
        // rejected
      }
    }
  }
}
