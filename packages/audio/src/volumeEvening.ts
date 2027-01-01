/**
 * Volume evening: quiet readings made louder and loud ones held back, with a Web Audio gain and a limiter.
 *
 * A media element routed into an audio graph (`createMediaElementSource`) stays in it for good, and then:
 * - sound from another origin without permission is silence, with no error;
 * - on an iPhone the sound can stop when the screen locks.
 * So the graph has an element of its own (`EvenedElement`), made only while evening is on and dropped with it;
 * the plain element (`HtmlAudioOutput`) is never routed.
 */

/** Makes a reading about 10 dB louder (the limiter adds a little of its own); what then goes over the limit is held back. */
const GAIN = 2.5;
const LIMITER = { threshold: -6, knee: 6, ratio: 20, attack: 0.003, release: 0.25 } as const;
/** The graph is put to sleep when nothing has played for this long (it holds the sound device open). */
const SLEEP_MS = 30_000;
/** How long a sleeping graph may take to start before the browser is taken to have refused it. */
const WAKE_MS = 2_000;

interface EveningEnv {
  AudioContext?: unknown;
  navigator?: { userAgent?: string; maxTouchPoints?: number };
}

/** Whether evening can be offered: Web Audio is there, and this is no iPhone or iPad (an iPad says it is a Mac). */
export function canEvenVolume(env: EveningEnv = globalThis as EveningEnv): boolean {
  const ua = env.navigator?.userAgent ?? '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (env.navigator?.maxTouchPoints ?? 0) > 1);
  return typeof env.AudioContext === 'function' && !ios;
}

/** Only the page's own audio may be routed: a blob, or a file from the same origin. */
export function canRoute(url: string, pageUrl: string): boolean {
  try {
    const u = new URL(url, pageUrl);
    return u.protocol === 'blob:' || u.origin === new URL(pageUrl).origin;
  } catch { return false; }
}

export interface EvenedElement {
  readonly el: HTMLAudioElement;
  /** Play the element with the graph awake. Call it where `el.play()` would be called. */
  play(): Promise<void>;
  /** Close the graph and empty the element. */
  dispose(): void;
}

/** An element routed through the gain and the limiter. Throws when the browser will not build the graph. */
export function createEvenedElement(el: HTMLAudioElement = new Audio(), ctx: AudioContext = new AudioContext()): EvenedElement {
  // An address of ours may redirect to another origin: with this it fails to load, rather than playing silence.
  el.crossOrigin = 'anonymous';
  const source = ctx.createMediaElementSource(el);
  const gain = ctx.createGain();
  gain.gain.value = GAIN;
  const limiter = ctx.createDynamicsCompressor();
  for (const [name, value] of Object.entries(LIMITER)) limiter[name as keyof typeof LIMITER].value = value;
  source.connect(gain);
  gain.connect(limiter);
  limiter.connect(ctx.destination);

  let sleep: ReturnType<typeof setTimeout> | undefined;
  const onPause = (): void => {
    clearTimeout(sleep);
    sleep = setTimeout(() => { if (el.paused && ctx.state === 'running') ctx.suspend().catch(() => {}); }, SLEEP_MS);
  };
  // The system may stop the graph under a playing element (another app takes the sound).
  const onState = (): void => { if (!el.paused && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); };
  el.addEventListener('pause', onPause);
  ctx.addEventListener('statechange', onState);

  /** Without a tap the browser may leave `resume()` unanswered: that is a refusal to play, not a wait. */
  let waking: Promise<void> | null = null; // one for all who wait: each must hear a refusal
  const wake = (): Promise<void> => {
    if (ctx.state === 'running') return Promise.resolve();
    if (waking) { ctx.resume().catch(() => {}); return waking; } // asked again: this time it may be a tap
    waking = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (el.paused) { resolve(); return; } // paused or replaced meanwhile: nothing was refused
        el.pause();
        reject(Object.assign(new Error('The browser did not start the audio graph.'), { name: 'NotAllowedError' }));
      }, WAKE_MS);
      ctx.resume().then(resolve, reject).finally(() => clearTimeout(timer));
    }).finally(() => { waking = null; });
    return waking;
  };

  return {
    el,
    async play() {
      clearTimeout(sleep);
      await Promise.all([el.play(), wake()]);
    },
    dispose() {
      clearTimeout(sleep);
      el.removeEventListener('pause', onPause);
      ctx.removeEventListener('statechange', onState);
      el.pause();
      el.removeAttribute('src');
      el.load();
      source.disconnect();
      if (ctx.state !== 'closed') ctx.close().catch(() => {});
    },
  };
}
