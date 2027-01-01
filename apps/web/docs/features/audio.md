# Audio Bible

**Last verified:** task 0223, on branch `feature/audio-desktop` (the engine moved to `packages/audio`, shared with the desktop app; see `apps/desktop/docs/features/audio.md`)

Listening to a chapter: pre-generated recordings where an installation has them, and on-device text-to-speech (Piper) for everything else. Both channels sit behind one player and a set of interfaces, so any part that renders, fetches, caches or times audio can be replaced without touching the rest.

**Off by default.** The feature is the shared `audio` flag (`isEnabled('audio')`, `FEATURE_FLAGS`): switched on with `features.audio: true` in `site-config.json`, or `BIBLE_FEATURE_FLAGS=audio` in development. Until then the server mounts no `/audio` route, `/api/config` carries no `audio` block, the client never loads the player, providers or engines (the `audio` feature module activates on Study's reader boot and only while the flag is on; the host holds no audio UI, only generic slots the module fills), and the strict Content-Security-Policy is unchanged.

**With zero recordings it still works.** No translation has recordings yet. With no recordings and no engine, the Listen button is disabled with a tooltip saying why. With an engine configured, on-device speech plays any translation whose language it has a voice for. A recording, when one exists, is preferred automatically.

## How it fits together

```
 Bible toolbar "Listen"  -->  audioStore  --> AudioSourceResolver --> providers (recorded, tts:piper, ...)
 transport bar / phone player      |                                        |
 player gear (all settings)        +--> AudioPlayer --> HtmlAudioOutput     +--> IChapterAudio (segments per verse)
                                   |         +--> MediaSessionBridge
                                   +--> follow store (the verse being read) --> highlight + auto-scroll only
```

- **Providers.** `RecordedAudioProvider` plays a published chapter file with verse timings. `TtsAudioProvider` (one per enabled engine, id `tts:<engine>`) asks an `ITtsEngine` to synthesize verse by verse ahead of the playhead and hands the player one WAV per verse. The player does not know which it has.
- **Resolver.** Chooses a provider for a translation: the reader's choice for that translation, else their global choice when usable, else a recording, else the first engine that can speak the language. `sourceStatus()` lists every provider with why an unusable one cannot play (for the source control).
- **Store.** `audioStore` owns preferences, the gates (battery, download), the resolved source, and mirrors player state for components. The fast-changing position and the verse being read live in two small side stores, so a position tick re-renders only the progress bar.
- **Follow-along is a highlight only.** The verse being read gets `verse--playing` (the selection's fill, `--highlight-bg`, the same look as a verse reached by a cross-reference; an inline-start rule ran into the text; the font size and weight never change, so nothing reflows) and, if `autoScroll` is on, the pane scrolls to it (pausing for a few seconds after the reader scrolls). It **never** selects the verse, never changes `studyVerse`, never makes the Study or Commentary panes refresh, and never pushes a history entry. Those change only when the reader clicks or selects a verse. Play starts at the selected verse. When reading moves into the next chapter the page is turned with `navigateTo(..., { follow: true })`, which leaves the selection alone as well. If the reader navigates the playing tab elsewhere, closes it, or changes its translation, playback stops or restarts in the new translation from the same verse.
- **All settings are in the player's gear** (`AudioQuickSettings`: a popover on desktop, a bottom sheet on the phone). There is no Audio tab in Preferences. Top to bottom: **Voice**, one select with recordings first ("Recording (recommended)") then each engine ("Generated · Piper"); an unusable entry is disabled and the reason is written under the select (phones have no tooltips). The choice is the reader's default for every translation (`prefs.source`; picking clears that translation's own override); a translation without the chosen source falls back on its own (the resolver's order). The stored value keeps the core contract (`auto`, `recorded`, `tts:<engine>`); `auto` shows as whatever it plays. Under a generated choice only: the speaker select (two or more voices), the voice's size and whether it is on this device, with Remove. Then the "while playing" switches (highlight, auto-scroll, chapter intro), the player style (desktop), offline downloads, and clearing cached recordings when there are any.
- **Repeat and Continue are switches on the player** (`PlaybackToggles`: on/off switches captioned "Repeat" and "Continue", like an "Autoplay" switch; hovering says what each does, and pressing flashes what it now does, since phones have no hover). Continue is disabled while a typed list plays (the passages decide).
- **Repeat** is one switch (`passageLoop` `once` ↔ `list`) and repeats what is being read: a typed list repeats the list; a chapter repeats with Continue off, and with Continue on the reading goes on to the end of the book and starts the book again. A stored `passage` (older builds) still repeats the one passage or chapter.
- **Downloads link only where it helps**: Settings offers "Download audio…" only when a recording can play for the translation or audio is already saved; the settings panel shows "Getting ready" until the sources are known (answers are remembered per translation), so it appears whole instead of growing under the pointer.
- **Playlist is behind a button** (`PassagesButton`, captioned "Playlist"). By default the player reads the current chapter, and the panel opens straight into one text box ("Ps 23; Rom 8:28-39") with Save (which plays the list) and Cancel, and a plain message for a reference that is not understood. While a typed list is set the panel shows it read-only with an edit (pencil) button, and "Just John 3" returns to the chapter.
- **When a chapter has been read to its end** (nobody continued it), `audioStore.finished` holds it and `AudioFinished` offers the next chapter ("Finished John 3 · ▶ Play John 4 · ×"): in place of the phone's mini-player, and as the desktop bar's strip. The next chapter turns the page first, then plays; the next play or the × clears it. A stop is not a finish.
- **Desktop has a simple player and a full player.** The simple player (default) is a bar under the Bible toolbar, like the phone's mini-player: skip and play buttons, progress, the chapter, Settings (⚙, the same settings panel), pop out (↗) and stop. Pop out opens the full player, a panel at the bottom corner: like the phone's full player but with no verse pane, since the Bible text is on screen beside it, and the same bar of tiles (Speed, Repeat, Continue, Playlist, Settings) along its bottom; minimise (_) docks it back. The choice is remembered (`playerStyle`); there is no separate setting for it. While a verse is being read, it is the only highlighted verse in that pane: the study verse loses its fill until playback stops.
- **In the playing tab, a clicked verse is read next** (`verseClicks.ts`): clicking a verse of the chapter being read moves the reading there, so the clicked verse and the verse being read are one highlight. To study elsewhere while listening, open another tab.
- **Downloads default to the book being read.** The downloads dialog selects the current book when it opens and shows it first; every other book (and Whole Bible) is under "Other books", since few readers need the whole Bible offline.
- **Saved audio is easy to find offline** (`lib/offlineAudio.ts`, `AudioOfflineChoices`): a record in localStorage of the translations and books with recorded audio on the device, rewritten whenever the downloads dialog has read a translation's books (so an evicted download corrects itself). While offline, the player's notice ("no audio for this translation") lists them ("KJV · Genesis, John"); pressing one switches the tab to that translation (and a saved book if needed) and plays. The settings list them at any time, and the dialog's translation picker says "3 books offline".
- **The Bible toolbar has Play only** (phone and desktop; the playlist is inside the player). **Phone:** Play opens the full-screen `AudioPlayerScreen` (a dialog: focus moves in and back, Escape and the Android Back button close it, playback continues): reference, a bounded verse pane, progress, transport, and, flush with the bottom and sides of the screen, one bar of five equal tiles split by thin gray dividers (the playlist opens above it): Speed (the rate, "1.0×", over "Speed"; it opens the speed list), Repeat, Continue, Playlist and Settings, each captioned. There is no Stop: the chevron minimises, and the mini-player's close button stops. The voice under the title ("Generated · Joe ▾") and the Settings button open the same settings in a `BottomSheet` (Back closes the sheet before the player). A mini-player shows above the bottom bar in every view. `audioStore.layout` is set by `DesktopApp` and `MobileApp`.
- **The verse pane** (`AudioVersePane`, shared by the phone player and the pop-up) is a bounded, scrolling list drawn with the Bible pane's own `VerseRenderer` (words of Christ in red, headings, divine names). The verse being read is highlighted and held on an anchor line (`centreScroll.ts`: the middle of the pane on the phone, a third down in the desktop pop-up) without any size or weight change. Spacers above the first and below the last verse let those two reach the line as well. The reader can scroll it (following pauses for 8 s and a "Back to verse N" button appears; `useUserScrollIntent`) and tap or click a verse (or use Up/Down/Home/End and Enter) to move the reading there (`audioStore.jumpToVerse`). That never changes `studyVerse` or the Study/Commentary panes; when the reader's selection is in the playing chapter and differs from the verse being read, a "Read from 3:16" button moves playback to it. Clicking a verse in the main Bible pane while audio plays selects it as usual and does not move playback.
- **Gates.** Before the first sound of a play: on a phone, one notice per engine per device says speech costs battery (and, when the voice is not downloaded yet, its size: "Download and play"); on any layout a not-yet-downloaded voice asks before downloading. Nothing is downloaded or played until the reader confirms.
- **Errors and notices** are shown inline in the same status line on both layouts (the app has no toast): retry, resume (autoplay blocked), "use on-device speech" (only when an engine exists for the language), and a dismissable notice when a preference could not be honoured.

## Configuration

`site-config.json` (see `apps/web/config/site-config.example.json` and the schema):

```json
{
  "features": { "audio": true },
  "audio": {
    "dir": "audio",
    "base": "/audio",
    "recorded": true,
    "tts": {
      "engines": [{
        "id": "piper", "enabled": true,
        "defaultVoices": { "en": "en_US-amy-low" },
        "voices": [{ "id": "en_US-amy-low", "label": "Amy", "language": "en-US", "quality": "low",
                     "downloadBytes": 63104526, "files": ["voices/en_US-amy-low.onnx", "voices/en_US-amy-low.onnx.json"] }]
      }]
    }
  }
}
```

`dir` is the directory served at `/audio` (relative to the data directory). `base` is where the client looks for recordings: `/audio` (this server) or an https origin the operator opted in to (then added to the CSP's `media-src` and `connect-src`, and nothing else is). An engine's `assetBase` defaults to `<base>/tts/<id>`. Voice `files` are relative to it and may not leave it. Both the server and the client normalize the block with the same function (`parseAudioSiteConfig`), so a broken entry loses that entry, not the feature. A `/`-relative base is served under the app's own base path when the app is hosted under a sub-path.

## Hosting layout (under `<data>/audio`, served at `/audio`)

```
v1/{module}/index.json                                  per-translation index (mutable, short cache)
v1/{module}/{narrator}/{rev}/{book}/{ccc}.json          chapter manifest (immutable)
v1/{module}/{narrator}/{rev}/{book}/{ccc}.ogg|.mp3|...  chapter audio (immutable, Range requests)
tts/{engine}/...                                        an engine's runtime and voice files
pronunciation/{locale|language}/{lexicon|MODULE}.json  pronunciation corrections for on-device speech (see audio-pronunciation.md)
```

Only `v1`, `tts` and `pronunciation` are served, dotfiles and `..` are refused, a miss is a real 404 (never the SPA shell), and there are no directory listings. `express.static` provides Range support, which starting a chapter mid-way and seeking need.

**Index** (`kth-audio-index/1`): `{ module, narrators: [{ id, label, language, rev, books: [book numbers fully recorded], chapters?: { "43": [3, 4] } }] }`.

**Chapter manifest** (`kth-audio-chapter/1`): `{ module, book, chapter, narrator, rev, textHash?, duration, files: [{ codec, mime, path, bytes, sha256? }], intro?: [start, end], verses: [[verse, start, end], ...] }`. `path` is relative to the chapter's directory (`43/003.ogg`). The player uses the first file whose MIME type the browser can play (`canPlayType`), so a build with Ogg Opus first and an MP3 second works on every browser. Psalm titles are verse 0. Validators and JSON Schemas are in `packages/core/src/audio/manifest.ts` and `manifestSchema.ts`; the e2e fixture (`e2e/audioFixture.ts`) is a worked example.

## Generating recordings

`tools/audio-build` (`@bible/audio-build`, `pnpm audio:build`, README beside it) pre-renders translations into exactly the tree above. It lives in this repo, not in `bible-scripts`, on purpose: the text sent to the engine must be exactly what on-device speech uses, or recordings and live speech would differ and the verse timings would drift. So it shares code with the player instead of copying it: `TextPreparer` and the pure Piper phoneme mapping (`piperPhonemes.ts`) are in `packages/core/src/audio/`, the manifests are built with core's types and checked with core's validators before they are written, text is read with core's `BibleRepository`, and the engines implement core's `ITtsEngine`.

```bash
pnpm build:core && pnpm --filter @bible/audio-build run build
pnpm audio:build --module=KJV --engine=kokoro --voice=am_michael --chapters=JHN.3,PSA.23
pnpm audio:build --module=KJV --engine=piper --voice=en_US-amy-low --books=JHN --formats=opus
pnpm audio:build --module=KJV --engine=kokoro --dry-run     # list chapters and an estimate, load no model
```

- **Engines.** Kokoro-82M (Apache-2.0, CPU, q8 by default, `--quantization=fp32` to change) through `kokoro-js` and `onnxruntime-node`, and native Piper with the same voice files as `fetch:piper`, the same espeak-ng phonemizer build and the same phoneme-id mapping as the browser. A test feeds both the browser handler and the native engine the same verses and asserts the model inputs are identical. A third engine is an `EngineDefinition` and one registry line. Models and voices go to `--cache-dir` (default `~/.cache/bible-audio-build`), never into git.
- **Per chapter.** The intro ("John, chapter 3.", span in `intro`) and each verse (Psalm titles are verse 0) are synthesized on their own and joined with a 350 ms gap (700 ms after the intro, both configurable). `[verse, start, end]` come from sample counts, so they are exact. Ogg Opus (32 kbps mono, preferred) and MP3 (64 kbps mono) are encoded with ffmpeg. The manifest carries `bytes`, `sha256`, `duration`, `textHash` and a `build` record (engine, model, voice, speed, gaps).
- **Resume.** A chapter is skipped when its manifest validates and its `textHash`, `build` record and files all match; a changed voice (a new narrator), speed, gap, model or text renders again, and `--force` renders everything selected. Files are written under a temp name and renamed, the manifest last, so an interrupted run leaves nothing that looks finished.
- **Index and licences.** After a run `index.json` is rebuilt from the manifests on disk (`books` for fully recorded books, `chapters` for partial ones; other narrators' entries are kept). Each narrator entry has a `provenance` block: engine, model, voice and the translation's text, with licences and attribution. The tool refuses a module whose metadata does not allow audio derivatives unless `--i-have-rights` is passed.
- **Speed and memory.** `--jobs` runs worker threads, each with its own model (about 700 MB for Kokoro q8). The real-time factors measured on the development machine are in the tool README.

Anything else that writes files in this layout will be played just the same.

## On-device speech: Piper

Piper runs in a module Web Worker with ONNX Runtime Web and the espeak-ng phonemizer. The upstream library loads all of these from cdnjs, jsDelivr and huggingface.co, which the CSP blocks (and the privacy default forbids), so **everything is self-hosted** under `<audio dir>/tts/piper/`:

```
runtime/ort.wasm.min.mjs, ort-wasm-simd-threaded.mjs, ort-wasm-simd-threaded.wasm     ONNX Runtime Web 1.22.0 (MIT)
runtime/piper_phonemize.js (wrapped as an ES module), .wasm, .data                    @diffusionstudio/piper-wasm 1.0.0 (MIT; espeak-ng is GPL-3.0)
voices/<voice>.onnx and <voice>.onnx.json                                             rhasspy/piper-voices (each voice has its own licence: check its MODEL_CARD)
```

Install them with the script, then paste the config block it prints:

```bash
pnpm --filter @bible/web run fetch:piper --voice=en_US-amy-low --voice=es_ES-davefx-medium
pnpm --filter @bible/web run fetch:piper --runtime-only
node apps/web/scripts/fetch-piper-assets.mjs --dest=/srv/bible/data/audio --voice=en_US-hfc_female-medium
```

`BIBLE_DATA_DIR` is honoured as by the server; `PIPER_VOICES_BASE` points at another voices mirror; `FORCE_PIPER_FETCH=1` re-downloads. The runtime is about 29 MB and a medium voice about 60 MB; the client downloads them once, on the first play (after the reader confirms), into the `tts-models-v1` cache.

How it works, and the gotchas that were paid for:

- The worker maps the phonemizer's `phonemes` through the **voice's own `phoneme_id_map`** (BOS, PAD, then each phoneme followed by PAD, then EOS, per sentence). The `phoneme_ids` the phonemizer prints use a default table and fail for voices with another symbol table (`en_US-amy-low` has 130 symbols): `vits-web` works around this only for the voices it was tested with. Text is split into sentences so each gets its own boundaries.
- Speed is `length_scale / rate` (no pitch artefacts). ONNX Runtime and the phonemizer get their wasm bytes from the cache (`wasmBinary`, `getPreloadedPackage`), so a voice works offline; only the two small scripts are loaded by URL (the PWA service worker caches those too, see `AUDIO_ENGINE_RUNTIME_CACHE_PATTERN`).
- One voice is kept in memory. One request runs at a time. Aborting a request rejects it at once and drops its late result; the worker is kept because the model is expensive to load. A crash or a request that stops making progress terminates and recreates the worker (`WorkerTtsEngine`).
- One thread unless the page is cross-origin isolated (it is not by default).
- `scripts/fetch-piper-assets.mjs` uses Node `fetch`; on the machine this was built on Node could not reach `us.aws.cdn.hf.co` (voice files redirect there) while `curl` could. If the download fails with a connect timeout, fetch the voice files with `curl -L` into `voices/`.

A second engine (Kokoro, phase 2) would add a `TtsEngineFactory` to the registry in `bootstrap.ts`; the settings screen, the resolver and the popover build themselves from what an engine reports, so nothing else changes. `LazyTtsEngine` answers capabilities and voice lists from the factory and site config without loading the engine.

## Passage lists, announcements and events

`AudioStore.playPassages(tabId, passages, start, options)` plays a list. Another module can hand one over and follow it (Reading plans does, `src/modules/reading-plans/listening.ts`):

- `fixed`: read once, in this order, whatever Repeat and Randomize say. `tag`: names the list in the events; it is saved with the tab's place, so a list resumed after a reload still has it.
- `announce`: the book and chapter are said where each passage begins, whatever the "Announce" setting is. At the start of a chapter that is the chapter's ordinary intro. For a passage that begins inside a chapter the store passes `introAt` to the provider: speech says the name and then the verse; a recording plays the manifest's `intro` span and jumps to the verse (`AudioSegment.jump`). A recording whose manifest has no `intro` is not announced.
- `deviceVoice`: what the recording lacks is read by an on-device voice instead of being skipped. The store asks the resolver for the voice (`resolveOnDevice`: the engines in the operator's order, the voice by the listener's own choices), plays that chapter with it and goes back to the recording for the next chapter that has one.
  - It is asked about **before the first sound**, since later the phone may be locked: when the translation's index lacks a chapter of the list, the usual battery notice or download question appears (`PendingGate.partOnly`), and an agreed download is finished first. Declining skips those passages and plays the rest. The answer holds for that list, translation and voice; another voice or translation is asked about anew.
  - Only "not recorded" brings in the voice. A recording that could not be fetched (offline, a server error) is an error to retry, as always, and so is a voice that fails.
  - A chapter missing although the index lists it is read by a voice only when that needs no question; otherwise it is skipped.
- `onPassage(listener)` reports, with the tag and the passage's place in the list: `started` (its first verse is heard), `finished` (read to its end; never for a skip or a stop) and `missing` (nothing can read it, or a part of it, in this translation). A list goes on past a missing passage, and ends quietly when that was the last one, so whoever started it has to say so. The events fire inside the player's own: a listener must not start playback.
- `checkAvailability(module)` asks again whether a translation can be played, past a remembered "no", and tells "there is none" from "could not be asked" (offline, a server error).

## Volume evening

"Even out the volume" in the player's gear (`prefs.evenVolume`), **off by default**, web only. Readings are made about 10 dB louder and a limiter holds back what gets too loud, so quiet and loud recordings come closer together.

- **Off means no audio graph.** A media element that enters a graph never leaves it, so the graph has an element of its own (`volumeEvening.ts`); the ordinary one is never routed. Turning the setting off closes the graph when the next audio loads. A change while reading loads the verse in hand again, so it is heard at once.
- **Only the site's own audio** goes through it: blobs and files of the same origin. Audio from another origin would be silent in a graph, so it plays as it is, without evening. That includes recordings on a CDN until a copy of them is on the device. An address of ours that turns out to lead elsewhere fails to load in the graph and is then played without it.
- **Not on iPhone or iPad**, where a graph can stop the sound when the screen locks: the setting is not shown there (`canEvenVolume()`).

## Caches and preferences

| Where | What |
|---|---|
| Cache API `audio-manifests-v1`, `audio-chapters-v1` | manifests and recorded chapter files (recently played chapters, size-limited LRU) |
| Cache API `tts-models-v1` | engine runtimes and voices, never expired automatically |
| Cache API `audio-downloads-v1` | books the reader downloaded for offline listening (manifests, the playable file per chapter, the translation's `index.json`). Pinned: never evicted, read before the LRU caches, kept on "Reset app cache", removed per book by the reader. Played as blob URLs, so seeking works offline without the service worker. `navigator.storage.persist()` is asked on the first download |
| `localStorage` `bible-audio-prefs` | source (global and per translation), voice per engine and language, speed, follow-along, auto-scroll, continue, chapter intro, volume evening, battery notice seen. Validated on load. The "while playing" toggles are declared in the settings registry (`packages/audio/src/audioSettings.ts`, a port over `audioStore.prefs`) and drawn by `SettingsForm` in the player gear (continue is a toggle on the player instead) |

The Cache API is used directly from the page (not through the service worker) so recordings and voices are cached whether or not the PWA is enabled; the PWA build adds routes for the same caches so seeking in a cached chapter works offline.

## Keyboard, accessibility

Alt+P play/pause, Alt+Left / Alt+Right previous / next verse, Alt+Shift+Left / Right previous / next chapter, Alt+Shift+P go to the player (registered with a small keydown registry in `packages/audio/src/audioShortcuts.ts`, because next/0.2 has no global one; the arrows act only while audio is active and never while typing, so Alt+Left stays "browser back" otherwise; on macOS Option+P types another character, use the buttons). Listed in the Help dialog when audio is on. Controls have labels and `aria-pressed`; the progress control is a native range input with a "verse N of M" value text; a polite live region announces started, paused, resumed, stopped, chapter changes and errors (never the position); the playing tab has a speaker mark; the phone player is a modal dialog with focus in and out; status lines use `role="alert"` for errors; reduced motion stops spinners.

## File map

### Core (`packages/core/src/audio/`)

| File | Description |
|---|---|
| `types.ts` | All the interfaces: `IAudioProvider`, `IChapterAudio`, `ITtsEngine`, `IAudioPlayer`, `IAudioOutput`, `IManifestSource`, `IAudioLocator`, `IAssetCache`, `IAudioSourceResolver`, `ITextPreparer`, `TtsEngineFactory`, `AudioPrefs`, `AudioSiteConfig`, `AudioError` codes |
| `manifest.ts`, `manifestSchema.ts` | Validators for the index and chapter manifest, timing helpers, JSON Schemas |
| `config.ts` | `parseAudioSiteConfig` (shared by server and client), `audioExternalOrigins` (for the CSP) |
| `registry.ts` | `Registry<T>`, the shape of the plugin registries, for providers and engine factories |
| `TextPreparer.ts` | Verse markup to speakable text; chapter intro ("John, chapter 3.") per language. Shared by live speech and `tools/audio-build` |
| `piperPhonemes.ts` | The pure Piper pieces: voice config, phonemizer arguments and output, phoneme-to-id mapping, scales. Shared by the browser worker and `tools/audio-build` |
| `clearSpeech.ts` | Clear-speech rules: rewrite espeak-style IPA for careful diction (real t for flaps and glottal stops, full vowels for reduced ones). Used by `tools/audio-build --clear-speech`; see `audio-pronunciation.md` |

### Server (`apps/web/server/`)

| File | Description |
|---|---|
| `modules/audio/routes.ts`, `modules/audio/manifest.ts` | The `audio` server module (flag `audio`): `/audio`: the two served trees, Range, immutable caching, traversal-safe |
| `cspDirectives.ts` | `media-src 'self' blob:` (only when audio is on) plus the configured remote origins |
| `SiteConfig.ts` | `features.audio`, the `audio` getter (dir, client block, external origins) |

### Shared audio engine (`packages/audio/src/`, `@bible/audio`)

Everything below is framework-free and shared by the web and desktop apps (task 0223). The store talks to the host app through two ports (`ports.ts`: `AudioReaderPort` for tabs or panes, the selection and the follow page turn; `AudioModulesPort` for a translation's language); each app passes its own (web: `src/modules/audio/audioStore.ts`). Entry points: `@bible/audio`, `@bible/audio/piper` (engine and worker handlers), `@bible/audio/cacheNames`, `@bible/audio/testing`.

| File | Description |
|---|---|
| `AudioStore.ts`, `Store.ts`, `ports.ts` | The framework-neutral store (preferences, gates, resolved source, player mirror, `PositionStore`, `FollowStore`) and the host ports |
| `bootstrap.ts` | Assemble providers, resolver, player and media session from the config. The app passes its engine factories (`createPiperFactory({ assets, storage })`) and may override the caches (`caches.downloads` puts downloaded books in front of the others) |
| `packages/audio/src/downloads/audioDownloads.ts`, `packages/audio/src/downloads/cacheDownloadStore.ts` | Per-book downloads for offline listening: `AudioDownloadsModel` (books per narrator, partial books, sizes, selection, Whole Bible warning, free-space check, run, cancel, remove), the `audio` pack installer, the app's `IAudioDownloadStore`; the web store over a pinned cache and `layeredAssetCache` |
| `AudioPlayer.ts` | The one player: generation-guarded queue, verse events, seek, chapter end, prefetch. Rules are in its header |
| `HtmlAudioOutput.ts` | One shared `<audio>` element behind `IAudioOutput`; `unlockAudio()` lets a tap allow sound that starts only after some loading |
| `volumeEvening.ts` | The second element with its gain and limiter, used only while volume evening is on (see "Volume evening") |
| `passageQueue.ts` | The list of passages, the saved place and the `PassageEvent`s |
| `RecordedAudioProvider.ts`, `HttpManifestSource.ts`, `CdnAudioLocator.ts` | The recorded channel and its URL scheme |
| `packages/audio/src/tts/TtsAudioProvider.ts`, `packages/audio/src/tts/TtsChapterAudio.ts` | The speech channel: look-ahead queue, one WAV per verse |
| `packages/audio/src/tts/WorkerTtsEngine.ts`, `packages/audio/src/tts/serveTtsWorker.ts`, `packages/audio/src/tts/ttsWorkerProtocol.ts`, `packages/audio/src/tts/LazyTtsEngine.ts` | Engine-independent worker plumbing and lazy loading |
| `tts/piper/` | `PiperEngine`, `piperFactory`, `piperWorker` (entry), `piperHandlers` (the browser wiring, dependency-injected for tests; the pure phoneme mapping is `piperPhonemes.ts` in core), `piperConfig` (file layout) |
| `AudioSourceResolver.ts` | Which provider and voice plays a translation; `sourceStatus` |
| `AssetCache.ts`, `cacheNames.ts`, `audioStorage.ts` | Cache API and in-memory `IAssetCache`, cache names shared with the service worker (plus `AUDIO_DOWNLOADS_CACHE`, page-only), storage usage and clearing |
| `MediaSessionBridge.ts` | Lock-screen and media-key controls |
| `sourceChoice.ts` | Auto / Recorded / Generated over the providers |
| `audioPrefs.ts`, `audioSettings.ts`, `config.ts`, `registries.ts`, `wav.ts`, `audioShortcuts.ts` | Preferences, client config accessor, registries, WAV encoding, shortcuts |
| `testing.ts` | Test doubles: fake media element, output, providers, TTS engine, manifest source |

### Client, audio layer (`apps/web/src/modules/audio/lib/`)

| File | Description |
|---|---|
| `initAudio.ts` | Builds the audio system with the web's Piper assets (`AssetManager`, Cache API storage) and connects it to the stores. Loaded by the module's `activate()` only when the feature is on |
| `uiRig.ts` | A test rig wiring the real store and player to the fakes |

### Client, state and UI

| File | Description |
|---|---|
| `src/modules/audio/audioStore.ts` | The web adapter: `AudioStore` from `@bible/audio` with the web reader and module ports |
| `src/stores/bibleStore.ts` | `navigateTo({ follow, tabId })`: a page turn that leaves the selection, hash and Study panes alone |
| `src/modules/audio/hooks/useFollowScroll.ts`, `useNowPlaying.ts` | Auto-scroll to the verse being read; the "what is playing" view model |
| `src/modules/audio/{manifest,binding,module}.ts` | The feature-module contract: manifest (flag, namespace; no Settings tab), lazy binding, `activate()` that fills the host slots below |
| `src/modules/audio/components/ListenButton.tsx`, `TabSpeakerBadge.tsx`, `AudioTransportBar.tsx` (bar style), `AudioPlayerPopup.tsx` (pop-up style), `FollowScrollEffect.tsx`, `HelpShortcutRows.tsx`, `LayoutMarks.tsx`, `src/modules/audio/verseDecorator.ts` | Listen button (`readerToolbarActions`), speaker mark on the tab (`readerTabBadges`), desktop bar (`readerTransport`), follow-along scroll (`readerPaneEffects`), Help rows (`helpShortcutRows`), per-layout items (`studyLayoutItems`), `verse--playing` through `verseDecorators` |
| `src/modules/audio/components/AudioPlayerScreen.tsx`, `AudioMiniPlayer.tsx` | Phone player and mini-player (`MobileApp.tsx` renders the `studyLayoutItems` slot and asks `phoneBackHandlers` first in its Back-button list; Audio registers a handler that closes the player) |
| `src/modules/audio/components/` | Shared pieces: status line, transport buttons, progress, verse pane, quick settings, speed picker, source controls, gate dialog, live region, source list hook |
| `src/modules/audio/components/AudioQuickSettings.tsx`, `PlaybackToggles.tsx`, `AudioPlaylist.tsx`, `AudioFinished.tsx` | Every audio setting (the player gear); the Repeat and Continue switches; the playlist button and box; the "finished, play the next chapter" strip |
| `src/modules/audio/audio.scss`, `styles/_audio*.scss` | Audio styles (imported by the module, not `main.scss`) split by piece: shared, bar, phone, verses, pop-up, quick settings (theme tokens only) |
| `src/sw/rules/audio.ts`, `src/utils/swCachePatterns.ts`, `packages/audio/src/cacheNames.ts`, `public/sw-kill.js` | Cache rules for manifests, chapters and engine runtimes (registered in the service-worker cache-rule registry; the page's Cache API names derive from them; the kill switch keeps them on reset) |
| `scripts/fetch-piper-assets.mjs` | Installs the Piper runtime and voices |
| `e2e/audioFixture.ts`, `e2e/tests/audio-e2e.spec.ts` | Fixture recording of John 3 (KJV) and the specs |

## Testing

Unit tests sit beside the code and use fakes only (`FakeManifestSource.withChapters` is the fixture manifest; `FakeTtsEngine` stands in for Piper), so everything runs with zero recordings. The Piper handlers are tested with a fake ONNX Runtime and phonemizer, and `PiperEngine` through the real worker protocol. Engine tests are in `packages/audio` (`pnpm --filter @bible/audio test`). `src/modules/audio/lib/localeKeys.test.ts` checks that every `audio.*` locale key the code uses exists in English (`locales/<lng>/audio.json`) and that es and zh-Hans have the same keys and parameters. E2E: `pnpm exec playwright test --config=e2e/playwright.config.ts audio-e2e` (needs a built client and the modules the suite lists; see `e2e/README.md`).

## Not verified here

- iOS Safari: Ogg Opus playback (the MP3 fallback covers it), autoplay after the gate, background playback with the screen locked, `resume()` calling `play()` synchronously from a gesture.
- A real phone: speech real-time factor, battery use, memory with a 60 MB model plus 29 MB runtime.
- The full Piper download and a voice other than English (`en_US-amy-low` was run end to end in headless Chrome; the phonemizer and symbol-table handling is generic, but other languages were not listened to).
- Whether the generated speech is *intelligible*: only its length and level were checked, nobody listened.
- Volume evening on a real phone with the screen locked, and in Safari on a Mac (the new element may need a second tap there).
- Kokoro (phase 2) and the recording pipeline (separate work) are not built; their seams are (`TtsEngineFactory.capabilities`, `WorkerTtsEngine`, the manifest layout).

## Spike findings (A0)

Measured on a Linux VM (6 cores, no GPU pass-through worth mentioning) with Google Chrome 153 driven by Playwright, headless, on 2026-09-25. Library: `@diffusionstudio/vits-web` 1.0.3 (a browser build of Piper, ONNX Runtime Web 1.18 plus an espeak-ng WASM phonemizer), voice `en_US-hfc_female-medium`. The measuring page was a throwaway and is not in the repository.

| Measurement | Result |
|---|---|
| Voice download (medium quality) | 63.2 MB (25 s on the test connection) |
| Runtime download | ONNX Runtime `ort-wasm-simd.wasm` 10.6 MB, phonemizer `piper_phonemize.wasm` 0.6 MB, espeak-ng data `piper_phonemize.data` 18.1 MB: about 29 MB, more than the 10 MB the design assumed |
| First synthesis of one 8.5 s verse | 7.9 s (includes runtime instantiation and model load) |
| Second synthesis of the same verse | 5.3 s, real-time factor 0.62 (faster than real time) |
| Threads | ONNX Runtime fell back to one thread: multi-threaded WASM needs cross-origin isolation, which the app does not enable |
| Output | 22.05 kHz mono 16-bit PCM; wrapped in a WAV Blob it played in an `<audio>` element |
| `canPlayType` in Chrome | `audio/ogg; codecs=opus` probably, `audio/mpeg` probably, `audio/wav` maybe |
| WebGPU | present in this Chrome (`navigator.gpu`), not used by Piper here |

**Measured again with the shipped engine (A9)**, same machine and browser, voice `en_US-amy-low` (63 MB), the runtime self-hosted, one thread: voice and runtime download from localhost 3.4 s, a 28-word verse (8.7 s of audio at 16 kHz) synthesized in 2.2 to 2.7 s (real-time factor 0.25 to 0.3), speed 1.5 shortened it to 6.9 s. The engine was driven through the real worker in headless Chrome; the throwaway harness is not in the repository.

What this means for the build:

- **The library loads its runtime and voices from third-party origins** (cdnjs, jsDelivr, huggingface.co). The app's Content Security Policy allows only `'self'`, and the privacy default must stay intact, so the runtime files and voice models are self-hosted: the engine adapter takes every URL from configuration (`assetBase`), and the server exposes them under `/audio/` (see the server section). Operators may opt in to a remote origin, which is then added to `connect-src` and `media-src`.
- **The first synthesis is slow** (runtime and model load), so the player shows a "Preparing" state and starts synthesizing the selected verse before anything else.
- **Real-time factor 0.62 on a desktop CPU with one thread** leaves little headroom on a phone, so on-device speech pre-buffers verses ahead (look-ahead queue) and warns about battery on phones.
- **Not checked here** (no device available): Ogg Opus playback on current iOS Safari, real-phone real-time factor and battery use, background playback with the screen locked, Kokoro (phase 2). The MP3 fallback from the recorded manifest format stays in place, and the recorded provider picks the first file whose MIME type passes `canPlayType`, so an Ogg-less Safari simply gets the MP3.

The desktop settings panel is the shared `@bible/ui` `Popover`; the phone's download/battery gate is the shared `BottomSheet`.
