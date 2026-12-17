package org.keepthyheart.bible.tts;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Plain-Java serial job queue with a per-job timeout, plus WAV and temp-file helpers (JVM-testable). */
public class TtsJobQueue {
  /** Receives the outcome of a job. Only the first call counts. */
  public interface Done {
    void ok(Object result);

    void fail(String code, String message);
  }

  /** An asynchronous job: start() may return before the work finishes and must eventually call done. */
  public interface Job {
    void start(Done done);

    /** Called when the job timed out; stop the work and clean up. */
    void cancel();
  }

  /** Receives a job's outcome on the queue thread. */
  public interface Callback {
    void onOk(Object result);

    void onError(String code, String message);
  }

  private static final class Entry {
    final Job job;
    final Callback cb;
    final String key;

    Entry(Job job, Callback cb, String key) {
      this.job = job;
      this.cb = cb;
      this.key = key;
    }
  }

  private final long timeoutMs;
  private final LinkedBlockingQueue<Entry> queue = new LinkedBlockingQueue<>();
  private final Thread worker;
  private volatile boolean closed;
  private volatile Entry current;
  private volatile Done currentDone;

  public TtsJobQueue(long timeoutMs) {
    this.timeoutMs = timeoutMs;
    this.worker = new Thread(this::loop, "tts-job-queue");
    this.worker.setDaemon(true);
    this.worker.start();
  }

  public void submit(Job job, Callback cb) {
    submit(job, cb, null);
  }

  /** Like submit, with a key that cancel(key) can use to drop the job (queued) or stop it (running). */
  public void submit(Job job, Callback cb, String key) {
    if (closed) {
      cb.onError("closed", "queue closed");
      return;
    }
    queue.add(new Entry(job, cb, key));
  }

  /**
   * Drops the queued job with this key, or stops it when it is running (its callback gets code "cancelled").
   * Returns whether a job was found.
   */
  public boolean cancel(String key) {
    if (key == null) return false;
    for (Entry q : queue) {
      if (key.equals(q.key) && queue.remove(q)) {
        q.cb.onError("cancelled", "cancelled");
        return true;
      }
    }
    Entry c = current;
    Done d = currentDone;
    if (c != null && d != null && key.equals(c.key)) {
      d.fail("cancelled", "cancelled");
      try {
        c.job.cancel();
      } catch (RuntimeException ignored) {
        // best effort
      }
      return true;
    }
    return false;
  }

  public void close() {
    closed = true;
    worker.interrupt();
    Entry e;
    while ((e = queue.poll()) != null) e.cb.onError("closed", "queue closed");
  }

  private void loop() {
    while (!closed) {
      Entry e;
      try {
        e = queue.take();
      } catch (InterruptedException ex) {
        return;
      }
      runOne(e);
      current = null;
      currentDone = null;
    }
  }

  private void runOne(Entry e) {
    final CountDownLatch latch = new CountDownLatch(1);
    final AtomicBoolean finished = new AtomicBoolean(false);
    final Object[] result = new Object[1];
    final String[] err = new String[2];
    Done done = new Done() {
      @Override
      public void ok(Object r) {
        if (finished.compareAndSet(false, true)) {
          result[0] = r;
          latch.countDown();
        }
      }

      @Override
      public void fail(String code, String message) {
        if (finished.compareAndSet(false, true)) {
          err[0] = code;
          err[1] = message;
          latch.countDown();
        }
      }
    };
    current = e;
    currentDone = done;
    try {
      e.job.start(done);
      if (!latch.await(timeoutMs, TimeUnit.MILLISECONDS) && finished.compareAndSet(false, true)) {
        try {
          e.job.cancel();
        } catch (RuntimeException ignored) {
          // best effort
        }
        e.cb.onError("timeout", "synthesis timed out");
        return;
      }
    } catch (InterruptedException ex) {
      finished.set(true);
      e.job.cancel();
      e.cb.onError("closed", "queue closed");
      return;
    } catch (RuntimeException ex) {
      if (finished.compareAndSet(false, true)) {
        e.cb.onError("error", String.valueOf(ex.getMessage()));
        return;
      }
    }
    current = null;
    currentDone = null;
    if (err[0] != null) e.cb.onError(err[0], err[1]);
    else e.cb.onOk(result[0]);
  }

  /** Deletes regular files in dir last modified more than maxAgeMs before nowMs. Returns the count deleted. */
  public static int sweep(File dir, long nowMs, long maxAgeMs) {
    File[] files = dir.listFiles();
    if (files == null) return 0;
    int n = 0;
    for (File f : files) {
      if (f.isFile() && nowMs - f.lastModified() > maxAgeMs && f.delete()) n++;
    }
    return n;
  }

  /** True when path is a file directly inside dir (guards release() against arbitrary paths). */
  public static boolean isInside(File dir, String path) {
    try {
      File f = new File(path).getCanonicalFile();
      return dir.getCanonicalFile().equals(f.getParentFile());
    } catch (IOException e) {
      return false;
    }
  }

  /** Sample rate from a RIFF/WAVE header (little-endian uint32 at offset 24), or -1 when it is not one. */
  public static int wavSampleRate(File f) {
    byte[] h = new byte[28];
    try (InputStream in = new FileInputStream(f)) {
      int got = 0;
      while (got < h.length) {
        int r = in.read(h, got, h.length - got);
        if (r < 0) return -1;
        got += r;
      }
    } catch (IOException e) {
      return -1;
    }
    if (h[0] != 'R' || h[1] != 'I' || h[2] != 'F' || h[3] != 'F' || h[8] != 'W' || h[9] != 'A' || h[10] != 'V' || h[11] != 'E') {
      return -1;
    }
    return (h[24] & 0xff) | (h[25] & 0xff) << 8 | (h[26] & 0xff) << 16 | (h[27] & 0xff) << 24;
  }
}
