package org.keepthyheart.bible.userdb;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * P0.6 kill test: a child process writes 4 MB transactions as fast as it can; we SIGKILL it at random moments (about
 * 40 times, on the same database file), then reopen and require: integrity_check ok, every batch whole (rows per batch
 * is 0 or 200: atomic), and every batch the child acknowledged is present (durable). Run on plain SQLite through JDBC;
 * SQLCipher has the same journaling code, so the settings carry over. The emulator run in the delivery repeats it on the device.
 */
public class KillMidWriteTest {
  @Rule public TemporaryFolder tmp = new TemporaryFolder();

  @Test
  public void killingTheWriterNeverCorruptsOrTearsABatch() throws Exception {
    File db = new File(tmp.getRoot(), "kill.db");
    String java = new File(System.getProperty("java.home"), "bin/java").getPath();
    Random rnd = new Random(42);
    int lastAck = 0;
    for (int round = 0; round < 15; round++) {
      ProcessBuilder pb = new ProcessBuilder(java, "-cp", System.getProperty("java.class.path"), KillWriter.class.getName(), db.getPath());
      pb.redirectErrorStream(true);
      Process p = pb.start();
      long killAt = System.nanoTime() + (500 + rnd.nextInt(1500)) * 1_000_000L;
      Thread killer = new Thread(() -> {
        try {
          Thread.sleep(Math.max(1, (killAt - System.nanoTime()) / 1_000_000L));
        } catch (InterruptedException ignored) {
          // fall through and kill
        }
        p.destroyForcibly();
      });
      killer.start();
      try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
        String line;
        while ((line = r.readLine()) != null) if (line.startsWith("ACK ")) lastAck = Math.max(lastAck, Integer.parseInt(line.substring(4).trim()));
      }
      p.waitFor();
      killer.join();
      check(db, lastAck, round);
    }
  }

  private static void check(File db, int lastAck, int round) throws Exception {
    try (SqlBackend b = new JdbcBackend(db)) {
      List<Map<String, Object>> ic = b.query("PRAGMA integrity_check", null);
      assertEquals("round " + round, "ok", String.valueOf(ic.get(0).values().iterator().next()));
      if (b.query("SELECT 1 FROM sqlite_master WHERE name = 'note'", null).isEmpty()) return; // killed before the first commit
      for (Map<String, Object> row : b.query("SELECT batch, COUNT(*) AS n FROM note GROUP BY batch", null)) {
        assertEquals("round " + round + " torn batch " + row.get("batch"), KillWriter.ROWS_PER_BATCH, ((Number) row.get("n")).intValue());
      }
      if (lastAck > 0) {
        long acked = ((Number) b.query("SELECT COUNT(DISTINCT batch) AS n FROM note WHERE batch <= " + lastAck, null).get(0).get("n")).longValue();
        assertEquals("round " + round + ": an acknowledged batch is missing", lastAck, acked);
      }
    }
  }
}
