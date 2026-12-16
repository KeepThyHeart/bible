# @bible/android

The Android app: the web (Preact) client in a Capacitor 8 shell (minSdk 24, target/compileSdk 36), plus a few native
plugins. Task 0279 (P0 spikes + P1 sideloadable shell), from the 0255 feasibility study.

## What is native

| Piece | Where | Purpose |
|---|---|---|
| `LauncherActivity`, `WebViewVersion` | `android/app/src/main/java/org/keepthyheart/bible/` | Checks the installed Android System WebView before the app creates one; a missing or too old one shows a native "update WebView" screen with a Play link. Floor: `WebViewVersion.MIN_MAJOR`. |
| `UserDbPlugin`, `userdb/*` | same | User data (notes, highlights, plans ...) in a SQLCipher database in no-backup storage; WAL + `synchronous=FULL`; key wrapped by the Android Keystore. The page ships each committed transaction as one atomic batch. |
| `NetGatePlugin`, `gate/*` | same | `shouldInterceptRequest` network gate (safety mode backstop) with one-shot grants, and the `https://localhost/_picked/<id>` route that streams a file picked with the system picker. |
| `FilesPlugin` | same | System file picker (SAF). The web side streams the file into OPFS (`apps/web/src/phone/importModule.ts`). |

Web seams (all behind Vite mode `android`, dead code elsewhere): `apps/web/src/phone/`, `userdb/openNativeUserDb.ts`,
`userdb/replicatedSql.ts`, `userdb/nativeHost.ts`, `NativeTtsSpeaker` in `packages/speech`.

## Build

Needs JDK 21 and the Android SDK (platform 36, build-tools 36). `scripts/gradle.mjs` finds them via `JAVA_HOME` /
`ANDROID_HOME`, or `~/.local/jdk/*` and `~/Android/sdk`.

```bash
pnpm --filter @bible/android run build:debug      # web build (Vite mode android) -> www, cap sync, assembleStoreDebug
pnpm --filter @bible/android run build:neutral    # no INTERNET permission variant (P0.7)
pnpm --filter @bible/android run check:manifest   # aapt2 check of both APKs
pnpm --filter @bible/android run test:native      # JVM unit tests, incl. the kill-mid-write test
```

Set `VITE_SERVER_URL` when building to let the app reach a server for online features (native HTTP, no CORS).

## Signing

Keys stay outside the repo. Point `KTH_KEYSTORE_PROPERTIES` at a file with `storeFile`, `storePassword`, `keyAlias`,
`keyPassword`, then `pnpm --filter @bible/android run build:release`. Without it the release APK is unsigned.
