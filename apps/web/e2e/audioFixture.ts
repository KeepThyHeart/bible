/**
 * The audio fixture for the e2e suite: one recorded chapter, John 3 in the KJV,
 * published the way a real build is (`index.json`, an immutable chapter manifest
 * and its audio file) under `<dataDir>/audio`, which the server serves at `/audio`
 * when `features.audio` is on.
 *
 * No other translation has a recording, which is also the state the app ships in:
 * the specs use ASV to see the "nothing can play this" case with zero recordings.
 * The audio is generated here rather than committed: a quiet tone, half a second
 * per verse, as a WAV (every browser the suite drives can play one).
 *
 * A speech engine is published beside it (`tts/piper`), but the fixture site config
 * names none, so only a spec that adds `FIXTURE_ENGINE` to `/api/config` has one. Its
 * runtime is two small stand-in modules with the interface of ONNX Runtime and the
 * phonemizer: the real page, worker and download code run, and the "voice" is a tone.
 */

import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

export const FIXTURE_MODULE = 'KJV';
export const FIXTURE_BOOK = 43;
export const FIXTURE_CHAPTER = 3;
export const FIXTURE_VERSES = 36;
/** Seconds of audio per verse. Long enough to observe the highlight move, short enough to keep the suite quick. */
export const FIXTURE_VERSE_SECONDS = 0.5;

const SAMPLE_RATE = 8000;

function wav(seconds: number): Buffer {
  const samples = Math.round(seconds * SAMPLE_RATE);
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE) * 1500), 44 + i * 2);
  return buf;
}

export const FIXTURE_ENGINE = {
  id: 'piper',
  enabled: true,
  assetBase: '/audio/tts/piper',
  voices: [{ id: 'fixture-voice', label: 'Fixture voice', language: 'en-US', files: ['voices/fixture.onnx', 'voices/fixture.onnx.json'], downloadBytes: 1_000_000 }],
};

const FAKE_ORT = `
export const env = { wasm: {} };
export class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
export const InferenceSession = {
  create: async () => ({
    run: async () => ({ output: { data: Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i / 3) * 0.05) } }),
  }),
};
`;
/** One line per sentence, as the real one prints them. */
const FAKE_PHONEMIZER = `
export default async (options) => ({
  callMain(args) {
    for (const _ of JSON.parse(args[args.indexOf('--input') + 1])) options.print(JSON.stringify({ phonemes: ['a'] }));
  },
});
`;

function writeEngineFixture(dataDir: string): void {
  const dir = join(dataDir, 'audio', 'tts', 'piper');
  mkdirSync(join(dir, 'runtime'), { recursive: true });
  mkdirSync(join(dir, 'voices'), { recursive: true });
  const files: Record<string, string> = {
    'runtime/ort.wasm.min.mjs': FAKE_ORT,
    'runtime/ort-wasm-simd-threaded.mjs': 'export default null;\n',
    'runtime/ort-wasm-simd-threaded.wasm': 'not used',
    'runtime/piper_phonemize.js': FAKE_PHONEMIZER,
    'runtime/piper_phonemize.wasm': 'not used',
    'runtime/piper_phonemize.data': 'not used',
    'voices/fixture.onnx': 'not used',
    'voices/fixture.onnx.json': JSON.stringify({ espeak: { voice: 'en-us' }, audio: { sample_rate: SAMPLE_RATE }, phoneme_id_map: { '^': [1], $: [2], _: [0], a: [3] } }),
  };
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
}

export function writeAudioFixture(dataDir: string): void {
  writeEngineFixture(dataDir);
  const chapterDir = join(dataDir, 'audio', 'v1', FIXTURE_MODULE, 'fixture', 'r1', String(FIXTURE_BOOK));
  mkdirSync(chapterDir, { recursive: true });
  const duration = FIXTURE_VERSES * FIXTURE_VERSE_SECONDS;
  const audio = wav(duration);
  const ccc = String(FIXTURE_CHAPTER).padStart(3, '0');
  writeFileSync(join(chapterDir, `${ccc}.wav`), audio);
  writeFileSync(join(chapterDir, `${ccc}.json`), JSON.stringify({
    schema: 'kth-audio-chapter/1',
    module: FIXTURE_MODULE,
    book: FIXTURE_BOOK,
    chapter: FIXTURE_CHAPTER,
    narrator: 'fixture',
    rev: 'r1',
    duration,
    files: [{ codec: 'pcm', mime: 'audio/wav', path: `${FIXTURE_BOOK}/${ccc}.wav`, bytes: audio.length }],
    verses: Array.from({ length: FIXTURE_VERSES }, (_, i) => [i + 1, i * FIXTURE_VERSE_SECONDS, (i + 1) * FIXTURE_VERSE_SECONDS]),
  }, null, 2));
  writeFileSync(join(dataDir, 'audio', 'v1', FIXTURE_MODULE, 'index.json'), JSON.stringify({
    schema: 'kth-audio-index/1',
    module: FIXTURE_MODULE,
    narrators: [{ id: 'fixture', label: 'Fixture narrator', language: 'en', rev: 'r1', books: [], chapters: { [String(FIXTURE_BOOK)]: [FIXTURE_CHAPTER] } }],
  }, null, 2));
}
