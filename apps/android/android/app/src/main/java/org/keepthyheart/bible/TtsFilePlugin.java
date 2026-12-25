package org.keepthyheart.bible;

import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.keepthyheart.bible.tts.TtsJobQueue;

/**
 * Offline text-to-speech into a WAV file in cacheDir/tts, for the audio player.
 * Voices that need the network are never offered (they would leak the text).
 */
@CapacitorPlugin(name = "TtsFile")
public class TtsFilePlugin extends Plugin {
  private static final long TIMEOUT_MS = 30_000L;
  private static final long SWEEP_AGE_MS = 10 * 60_000L;

  private final TtsJobQueue queue = new TtsJobQueue(TIMEOUT_MS);
  private final ConcurrentHashMap<String, TtsJobQueue.Done> pending = new ConcurrentHashMap<>();
  private final Object initLock = new Object();
  private TextToSpeech tts;
  private boolean ready;
  private boolean initFailed;
  private File dir;

  @Override
  public void load() {
    dir = new File(getContext().getCacheDir(), "tts");
    dir.mkdirs();
    TtsJobQueue.sweep(dir, System.currentTimeMillis(), SWEEP_AGE_MS);
  }

  @Override
  protected void handleOnDestroy() {
    queue.close();
    synchronized (initLock) {
      if (tts != null) tts.shutdown();
      tts = null;
      ready = false;
    }
  }

  /** Initialises the engine on first use; reports ok/fail through the job's Done. */
  private void withEngine(final TtsJobQueue.Done done, final Runnable then) {
    synchronized (initLock) {
      if (ready) {
        then.run();
        return;
      }
      if (initFailed) {
        // A failed init is not permanent (the user may have installed an engine since): start over.
        initFailed = false;
        if (tts != null) tts.shutdown();
        tts = null;
      }
      if (tts == null) {
        tts = new TextToSpeech(getContext(), status -> {
          synchronized (initLock) {
            if (status == TextToSpeech.SUCCESS) {
              ready = true;
              tts.setOnUtteranceProgressListener(listener);
            } else {
              initFailed = true;
            }
          }
          if (ready) then.run();
          else done.fail("engine", "no text-to-speech engine");
        });
        return;
      }
    }
    done.fail("engine", "text-to-speech is still starting");
  }

  private final UtteranceProgressListener listener = new UtteranceProgressListener() {
    @Override
    public void onStart(String id) {}

    @Override
    public void onDone(String id) {
      TtsJobQueue.Done d = pending.remove(id);
      if (d == null) return;
      File f = new File(dir, id + ".wav");
      int sr = TtsJobQueue.wavSampleRate(f);
      if (sr <= 0 || f.length() < 100) {
        f.delete();
        d.fail("synth", "empty or invalid audio");
        return;
      }
      JSObject r = new JSObject();
      r.put("path", f.getAbsolutePath());
      r.put("sampleRate", sr);
      d.ok(r);
    }

    @Override
    public void onError(String id) {
      fail(id);
    }

    @Override
    public void onError(String id, int errorCode) {
      fail(id);
    }

    private void fail(String id) {
      TtsJobQueue.Done d = pending.remove(id);
      new File(dir, id + ".wav").delete();
      if (d != null) d.fail("synth", "synthesis failed");
    }
  };

  @PluginMethod
  public void voices(final PluginCall call) {
    queue.submit(new TtsJobQueue.Job() {
      @Override
      public void start(final TtsJobQueue.Done done) {
        withEngine(done, () -> {
          try {
            JSArray arr = new JSArray();
            java.util.Set<Voice> vs = tts.getVoices();
            if (vs != null) {
              List<Voice> sorted = new ArrayList<>(vs);
              sorted.sort((a, b) -> a.getName().compareTo(b.getName()));
              for (Voice v : sorted) {
                if (v.isNetworkConnectionRequired()) continue;
                JSObject o = new JSObject();
                o.put("id", v.getName());
                o.put("name", v.getName());
                o.put("lang", v.getLocale().toLanguageTag());
                o.put("quality", v.getQuality());
                o.put("network", false);
                arr.put(o);
              }
            }
            JSObject r = new JSObject();
            r.put("voices", arr);
            done.ok(r);
          } catch (RuntimeException e) {
            done.fail("engine", String.valueOf(e.getMessage()));
          }
        });
      }

      @Override
      public void cancel() {}
    }, callback(call));
  }

  @PluginMethod
  public void synthesize(final PluginCall call) {
    final String text = call.getString("text", "");
    final String voiceId = call.getString("voiceId", "");
    final String lang = call.getString("lang", "");
    final Double rate = call.getDouble("rate", 1.0);
    if (text == null || text.trim().isEmpty()) {
      call.reject("empty text", "invalid");
      return;
    }
    // The caller's id lets cancel({id}) find the job; anything that is not a plain token gets a fresh one.
    final String jobId = call.getString("id", "");
    final String id = jobId != null && jobId.matches("[A-Za-z0-9_-]{1,64}") ? jobId : UUID.randomUUID().toString();
    if (dir != null) TtsJobQueue.sweep(dir, System.currentTimeMillis(), SWEEP_AGE_MS);
    final java.util.concurrent.atomic.AtomicBoolean cancelled = new java.util.concurrent.atomic.AtomicBoolean(false);
    queue.submit(new TtsJobQueue.Job() {
      @Override
      public void start(final TtsJobQueue.Done done) {
        withEngine(done, () -> {
          if (cancelled.get()) {
            done.fail("cancelled", "cancelled");
            return;
          }
          try {
            Voice chosen = null;
            java.util.Set<Voice> vs = tts.getVoices();
            if (vs != null) {
              for (Voice v : vs) {
                if (!v.isNetworkConnectionRequired() && v.getName().equals(voiceId)) chosen = v;
              }
            }
            if (chosen == null) {
              // Never fall back to the engine's default voice: it may synthesize over the network.
              done.fail("no-offline-voice", "No offline voice is installed for this language.");
              return;
            }
            tts.setVoice(chosen);
            tts.setSpeechRate((float) Math.max(0.5, Math.min(2.0, rate == null ? 1.0 : rate)));
            dir.mkdirs();
            pending.put(id, done);
            Bundle params = new Bundle();
            params.putBoolean(TextToSpeech.Engine.KEY_FEATURE_EMBEDDED_SYNTHESIS, true);
            int rc = tts.synthesizeToFile(text, params, new File(dir, id + ".wav"), id);
            if (rc != TextToSpeech.SUCCESS) {
              pending.remove(id);
              done.fail("synth", "synthesis could not start");
            }
          } catch (RuntimeException e) {
            pending.remove(id);
            done.fail("synth", String.valueOf(e.getMessage()));
          }
        });
      }

      @Override
      public void cancel() {
        cancelled.set(true);
        pending.remove(id);
        new File(dir, id + ".wav").delete();
        synchronized (initLock) {
          if (tts != null) tts.stop();
        }
      }
    }, callback(call), id);
  }

  /** Drops a queued synthesis, or stops the running one (its call rejects with code "cancelled"). */
  @PluginMethod
  public void cancel(PluginCall call) {
    queue.cancel(call.getString("id", ""));
    call.resolve();
  }

  @PluginMethod
  public void release(PluginCall call) {
    String path = call.getString("path", "");
    if (path != null && !path.isEmpty() && dir != null && TtsJobQueue.isInside(dir, path)) {
      new File(path).delete();
    }
    call.resolve();
  }

  private TtsJobQueue.Callback callback(final PluginCall call) {
    return new TtsJobQueue.Callback() {
      @Override
      public void onOk(Object result) {
        call.resolve((JSObject) result);
      }

      @Override
      public void onError(String code, String message) {
        call.reject(message, code);
      }
    };
  }
}
