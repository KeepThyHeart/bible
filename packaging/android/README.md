# Android packaging

How the Android app (`apps/android`) reaches Google Play and F-Droid, what the repository automates, and what a
maintainer does by hand. Mirrors the layout of `packaging/README.md` for the desktop app. Nothing here uploads
anything by itself.

## Version

`apps/android/package.json` is the single source of truth. `apps/android/android/app/build.gradle` reads it:

| package.json | versionName | versionCode |
|---|---|---|
| `1.0.0-beta.2` | `1.0.0-beta.2` | `1000002` |
| `1.0.0` | `1.0.0` | `1000099` |

`versionCode` = major×1000000 + minor×10000 + patch×100 + build, with build = the beta number or 99 for a release.
Gradle fails the build if the version does not match `X.Y.Z` or `X.Y.Z-beta.N` (N in 1..98).

Check the built APK:

```sh
aapt2 dump badging apps/android/android/app/build/outputs/apk/store/debug/*.apk | grep -E "versionName|versionCode"
```

## Store metadata

`fastlane/metadata/android/en-US/` (repo root) is read by both F-Droid and Google Play (`supply`):
`title.txt`, `short_description.txt` (80 characters max), `full_description.txt` (4000 max), `changelogs/<versionCode>.txt`
(500 characters max, one per version code) and `images/icon.png` (512×512). Still TODO: screenshots under
`images/phoneScreenshots/`, taken on the device run.

The icon is the 192 px launcher icon scaled up. Replace it with a native 512 px export when one exists.

## Build commands

```sh
pnpm --filter @bible/android run build:debug      # web build, cap sync, assembleStoreDebug
pnpm --filter @bible/android run build:release    # assembleStoreRelease (signed only with keys, see below)
node apps/android/scripts/gradle.mjs bundleStoreRelease   # Play AAB (no build:bundle script yet)
```

## What the maintainer does (not automated)

- **Keys.** Create the upload/signing keystore and keep it out of the repo. Point `KTH_KEYSTORE_PROPERTIES` at a
  properties file (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`). Back it up: losing it breaks updates.
- **Accounts.** Google Play Console developer account (identity verification). F-Droid: a GitLab account for the
  fdroiddata merge request.
- **Play data safety.** Answer from the app's actual network use (the design expects no data collected; optional account
  sync is the only transmission). Confirm against the build before submitting.
- **Play listing.** Content rating, target audience, privacy policy URL, and the store screenshots.
- **F-Droid recipe.** `fdroid/org.keepthyheart.bible.yml` is a draft. Fill in the `TODO(human)` fields (tag or commit,
  `AllowedAPKSigningKeys`, `UpdateCheckData`) and open the merge request to fdroiddata.

## F-Droid reproducibility check

fdroidserver builds from source in Docker and compares the result with the developer-signed APK:

```sh
# needs Docker and fdroidserver; run against the tag in the recipe
fdroid build --verbose --latest org.keepthyheart.bible
```

The developer APK matches the F-Droid build once the signature is stripped (`apksigner` / `fdroidserver`'s
`verify`). Known risk: the prebuilt wasm blobs fetched from npm (sqlite3.wasm, ONNX Runtime, hash-wasm) may be flagged
by the scanner; the recipe leaves `scanignore`/`scandelete` empty until it is.
