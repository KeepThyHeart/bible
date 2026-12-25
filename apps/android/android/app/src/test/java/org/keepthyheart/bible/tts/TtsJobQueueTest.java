package org.keepthyheart.bible.tts;

import static org.junit.Assert.*;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class TtsJobQueueTest {
  private static class Rec implements TtsJobQueue.Callback {
    final CountDownLatch latch = new CountDownLatch(1);
    volatile Object result;
    volatile String code;

    public void onOk(Object r) {
      result = r;
      latch.countDown();
    }

    public void onError(String c, String m) {
      code = c;
      latch.countDown();
    }
  }

  private static TtsJobQueue.Job immediate(final Object value, final List<String> log, final String name) {
    return new TtsJobQueue.Job() {
      public void start(TtsJobQueue.Done d) {
        log.add("start " + name);
        d.ok(value);
        log.add("end " + name);
      }

      public void cancel() {}
    };
  }

  @Test
  public void runsJobsSeriallyInOrder() throws Exception {
    TtsJobQueue q = new TtsJobQueue(2000);
    List<String> log = Collections.synchronizedList(new ArrayList<String>());
    Rec a = new Rec(), b = new Rec();
    q.submit(immediate("A", log, "a"), a);
    q.submit(immediate("B", log, "b"), b);
    assertTrue(b.latch.await(2, TimeUnit.SECONDS));
    assertEquals("A", a.result);
    assertEquals("B", b.result);
    assertEquals(List.of("start a", "end a", "start b", "end b"), log);
    q.close();
  }

  @Test
  public void timesOutAndCancelsThenContinues() throws Exception {
    TtsJobQueue q = new TtsJobQueue(100);
    final boolean[] cancelled = {false};
    Rec hung = new Rec(), next = new Rec();
    q.submit(new TtsJobQueue.Job() {
      public void start(TtsJobQueue.Done d) {}

      public void cancel() {
        cancelled[0] = true;
      }
    }, hung);
    q.submit(immediate("ok", new ArrayList<String>(), "n"), next);
    assertTrue(next.latch.await(3, TimeUnit.SECONDS));
    assertEquals("timeout", hung.code);
    assertTrue(cancelled[0]);
    assertEquals("ok", next.result);
    q.close();
  }

  @Test
  public void failureIsReported() throws Exception {
    TtsJobQueue q = new TtsJobQueue(1000);
    Rec r = new Rec();
    q.submit(new TtsJobQueue.Job() {
      public void start(TtsJobQueue.Done d) {
        d.fail("synth", "boom");
      }

      public void cancel() {}
    }, r);
    assertTrue(r.latch.await(2, TimeUnit.SECONDS));
    assertEquals("synth", r.code);
    q.close();
  }

  @Test
  public void throwingStartIsReported() throws Exception {
    TtsJobQueue q = new TtsJobQueue(1000);
    Rec r = new Rec();
    q.submit(new TtsJobQueue.Job() {
      public void start(TtsJobQueue.Done d) {
        throw new IllegalStateException("x");
      }

      public void cancel() {}
    }, r);
    assertTrue(r.latch.await(2, TimeUnit.SECONDS));
    assertEquals("error", r.code);
    q.close();
  }

  @Test
  public void sweepDeletesOnlyOldFiles() throws Exception {
    File dir = Files.createTempDirectory("tts").toFile();
    File old = new File(dir, "old.wav"), fresh = new File(dir, "fresh.wav");
    assertTrue(old.createNewFile());
    assertTrue(fresh.createNewFile());
    long now = System.currentTimeMillis();
    assertTrue(old.setLastModified(now - 20 * 60_000L));
    assertTrue(fresh.setLastModified(now - 60_000L));
    assertEquals(1, TtsJobQueue.sweep(dir, now, 10 * 60_000L));
    assertFalse(old.exists());
    assertTrue(fresh.exists());
    assertEquals(0, TtsJobQueue.sweep(new File(dir, "missing"), now, 1));
    fresh.delete();
    dir.delete();
  }

  @Test
  public void isInsideGuardsPaths() throws Exception {
    File dir = Files.createTempDirectory("tts").toFile();
    File f = new File(dir, "a.wav");
    assertTrue(f.createNewFile());
    assertTrue(TtsJobQueue.isInside(dir, f.getPath()));
    assertFalse(TtsJobQueue.isInside(dir, dir.getPath() + "/../x.wav"));
    assertFalse(TtsJobQueue.isInside(dir, "/etc/passwd"));
    f.delete();
    dir.delete();
  }

  @Test
  public void wavSampleRateReadsHeader() throws Exception {
    File f = File.createTempFile("hdr", ".wav");
    byte[] h = new byte[44];
    System.arraycopy("RIFF".getBytes(), 0, h, 0, 4);
    System.arraycopy("WAVE".getBytes(), 0, h, 8, 4);
    int sr = 22050;
    h[24] = (byte) sr;
    h[25] = (byte) (sr >> 8);
    h[26] = (byte) (sr >> 16);
    h[27] = (byte) (sr >> 24);
    Files.write(f.toPath(), h);
    assertEquals(22050, TtsJobQueue.wavSampleRate(f));
    Files.write(f.toPath(), new byte[10]);
    assertEquals(-1, TtsJobQueue.wavSampleRate(f));
    f.delete();
  }

  @Test
  public void cancelDropsQueuedJobAndStopsRunningOne() throws Exception {
    TtsJobQueue q = new TtsJobQueue(5000);
    final CountDownLatch started = new CountDownLatch(1);
    final boolean[] cancelled = {false};
    final boolean[] queuedRan = {false};
    Rec running = new Rec(), queued = new Rec(), after = new Rec();
    q.submit(new TtsJobQueue.Job() {
      public void start(TtsJobQueue.Done d) {
        started.countDown(); // never completes by itself
      }

      public void cancel() {
        cancelled[0] = true;
      }
    }, running, "run");
    q.submit(new TtsJobQueue.Job() {
      public void start(TtsJobQueue.Done d) {
        queuedRan[0] = true;
        d.ok("never");
      }

      public void cancel() {}
    }, queued, "queued");
    assertTrue(started.await(2, TimeUnit.SECONDS));
    assertTrue(q.cancel("queued"));
    assertTrue(queued.latch.await(2, TimeUnit.SECONDS));
    assertEquals("cancelled", queued.code);
    assertTrue(q.cancel("run"));
    assertTrue(running.latch.await(2, TimeUnit.SECONDS));
    assertEquals("cancelled", running.code);
    assertTrue(cancelled[0]);
    assertFalse(queuedRan[0]);
    assertFalse(q.cancel("nope"));
    q.submit(immediate("C", new ArrayList<String>(), "c"), after);
    assertTrue(after.latch.await(2, TimeUnit.SECONDS));
    assertEquals("C", after.result);
    q.close();
  }
}
