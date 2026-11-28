# Sync contracts (living copy)

The interfaces of end-to-end encrypted sync (task 0063 design, built in task 0150). This is the branch's living copy of
the 0063 contracts: the code under `packages/core/src/Sync`, `packages/sync-server` and the hosts is the source of truth,
and this page records the shape and every change made while building it. Read the **Changes since 0063** list first;
the contract text below it is the original, with the superseded parts marked.

## Changes since 0063

- **Record ids (section 2):** `deriveRecordId` = first 16 bytes of `HMAC-SHA256(recordIdKey, "kth-recid-v1" 0x00 scope 0x00 key)`. The domain label is part of the MAC input and `scope` must not contain NUL.
- **Record envelope (section 3):** the AAD is `utf8("kth-rec-v1") || version (1 byte, = blob[0]) || accountId (16 B) || recordId (16 B) || u32be(epoch)`. The blob version byte is bound into the AAD so a later envelope version can never be replayed as v1.
- **Change tracking (section 4):** `sync_record` has a `rev` counter bumped by every local change. `markSynced(..., { expectRev })` clears `dirty` only if the row has not changed since it was read for the push (an edit made while the push is in flight stays dirty and is pushed next round); `DirtyRow.rev` carries the value. `touch(kind, localKey, { deleted? })` marks an arbitrary key dirty (adapters).
- **Codecs (section 5):** `CodecContext.report` is an optional sink for notes (unknown modules). `decode` throws `RecordDecodeError` for malformed payloads (the engine keeps the record opaque). Natural-key scopes: see the header of `packages/core/src/Sync/codecs/RecordCodec.ts`.
- **Merge (section 6):** `mergeOutcomeFor(type, local, remote, base, ctx)` is the entry point; a remote tombstone is passed as `{ d: {}, h: <the sealed tombstone's HLC>, deleted: true }` (see "Security review R1" below), so a delete beats only an older edit and a newer edit resurrects the record (`h: ''` still means "time unknown" and never beats an edit). `conflictCopy` outcomes may carry `d` (merged winner). The note conflict link is `metadata.conflictOf`.
- **Server API (section 7):**
  - Signup does not reveal registered addresses: a signup for an existing address returns the same success shape and mails the owner (`conflict_email` is no longer returned by signup).
  - `ResetConfirmRequest` carries the new `accountId` (the wraps' AAD binds it); the server re-keys the account to it.
  - New routes: `POST resend-verification {email}` (always 204) and `PUT devices/current {nameSealed}`.
  - `KeysRequest` password-from-recovery also carries `recoveryAuthKey` + `wrappedAkRecovery` (the spent code is replaced in the same request).
  - Push body limit is 8 MiB, other bodies 64 KiB. The host must set Express `trust proxy` so rate limits use the real client IP.
- **Engine (section 8):** `SyncEngineOptions` gains `random`, `timers`, `debounceMs`, `onNeedNewEpoch`, `onApplied`, `pushLimits`; `SyncAdapter` gains `conflictCopy` and `merge`; `SyncEngine.reencryptAll()` re-seals everything under the current epoch after a key rotation. `syncNow` never rejects: failures go to the status store.
- **AccountClient (section 9):** typed `AccountError` codes; optional deps `wantToken`, `kdfCost`, `onUnlocked`, `onSignedOut`, `onWipe`; `needsReencrypt` / `consumeReencrypt()` after rotation or start-over.
- **Security review R1 (0150):**
  - **Sealed tombstones.** `RecordPlaintext` gains `del?: boolean`. A delete is pushed as `{ id, baseSeq, deleted: true, blob }` where `blob = seal(id, { t, cv, h, dev, d: {}, del: true })`; the server MUST refuse a tombstone push with a null blob, stores the blob and returns it unchanged from `GET changes` and in push conflicts. A client deletes a record only when the blob opens to `del: true`; a `deleted: true` record with a null blob (other than the synthetic `{ seq: 0, deleted: true, blob: null }` "no such row" push-conflict answer), a blob that does not open, or a sealed live version flagged deleted, is kept opaque and deletes nothing. The tombstone's `h` is used in LWW. `SyncApiClient` accepts and decodes tombstone blobs.
  - **Replay guard covers deletes.** An incoming version (live or tombstone) whose HLC is not above the row's stored HLC is ignored (only its seq is recorded), whether the row is live or deleted: a replayed old blob cannot resurrect a deleted record.
  - **Account / record-id key change.** `sync_state` gains `idk_fp` (first 8 bytes of `HMAC-SHA256(recordIdKey, "fp")`, hex) and `epoch_max`; the engine writes them with `account_id` on its first run. A different account id or `idk_fp` (or none stored while rows carry server state) runs `ChangeTracker.resetForNewAccount(naturalKinds)` once, in one transaction: tombstones forgotten, every row dirty with `server_seq`/`base_json`/`hlc` NULL and `rev` bumped, natural-key `record_id`s cleared (re-derived), `sync_opaque`/`sync_pending` cleared, cursor 0. So after "start over" on any device, every device that signs in with the new material re-uploads its data; nothing depends on the in-memory `needsReencrypt` (still set, now informational for start-over).
  - **Epoch floor.** `unlockWithPassword` / `unlockWithRecoveryCode` refuse (`AuthError`) a `currentEpoch` that is not the highest keyset epoch. `AccountClient` refuses (`damaged_keys`) a sign-in or recovery offering a lower highest epoch than the account in memory or in `sync.unlocked` holds; the engine refuses to run (status error `crypto`) when `unlocked` has a lower highest epoch than `sync_state.epoch_max` for the same account.
  - **Pull pages.** Records must have strictly increasing seqs above `since`, and `next` must equal the last record's seq (or `since` for an empty page); anything else is a `SyncResponseError` and the cursor does not move.
  - **Deletes that fail locally** (the codec's `remove` throws) wait in `sync_pending` (the stored plaintext has `del: true`) and are retried after every page and on the next run.
  - **Foreign keys check the kind.** `CodecContext.localKeyFor(recordId, expectedKind?)`: with `expectedKind`, a record id of another kind throws `RecordDecodeError` (the record is kept opaque). Table codecs pass the FK's target table.
  - **Push acceptance survives an abort.** Records the server accepted are recorded (`markSynced`) even if the run is aborted right after the answer.
  - **No redirects.** Every `SyncApiClient` request uses `redirect: 'error'` (a 307/308 would re-send auth keys or key material).
  - **`AccountClient.resume()`** treats a secret store that throws on read like a damaged blob: both secrets deleted, status `locked`.
  - **Nonce budget.** `RecordCipher.sealsThisEpoch` (2^30 limit) is per cipher instance, not persisted. The real bound is global for random 96-bit GCM nonces: stay far below about 2^32 seals per data key across all devices; real use is many orders of magnitude below it, and a rotation starts a new key.
- **Record size limit is a server setting (task 0218, decision D9).** `SyncServerOptions.maxRecordBytes` (blob bytes; default `LIMITS.maxRecordBytes` = 1 MiB + 64; valid `RECORD_LIMIT_MIN` 64 KiB + 64 to `RECORD_LIMIT_MAX` 16 MiB + 64) is the one limit; the web site config sets it as `accounts.maxRecordKB` (`kb*1024 + 64`). `GET info` advertises it (`InfoResponse.maxRecordBytes`, optional: an older server omits it and clients use the default; `SyncApiClient.checkInfo` drops an out-of-range value). Both hosts call `info()` and `RecordCipher.setMaxRecordBytes(n)`; the cipher's `maxJson = maxJsonFor(limit)` (largest valid padded size, minus 4; the default is exactly `MAX_RECORD_JSON`). The v1 padding rule is unchanged (1024-byte buckets to 64 KiB of json, then 16384-byte buckets, continuing past 1 MiB when the limit allows); the server's `isV1BlobShape` takes its upper bound from the setting. The push body limit and the pull page budget are `max(8 MiB, ceil(limit*4/3) + 64 KiB)`. The envelope version byte stays 1: a chunked format for bigger notes would be version 2. A row over the limit is skipped and counted: `SyncStatus.tooLarge` / `tooLargeLimit` stay set while such rows remain (the account panels show "N notes are too large to sync"); they are retried when the limit is raised and cleared when the row is edited smaller or deleted.
- **Sign-out zeroes key bytes (0218).** `AccountClient.forget` overwrites the account key, record-id key and data keys after `onSignedOut` (engine stopped) and `onWipe`.
- **Hosts:** the web server module is `apps/web/server/modules/accounts` (flag `accounts`, which requires `localUserDb`); the desktop IPC section (13) is replaced by the accounts feature module's `AccountsApi`; the UI components (14) live in `packages/ui/src/components/Account`.

### Task 0235 (accounts ready for testing)

Design: `work/0235-accounts-ready/out/design.md` (section 14 overrides earlier sections). Every item is additive on the
wire except the v2 server database, so a pre-0235 client still talks to a 0235 server and the reverse (see
"Compatibility" below).

**Wire protocol (`api.ts`, routes in `packages/sync-server/src/routes`)**

- **Sign-in identifier.** `PreloginRequest`, `LoginRequest` and `RecoverRequest` carry `login` (email or username; a value
  with `@` is an email, see `loginKind`). The old `email` field is still accepted. Usernames: NFKC, trimmed, lower-cased,
  `USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/` (`normaliseUsername`).
- **Sign-up.** `SignupRequest` has `email?`, `username?` (at least one; `allowUsernameOnly` off requires the email),
  `profileSealed?` and `material.escrowWrap?` (only with an email). A taken username answers `409 conflict_username`
  (checked first). A taken email keeps the decoy 201 and mails the owner. An email given together with a username stays
  pending in its verify token until verified (the client seals it as `emailPending`, `pendingRev` 0); an email-only account is unverified (cannot push) and is purged after 7 days.
  A username account may push before any email is verified.
- **`GET info`** adds `escrow` (`{ key, keyId }` or null), `historyDays`, `allowUsernameOnly`. **`PreloginResponse.auth`** is
  `{ v: 1 }` (fake answers for unknown logins carry it too); a client refuses another `v` with
  `AccountError('unsupported_auth')`. `v: 1` = Argon2id authKey, verified by an HMAC under a server subkey, so a copied
  database cannot test guesses.
- **`AccountResponse`** (all optional, so an old server still parses): `hasEmail`, `hasUsername`, `emailRev`, `mode`
  (`recoverable` whenever an escrow wrap is stored, even a stale one or with an unverified email; `escrowStored` says a wrap exists, `escrowStale` that its key id is not the server's current one; recovery by email works only when the wrap is current AND the email is verified, which clients show as "Recoverable once your email is verified" otherwise), `escrowStale`,
  `profileSealed`, `kdf` (the salt source for `currentAuthKey`), `lastRecoveryAt`, `historyBytes`, `rotateRecommended`.
  `email` is deprecated and no longer sent. `ServerExport` carries no email; the export head adds `profileSealed` and `mode`, and `history[]`
  holds the retained history ciphertext.
- **Profile seal.** `profileSealed` = b64url(nonce 12 || AES-256-GCM) under `HKDF-SHA256(accountKey, salt empty, info
  "kth-profile-v1")`, AAD `"kth-profile-v1" || accountId(16)`, no padding. Content `{ email?, emailPending?, pendingRev?,
  username? }`. The server stores it and never opens it. Set at sign-up, `reset/confirm`, `keys rotate`, `PUT account/profile`.
  The client promotes `emailPending` to `email` when `emailRev > pendingRev`.
- **Escrow wrap (Recoverable mode).** ECIES over P-256 (`crypto/escrow.ts`): ephemeral key pair; `k = HKDF-SHA256(ECDH, salt
  empty, info "kth-escrow-v1" || accountId(16) || keyId(8) || ephPub(65) || recipientPub(65))`; `wrap = 0x01 || keyId(8) ||
  ephPub(65) || nonce(12) || AES-256-GCM(k, accountKey, aad "kth-escrow-v1" || accountId(16))`, exactly 134 bytes
  (`ESCROW_WRAP_LEN`), b64url on the wire. `keyId` = hex of the first 8 bytes of SHA-256(raw public key). The server checks
  every wrap before storing it: length, known key id, it opens, and the key it yields opens the record-id key and every
  keyset of the same request (or of the stored material for `kind: 'escrow'`). It never stores an unusable wrap.
- **`PUT keys`**: `rotate` gains `escrowWrap?` (a wrap keeps Recoverable; absent or null drops the escrow, which is how
  "Only I can unlock" is set), `profileSealed?`, `purgeHistory?` (also deletes server history in the transaction). New
  `{ kind: 'escrow', currentAuthKey, escrowWrap }` switches to Recoverable (verified email and server escrow needed).
  `password` from a recovery session also takes `device` and `wantToken` and then answers a normal `SessionResponse`
  (every session is dropped first). Recovery sessions may only do `password`.
- **Reset and restore.** `POST reset/check {token}` -> `{ mode }` (does not consume the token). `POST reset/restore {token,
  device, wantToken?}` (Recoverable and verified email only): consumes the token, deletes every normal session, sets
  `last_recovery_at`, returns a **recovery** `SessionResponse` plus `accountKey` (the client unwraps with
  `unlockWithAccountKey`, with the epoch floor, then sets a new password). Any other state answers the generic bad-link 400.
  `reset/confirm` (start over) also takes `email` (retyped; compared by HMAC with the account's, else the bad-link 400) and
  `profileSealed`, and `material.escrowWrap?`. Reset tokens are dropped when the email changes.
- **Identity routes** (all need `currentAuthKey`, refused to recovery sessions): `POST account/email {email}` (always 204;
  a verify mail, or an "address already in use" mail), `POST account/email/resend {email}` (session only, always 204, 5 per hour per account (`emailResend`); mails again only when `email` matches the pending verify token, else the unverified account address, so it also works after changing a verified email; an empty body is a no-op), `DELETE account/email` (needs a username and private mode),
  `PUT account/username` (409 `conflict_username`), `PUT account/profile {profileSealed}` (session only, no key).
  `DELETE history {currentAuthKey}` clears server history. `verify-email` copies the address hash from the token row and
  bumps `email_rev`.
- **Push.** `PushRecord.batch?` (16 hex, the same value the client seals as `b`) and `reseal?: true`. A reseal re-encrypts the
  same content: no history version, the row keeps its batch (ignored when either side is a tombstone).
- **Pull.** `PullResponse.purgeGen?` (bumped by every `records/purge`; absent on older servers).
- **`POST records/purge {ids (<=500, 32 hex), currentAuthKey?}`** -> `{ purged, purgeGen }`. Normal sessions only, rate
  limited, logs only a count. An empty `ids` list is a password check and does not bump `purge_gen`. A 403 (wrong `currentAuthKey`) purges nothing; the client keeps the purge due, so the next run purges with the session alone (a 401 means signed out). Deletes the `record` rows and all `record_version` rows of those ids, recomputes `bytes_used`
  and `history_bytes`, issues no seq and writes no tombstone, then compacts the database. The only way a record leaves the
  server without a tombstone. `currentAuthKey` is sent by the first pass of a user-initiated turn-off.
- **`GET history?kind=deleted|record|activity|batch&record=&batch=&before=&limit=`** -> `HistoryResponse { items, more,
  before? }` (default limit 200, max 1000, also bounded by `maxPullBytes`; recovery sessions refused). `HistoryItem = { id,
  cursor, at, batch, afterSeq, afterDeleted, currentSeq, before, after, current }`, each of `before` / `after` / `current` a
  `{ seq, deleted, blob }` or null: `before` is null for a creation; `after` is the version the change wrote while it is
  retained; `current` is the live row only when it differs from `after`. `cursor` is the immutable `change_seq` of a version
  row (the version's `born_seq` for a creation); pages run by `cursor` descending and `before` is the last item's cursor.
  `deleted` = deletions whose live row is still the tombstone; `activity` = edits plus creations; `record` needs `record`
  (32 hex); `batch` needs `batch` (16 hex). (The `cursor` comment in `api.ts` still says `replaced_by_seq`; the store uses
  `change_seq`.)
- **Error codes** added: `conflict_username` (409), `unsupported_auth` (client side, from prelogin). `AccountError` adds
  `invalid_username`, `invalid_email`, `identifier_required`, `escrow_unavailable`. `email_unverified` is now returned by
  push only for an email-only account.
- **`SYSTEM_BATCH` = `0000000000000000`.** Set by `install` enrolment, `resetForNewAccount`, detach and turn-on uploads.
  Activity shows it as one "Initial upload" entry with no Undo (`HistoryError('system_batch')`).
- **Rate limits and logs.** Limit keys use lookup hashes (never the address); username-only sign-ups have a per-IP limit
  (`usernameSignup`). Nothing logs an email, username, hash, token or key.

**Server storage (summary; schema in `store/schema.ts`, v2)**

- Identifiers are stored only as `HMAC-SHA256(lookupKey, "kth-lookup-v1" 0x00 kind 0x00 normalised)` (`email_hash`,
  `username_hash`); `CHECK` that one is set. Wraps (`wrapped_ak_*`, `wrapped_idk`, `keyset.wrapped_data_key`, `escrow_wrap`)
  are sealed under a master-key subkey (`s1.<keyId>.<...>`); the master secret is `KTH_ACCOUNTS_MASTER_KEY` or a key file
  (operator docs). A v1 database that holds accounts is refused (no migration).
- New columns: `account.{email_rev, auth_v, key_id, escrow_wrap, escrow_key_id, profile_sealed, last_recovery_at,
  rotate_recommended, purge_gen, history_bytes, history_floor_seq}` (`history_floor_seq` is set by a rotate that clears history: rows written before it get no version row); `record.{batch, written_at, first, born_seq}`; `email_token.email_hash`.
- `record_version` holds replaced versions (ciphertext). Rules in `push`: a reseal writes no version; a live-to-live edit
  within `coalesceMs` (10 min) of the previous version's replacement joins it and the **new** batch owns the change; else
  the old row is inserted; at most `maxVersions` (50) per record, then the oldest go; `history_bytes` over `history.bytes`
  (default the account quota) evicts the oldest and never fails a push. `purgeExpired` deletes versions older than
  `history.days` (30; 0 = off). History is not counted in `bytes_used`.
- Deleted data is really gone: `secure_delete = ON`, `auto_vacuum = INCREMENTAL`, and `store.compact()` (incremental vacuum
  plus `wal_checkpoint(TRUNCATE)`) after account delete, start-over, `DELETE history`, `purgeHistory`, `records/purge` and
  the hourly purge.

**Compatibility with older clients**

- The sealed `b` (`RecordPlaintext.b?`) and `PushRecord.batch` are optional. A 0063/0150 client pushes without them;
  its changes are stored with `batch NULL`. Activity groups such versions per record (`u-<cursor>-<id>` ids, not
  server-tagged), and Undo of one is limited to that record. A client drops `b` if sealing it would exceed the record limit.
- A pre-0235 server lacks `escrow`, `historyDays`, `purgeGen`, `auth` and the new `AccountResponse` fields: the client treats
  them as absent (no Recoverable mode, no history, `auth.v` 1). `login` vs `email`: a 0235 server accepts both.
- Older clients ignore `del`/`b` extras and keep working; they do not know the `acct.settings` record and upload writing
  records regardless of the setting (test builds only; noted in the design).

**Change tracking additions (section 4, `tracking/ChangeTracker.ts`)**

- `sync_record` gains `batch TEXT`, `reseal INTEGER NOT NULL DEFAULT 0` and `cat TEXT` ('w' writing | 'g' general | NULL
  not yet categorised); `install` adds them to an existing table. The triggers and `touch` set `batch = NULL, reseal = 0`
  on every change; insert/update also reset `cat` (a deletion keeps it).
- `sync_state` keys added: `first_backup_done`, `writing_off` ('1' while Sync my writing is off), `purge_gen` (highest
  purge generation seen), `settings_json`, `settings_seq`, `settings_hlc`, `settings_dirty` (the engine-owned
  `acct.settings` record). `resetForNewAccount` clears `first_backup_done`, `purge_gen` and `settings_seq` and marks the
  settings dirty; every row gets `batch = SYSTEM`.
- `ChangeTracker` methods: `stampBatch(rows, batch)`, `assignBatches(gapMs, spanMs, newId)` (selects `dirty = 1 AND batch IS
  NULL AND reseal = 0` and not held-back writing rows, in `changed_ms` order; a row within `gapMs` (2 s) of the previous row
  adopts its id; one batch spans at most `spanMs` (10 s)), `categorise(fn)`, `writingRecordIds()`, `detachWriting(ids?)`,
  `stampWriting(batch)`, `localOnlyCount()`. `dirty()` and `pendingCount()` skip `cat = 'w'` rows while `writing_off = '1'`.
- `markSynced` clears `batch` and `reseal` only on the clean path; on an `expectRev` mismatch (and in the engine's rebase) it
  clears `reseal` and keeps `batch`. A delete forgets a row only when `server_seq IS NULL AND hlc IS NULL`: a detached row
  keeps its HLC, so its tombstone stays local.
- `RecordCodec` gains `category?`, `parentIds?(d)` and `fkFields?` (brake roots, restore-with-links, writing category).

**Engine additions (section 8, `engine/SyncEngine.ts`)**

- **Options.** `onBackup?(reason: 'first-sync' | 'large-change')`: awaited before the first pull until it succeeds
  (`first_backup_done`, set only after success) and when the receive brake trips; a failure sets
  `SyncStatus.warning = { code: 'backup_failed' }` and never blocks. `syncWritingDefault?` (default false; used while the
  account has no `acct.settings` record; the desktop passes false). `brake?` (`Partial<BRAKE_LIMITS> | false`, tests).
- **Methods.** `getSyncWriting()`, `setSyncWriting(on, { currentAuthKey? })`, `recordCategory(type, d)`,
  `restoreVersions(items, batch)` -> `RestoreReport { restored, deleted, skipped }`, `allowBatch(batch)`,
  `confirmDeletes('send' | 'receive')`, `keepMine()`, `keepDeleted()` -> `{ restored, notRestored }`.
- **Status.** `SyncStatus.paused?: { direction, deletes, byKind }`, `localOnly?`, `warning?`.
- **Deadlock warning.** `setSyncWriting`, `restoreVersions`, `keepDeleted` and `confirmDeletes` wait for the running sync to
  end (the engine's exclusive lock). `onApplied` and adapter `afterApply` run inside that run, so never call them (or
  `HistoryClient`) from those callbacks and wait for the result.
- **Run order:** account check, first-sync backup, derived ids, opaque retry, pull, push of the settings record, purge-gen
  check, purge pass (when due), push. `reencryptAll` sets `dirty = 1, rev + 1, reseal = 1` (and re-seals the settings record);
  such pushes carry no batch and no `b`. Before each push `assignBatches` persists batches; `prepare` seals `b` and sends `batch`.
- **Mass-delete brake.** A delete counts only as a root: none of its parents (`parentIds` of its `base_json`) is tombstoned
  in the same set. It trips above 25 root deletes (`BRAKE_LIMITS.maxDeletes`), or at >= 5 and > 10 % of a kind's tracked
  rows. The held set is the roots plus all their descendants, parents first. **Send:** everything else is pushed; the held
  rows wait. `confirmDeletes('send')` lets the next run past; `keepDeleted()` rebuilds the held rows from `base_json`
  under `applyRemote` and marks them clean (a row with no base is reported in `notRestored`). **Receive:** checked after the
  page is decrypted and before its transaction, counting only tombstones that open with `del: true` and hit live local rows,
  cumulative per run; the run stops with the cursor unmoved, `onBackup('large-change')` runs and `paused` is set.
  `confirmDeletes('receive')` applies them on the next run; `keepMine()` applies the page but leaves each braked row live,
  dirty, with `server_seq = tomb.seq`, `hlc = max(row.hlc, tomb.h)` so the next push resurrects it. Undo and restore are not
  exempt: `HistoryClient` counts the deletes first, asks above `confirmAtDeletes` (default 5), then calls `allowBatch`.
  Purge passes never count.
- **Restore.** `restoreVersions` writes a new local edit under the same record id. Upserts, in one `applyRemote`
  transaction, parents first: decode and upsert the row; create the tracker row if missing; `server_seq = max(row.server_seq,
  current.seq)`, `hlc = max(row.hlc, current.h)` (never the restored version's own `h`), `dirty = 1`, `deleted = 0`, `rev + 1`,
  the batch; `base_json` untouched. A stale tombstone row on the new local key moves to its own synthetic key. Deletes are
  ordinary triggered deletes (FK cascades tracked) and every row that became a dirty tombstone is stamped with the batch; with
  no local row a synthetic tombstone row is created. Skip reasons: `missing-parent`, `unknown-type`, `failed`,
  `sync-writing-off`. Then `afterApply` / `onApplied` and a debounced push.

**Sync my writing (design section 13 and 14 A)**

- **Writing category** (`RecordCodec.category`, rows tagged `cat`): `user_note`, `user_commentary`, `note_verse_link`,
  `content_verse_link`, `verse_link` with a note/document/journal/prayer source, `journal_entry`, `prayer_item`,
  `prayer_update`, `pinned_item` with `item_type = 'note'`, desktop `bn.file`, and conflict copies of those. Everything else
  (highlights, bookmarks, cross references, collections, reading plans, Memory, extension data) is general and always syncs.
- **Setting record.** Engine-owned natural-key record `t = 'acct.settings'`, id `deriveRecordId(idk, 'acct.settings', 'v1')`,
  `d = { syncWriting, purgeGen }`, LWW by HLC, kept in `sync_state`, handled in `applyOne` before any codec lookup. An account
  with no record is off (default **off**; the sign-up checkbox writes it).
- **Off.** Push leaves writing rows out (they stay dirty, counted in `SyncStatus.localOnly`); pulls still apply everything.
  `setSyncWriting(false)` writes and pushes the record, then, after the pull has resolved the setting (our own off accepted or
  a remote off applied), runs a **purge pass**: `POST records/purge` for every writing record id this device knows with a
  server seq (live or tombstone) plus writing items in `sync_pending`, 500 per call (`PURGE_BATCH`). Then it detaches the rows
  locally: `server_seq = NULL, dirty = 1, rev + 1, batch = SYSTEM`; `base_json` and `hlc` are kept, so a later re-upload of
  identical content is a replay, not a conflict copy. Every device that applies an off record runs the same idempotent pass.
  Writing tombstones made while off are kept locally and pushed as new tombstones on turn-on (a newer delete wins by HLC).
- **No tombstones.** A purge produces no change in any pull: other devices keep their local copies and nothing reaches the
  brake. A purged record can come back only as a fresh upload (`baseSeq null`).
- **purgeGen.** `account.purge_gen` is bumped by every `records/purge`, returned in `PullResponse.purgeGen` and copied into
  the settings record. A device that sees a higher value than its stored `purge_gen` detaches all its writing rows (they
  re-upload when the setting is on, and the purge pass removes them when it is off), whatever the setting says: this heals a
  missed off-on cycle and a purge made with a stolen session.
- **Turn-on.** `setSyncWriting(true)` stamps held-back writing rows SYSTEM; they upload as "Initial upload". A stale
  `server_seq` (from a purge the device missed) meets the synthetic "no such row" conflict and is re-sent as new.
- `HistoryClient` and `restoreVersions` skip writing types while the setting is off (`sync-writing-off`).
- **Limit.** Opaque records cannot be categorised and stay on the server.

**HistoryClient (`history/HistoryClient.ts`)**

- Deps: `api` (`history`), `cipher.open`, `engine` (`syncNow`, `restoreVersions`, `allowBatch`, `getSyncWriting`,
  `recordCategory`), `status` (the engine's store), `tracker.lookupByRecordId`, `codecs.byType`, optional `deviceName`,
  `now`, `random`, `confirmAtDeletes`.
- Reads: `deleted({ before })` (Recently deleted), `versions(id)` (newest first), `activity({ before })` (batches grouped by
  the server tag, newest first; the sealed `b` of the after-version is checked where present and a mismatch marks the item
  `unverified`, excluded from Undo). Times are epoch ms.
- Writes: `restore(ids, { withLinks = true, confirm })` (a note brings back items deleted in the same batch that reference it
  through a codec FK), `restoreVersion(id, versionId)`, `undo(batchId, { force, confirm })` (each record goes back to
  `before`, or is deleted when `before` is null; records with `currentSeq != afterSeq`, a dirty local row or an unverified
  item are skipped as `changed-later` unless `force`). Above `confirmAtDeletes` deletes the report has `needsConfirm: n` and
  nothing is written until called again with `confirm: true`.
- Every restore and undo first runs `syncNow()` and refuses unless the engine is idle (`HistoryError('not_idle')`);
  `system_batch`, `unknown_batch` and `failed` are the other codes. Skip reasons: `changed-later`, `unverified`,
  `unreadable`, `sync-writing-off`, `not-found`, `missing-parent`, `unknown-type`, `failed`. Never call it from `onApplied`.

**AccountClient additions (section 9)**

`signUp({ email?, username?, password, private?, syncWriting?, ... })`, `signIn(login, pw)`, `signInWithRecoveryCode(login,
code, newPw)`, `setMode(mode, pw, { purgeHistory })`, `mode()`, `rotateKeys` (fresh escrow wrap in Recoverable mode),
`addOrChangeEmail`, `removeEmail`, `setUsername`, `profile()`, `resetMode(token)`, `restoreWithEmailLink(token, pw, { signIn })`,
`startOver(token, pw, email?)`, `currentAuthKeyFor(pw)`, `deleteHistory(pw)`. New dep `beforeKeyChange?()`: the host stops the
engine and awaits its run before `setMode` / `rotateKeys`. Going "Only I can unlock" rotates the account key, drops the
escrow wrap and signs out other devices; the server keeps no usable escrow copy. After `signIn` / `resume` the host calls
`profile()` for the email (the status holds none). Username-only accounts have `emailVerified` false: never gate sync on it
when `hasUsername`.

---

## 1. `packages/core/src/Sync/types.ts` — shared primitives

```ts
import type { KdfParamsJson } from '../Crypto';

/** 16 random bytes as 32 lowercase hex chars. Account ids, record ids, device ids (device: 8 bytes / 16 hex). */
export type HexId = string;
export type AccountId = HexId;   // 32 hex, generated by the client at sign-up
export type RecordId = HexId;    // 32 hex; random, or derived (deriveRecordId) for natural-key records
export type DeviceId = string;   // 16 hex

/**
 * Hybrid logical clock, fixed width so string comparison == causal order:
 * `${ms 12 hex}:${counter 4 hex}:${deviceId 16 hex}` e.g. "0192f3a1b2c3:0000:9f3c0a1b2c3d4e5f".
 */
export type HlcString = string;

/** Record types. Core tables use their table name; extension and file records use these prefixes. */
export type RecordType =
  | 'user_commentary' | 'user_note' | 'note_verse_link' | 'content_verse_link' | 'verse_link'
  | 'user_text_markup' | 'user_cross_reference' | 'collection' | 'pinned_item'
  | 'reading_plan' | 'reading_plan_day' | 'reading_plan_passage' | 'user_reading_progress'
  | 'prayer_item' | 'prayer_update' | 'journal_entry' | 'user_data_item'
  | 'ext.kv' | 'ext.db' | 'bn.file';

/** Decrypted content of one record (the JSON inside the envelope, before padding). */
export interface RecordPlaintext {
  /** Record type. Unknown types MUST be kept opaque by readers, never dropped or deleted. */
  t: RecordType | string;
  /** Codec version of `d` for this type (starts at 1). A reader seeing a higher version keeps the record opaque. */
  cv: number;
  h: HlcString;
  /** Writing device. */
  dev: DeviceId;
  /** Type-specific payload; foreign keys are RecordIds, never local ids. */
  d: Record<string, unknown>;
}

/** What the server stores and returns per record. */
export interface EncryptedRecord {
  id: RecordId;
  seq: number;          // server-assigned, strictly increasing per account
  deleted: boolean;     // tombstone: blob is null  [superseded by R1: the blob is the sealed tombstone, see Changes]
  blob: Uint8Array | null;
}

export type { KdfParamsJson };
```

## 2. `packages/core/src/Sync/crypto/labels.ts` and `keys.ts` — key hierarchy (W1-B, Opus)

```ts
// labels.ts — every HKDF info / AAD prefix used by sync. Never reuse a label for a second purpose.
export const LABELS = {
  auth: 'kth-auth-v1',                    // master -> authKey (sent to server at login)
  kek: 'kth-kek-v1',                      // master -> KEK (wraps account key; never leaves client)
  recoveryWrap: 'kth-recovery-wrap-v1',   // recovery code -> wrapping key for the account key
  recoveryAuth: 'kth-recovery-auth-v1',   // recovery code -> recoveryAuthKey (server keeps its SHA-256)
  akWrap: 'kth-ak-wrap-v1',               // AAD prefix when wrapping the account key
  dkWrap: 'kth-dk-wrap-v1',               // AAD prefix when wrapping a data key under the account key
  idkWrap: 'kth-idk-wrap-v1',             // AAD prefix when wrapping the record-id key
  recordId: 'kth-recid-v1',               // HMAC domain for derived record ids
  record: 'kth-rec-v1',                   // AAD prefix of every record blob
  deviceName: 'kth-devname-v1',           // AAD prefix of encrypted device names
  backupAccountSlot: 'kth-backup-wrap-v1',// accountKey -> KEK of a .bbk "account" key slot (W4-C)
} as const;
```

```ts
// keys.ts
import type { KdfParams, RandomSource } from '../../Crypto';
import type { AccountId, DeviceId } from '../types';

/** Output of Argon2id(password) split by HKDF (salt empty, 32 bytes each). */
export interface PasswordKeys { authKey: Uint8Array; kek: Uint8Array }

/** Everything a signed-in, unlocked device holds in memory. Never serialised except through ISecretStore. */
export interface UnlockedAccount {
  accountId: AccountId;
  accountKey: Uint8Array;                 // 32 B random, created at sign-up (new one only on "rotate")
  recordIdKey: Uint8Array;                // 32 B random, created at sign-up, survives rotation
  dataKeys: Map<number, Uint8Array>;      // epoch -> 32 B data key
  currentEpoch: number;
}

/** Wire form of a wrapped key: b64url(nonce 12 || ciphertext 32 || tag 16). */
export type WrappedKey = string;

export interface KeysetWire { epoch: number; wrappedDataKey: WrappedKey }

/** Material the client sends at sign-up / "start over" (all key fields already wrapped). */
export interface AccountKeyMaterial {
  kdf: KdfParamsJson;
  authKey: string;                 // b64url(32); server stores SHA-256
  wrappedAkPassword: WrappedKey;   // AAD = akWrap || accountId(16) || "password"
  recoveryAuthKey: string;         // b64url(32); server stores SHA-256
  wrappedAkRecovery: WrappedKey;   // AAD = akWrap || accountId(16) || "recovery"
  wrappedRecordIdKey: WrappedKey;  // under accountKey, AAD = idkWrap || accountId(16)
  keysets: KeysetWire[];           // AAD = dkWrap || accountId(16) || u32be(epoch)
  currentEpoch: number;
}

/** Password -> Argon2id (validated, NFC) -> HKDF split. `kdf` lets desktop run Argon2id in its worker. */
export function derivePasswordKeys(
  password: string, params: KdfParams,
  kdf?: (password: string, params: KdfParams) => Promise<Uint8Array>,
): Promise<PasswordKeys>;

/** New account: random accountId/accountKey/recordIdKey/epoch-0 data key, a fresh recovery code, and wire material. */
export function createAccountMaterial(opts: {
  password: string; kdfCost?: Partial<Pick<KdfParams, 'm' | 't' | 'p'>>;
  random?: RandomSource; kdf?: (p: string, k: KdfParams) => Promise<Uint8Array>;
}): Promise<{ accountId: AccountId; material: AccountKeyMaterial; unlocked: UnlockedAccount; recoveryCode: string }>;

/** Unwrap after login (password path). Throws AuthError on any tag failure ("wrong password or damaged keys"). */
export function unlockWithPassword(accountId: AccountId, kek: Uint8Array, wrappedAk: WrappedKey,
  wrappedIdk: WrappedKey, keysets: KeysetWire[], currentEpoch: number): Promise<UnlockedAccount>;

/** Unwrap with a recovery code (normalised by parseRecoveryCode first). */
export function unlockWithRecoveryCode(accountId: AccountId, code: string, wrappedAkRecovery: WrappedKey,
  wrappedIdk: WrappedKey, keysets: KeysetWire[], currentEpoch: number): Promise<UnlockedAccount>;

/** Password change: new salt + auth key, re-wrap the SAME account key. */
export function rewrapForNewPassword(u: UnlockedAccount, newPassword: string,
  opts?: { random?: RandomSource; kdf?: (p: string, k: KdfParams) => Promise<Uint8Array> }):
  Promise<{ kdf: AccountKeyMaterial['kdf']; authKey: string; wrappedAkPassword: WrappedKey }>;

/** New recovery code: re-wrap the account key; old recovery wrap is replaced server-side. */
export function newRecoveryWrap(u: UnlockedAccount, random?: RandomSource):
  Promise<{ recoveryCode: string; recoveryAuthKey: string; wrappedAkRecovery: WrappedKey }>;

/** Suspected compromise: new account key; ALL old data keys re-wrapped under it plus a new epoch; recordIdKey kept. */
export function rotateAccountKey(u: UnlockedAccount, password: string, random?: RandomSource):
  Promise<{ unlocked: UnlockedAccount; material: AccountKeyMaterial; recoveryCode: string }>;

/** Recovery code: 160 random bits as 32 Crockford base32 chars, shown as 8 groups of 4 ("ABCD-EFGH-..."). */
export function generateRecoveryCode(random?: RandomSource): string;
/** Accepts any case, spaces/dashes, and Crockford aliases (O->0, I/L->1); throws RangeError if not 160 bits. */
export function parseRecoveryCode(input: string): Uint8Array;

/** Deterministic id for natural-key records (ext KV, reading progress): first 16 B of HMAC-SHA256(recordIdKey, scope || 0x00 || key). */
export function deriveRecordId(recordIdKey: Uint8Array, scope: string, naturalKey: string): Promise<string>;

/** Device names are encrypted under the account key (AAD = deviceName || accountId || deviceId). */
export function sealDeviceName(u: UnlockedAccount, deviceId: DeviceId, name: string): Promise<string>;
export function openDeviceName(u: UnlockedAccount, deviceId: DeviceId, sealed: string): Promise<string>;

/** 0078 floor/ceiling applies; a server offering lower params is refused (KdfParamsError) before any work. */
export { validateKdfParams } from '../../Crypto';
```

## 3. `packages/core/src/Sync/crypto/RecordCipher.ts` — record envelope (W1-B)

```ts
import type { RandomSource } from '../../Crypto';
import type { RecordId, RecordPlaintext } from '../types';
import type { UnlockedAccount } from './keys';

/**
 * blob = 0x01 | u32be(epoch) | nonce(12) | AES-256-GCM(dataKey[epoch], padded, aad) (ct || tag16)
 * aad  = utf8("kth-rec-v1") || accountId(16 B) || recordId(16 B) || u32be(epoch)
 * padded = u32be(len(json)) || json || 0x00.. up to the next multiple of 1024 (json <= 64 KiB) or 16384 (larger)
 * Max plaintext json 1 MiB - 4 (RecordTooLargeError above).
 */
export const RECORD_BLOB_VERSION = 1;
export const MAX_RECORD_JSON = 1024 * 1024 - 4;

export class RecordTooLargeError extends Error {}
/** Blob version or epoch this client cannot read (keep the record opaque; do not treat as damage). */
export class UnknownEpochError extends Error {}

export interface RecordCipher {
  seal(id: RecordId, pt: RecordPlaintext): Promise<Uint8Array>;
  /** Throws AuthError on tamper/swap (AAD mismatch), UnknownEpochError, or SyntaxError for bad JSON. */
  open(id: RecordId, blob: Uint8Array): Promise<RecordPlaintext>;
  /** Count of seals under the current epoch this session; engine asks for a new epoch after 2^30. */
  readonly sealsThisEpoch: number;
}

export function createRecordCipher(u: UnlockedAccount, random?: RandomSource): RecordCipher;
```

## 4. `packages/core/src/Sync/tracking/*` — HLC and change tracking (W1-C, Opus)

```ts
// Hlc.ts
export interface HlcClock {
  /** Local event at wall time `wallMs` (default Date.now()). Monotonic even if the wall clock goes back. */
  tick(wallMs?: number): HlcString;
  /** Merge a remote timestamp (on pull). Rejects remote HLCs more than `maxDriftMs` (default 24 h) ahead of wall time. */
  receive(remote: HlcString, wallMs?: number): HlcString;
  readonly last: HlcString;
}
export function createHlc(deviceId: DeviceId, last?: HlcString, maxDriftMs?: number): HlcClock;
export function compareHlc(a: HlcString, b: HlcString): number;
export function parseHlc(s: HlcString): { ms: number; counter: number; deviceId: DeviceId };
```

Tables the tracker creates (names are fixed; W1-A adds them to `EXCLUDED_TABLES`, removes the unused `sync_metadata`):

```sql
CREATE TABLE IF NOT EXISTS sync_record (
  table_name   TEXT NOT NULL,        -- registry table, or 'ext.kv', 'ext.db:<extId>/<db>/<table>', 'bn.file'
  local_key    TEXT NOT NULL,        -- pk as text; composite pks joined with char(31)
  record_id    TEXT UNIQUE,          -- NULL until assigned (derived ids are assigned at push time)
  changed_ms   INTEGER NOT NULL,     -- wall ms of the last local change (set by triggers)
  hlc          TEXT,                 -- HLC of the version last pushed or applied
  server_seq   INTEGER,              -- seq of the server version this row is based on; NULL = never on server
  dirty        INTEGER NOT NULL DEFAULT 1,
  deleted      INTEGER NOT NULL DEFAULT 0,
  base_json    TEXT,                 -- RecordPlaintext.d as last synced (3-way merge base)
  PRIMARY KEY (table_name, local_key)
);
CREATE INDEX IF NOT EXISTS sync_record_dirty ON sync_record(dirty) WHERE dirty = 1;
CREATE TABLE IF NOT EXISTS sync_state   (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- keys below
CREATE TABLE IF NOT EXISTS sync_opaque  (record_id TEXT PRIMARY KEY, server_seq INTEGER NOT NULL, blob BLOB);
CREATE TABLE IF NOT EXISTS sync_pending (record_id TEXT PRIMARY KEY, server_seq INTEGER NOT NULL,
                                         plaintext TEXT NOT NULL, missing TEXT NOT NULL); -- child waiting for parent
-- sync_state keys: 'device_id', 'account_id', 'cursor' (last pulled seq), 'hlc_last', 'applying' ('1' while applying remote changes)
-- [R1 adds 'idk_fp' and 'epoch_max', written by the engine; see Changes]
```

```ts
// ChangeTracker.ts
import type { ISql } from '../../Data/Core/ISql';

export interface TrackedTable {
  table: string;                  // e.g. 'user_note'
  pk: string[];                   // from the registry
  kind: string;                   // sync_record.table_name value (normally === table)
}

export interface DirtyRow {
  kind: string; localKey: string; recordId: RecordId | null;
  changedMs: number; serverSeq: number | null; deleted: boolean; baseJson: string | null;
}

export interface ChangeTracker {
  /** Idempotent: create sync_* tables and AFTER INSERT/UPDATE/DELETE triggers for `tables`.
   *  Triggers do nothing while sync_state.applying = '1'. Existing rows are enrolled as dirty (first upload). */
  install(tables: TrackedTable[]): void;
  /** Drop triggers and sync_* tables (sign-out). Local user data is untouched. */
  uninstall(): void;
  dirty(limit: number): DirtyRow[];
  pendingCount(): number;
  /** After a successful push or an applied pull. */
  markSynced(kind: string, localKey: string, v: { recordId: RecordId; serverSeq: number; hlc: HlcString; baseJson: string | null; deleted: boolean }): void;
  assignRecordId(kind: string, localKey: string, recordId: RecordId): void;
  lookupByRecordId(recordId: RecordId): { kind: string; localKey: string; deleted: boolean; dirty: boolean; serverSeq: number | null; baseJson: string | null; hlc: HlcString | null } | undefined;
  lookupByLocal(kind: string, localKey: string): { recordId: RecordId | null } | undefined;
  /** Runs `fn` in one transaction with sync_state.applying = '1'; restores '0' even if fn throws (rollback). */
  applyRemote<T>(fn: () => T): T;
  state: { get(key: string): string | undefined; set(key: string, value: string): void };
  /** Store / list / delete undecodable records and children awaiting parents. */
  opaque: { put(id: RecordId, seq: number, blob: Uint8Array | null): void; all(): Array<{ id: RecordId; seq: number; blob: Uint8Array | null }>; remove(id: RecordId): void };
  pending: { put(id: RecordId, seq: number, pt: RecordPlaintext, missing: RecordId[]): void; all(): Array<{ id: RecordId; seq: number; pt: RecordPlaintext; missing: RecordId[] }>; remove(id: RecordId): void };
}

export function createChangeTracker(sql: ISql): ChangeTracker;
/** The tracked set for the user DB: every registry table with cls 'content', plus 'extension_storage' (kind 'ext.kv'). */
export function coreTrackedTables(): TrackedTable[];
```

## 5. `packages/core/src/Sync/codecs/RecordCodec.ts` (W2-A)

```ts
import type { ISql } from '../../Data/Core/ISql';
import type { Row } from '../../Backup/Registry';

export interface ModuleRefResolver {
  /** Local module install id -> portable ref (module uuid, else abbreviation). null = unknown module. */
  toPortable(localModuleId: number | string): string | null;
  toLocal(portable: string): number | string | null;
}

export interface CodecContext {
  sql: ISql;
  tracker: ChangeTracker;
  modules: ModuleRefResolver;
  /** Resolve a parent's local key to its record id, assigning a random one if it has none yet. */
  recordIdFor(kind: string, localKey: string): RecordId;
  /** Resolve a record id to a local key; undefined when the parent has not arrived yet. */
  localKeyFor(recordId: RecordId): string | undefined;   // [R1: optional 2nd arg expectedKind, see Changes]
}

export type DecodeResult =
  | { ok: true; row: Row }                  // ready to upsert
  | { ok: false; missing: RecordId[] };      // park in sync_pending until the parents arrive

export interface RecordCodec {
  type: RecordType | string;
  kind: string;                              // sync_record.table_name it tracks
  version: number;                           // RecordPlaintext.cv written
  /** Null when this row must not sync (e.g. registry skipInMerge rows, default commentary flag). */
  encode(localKey: string, ctx: CodecContext): Record<string, unknown> | null;
  decode(d: Record<string, unknown>, ctx: CodecContext): DecodeResult;
  /** Write a decoded row; returns the local key. Insert when localKey is undefined. */
  upsert(row: Row, localKey: string | undefined, ctx: CodecContext): string;
  remove(localKey: string, ctx: CodecContext): void;
  /** Natural-key records get a derived id; others random. */
  naturalKey?(d: Record<string, unknown>): { scope: string; key: string } | null;
}

export interface CodecRegistry {
  byType(t: string): RecordCodec | undefined;
  byKind(kind: string): RecordCodec | undefined;
  all(): RecordCodec[];
}
export function createCoreCodecs(): RecordCodec[];           // one per synced registry table, generic over TableSpec
export function createCodecRegistry(codecs: RecordCodec[]): CodecRegistry;
```

## 6. `packages/core/src/Sync/merge/MergePolicy.ts` (W2-B, Opus)

```ts
export interface Version { d: Record<string, unknown>; h: HlcString; deleted: boolean }

export type MergeOutcome =
  | { kind: 'takeRemote' }                               // overwrite local, clear dirty
  | { kind: 'keepLocal' }                                // push local with the remote seq as base
  | { kind: 'merged'; d: Record<string, unknown> }       // write merged locally AND push it
  | { kind: 'conflictCopy'; winner: 'local' | 'remote'; copy: Record<string, unknown> }; // loser saved as a new linked record

export interface MergePolicy {
  /** Pure and deterministic: same inputs -> same outcome on every device. `base` = last common synced version. */
  merge(local: Version, remote: Version, base: Version | null): MergeOutcome;
}

export const lwwPolicy: MergePolicy;                     // higher HLC wins; delete beats an OLDER edit only
export function fieldLwwWithBodyCopy(bodyFields: string[], linkField: string): MergePolicy; // notes, prayer, journal
export function policyFor(type: string): MergePolicy;    // table in design "Merge rules per data type"
/** Fractional index for collection/pinned ordering: keyBetween(a, b) with a < result < b, deviceId tiebreak. */
export function keyBetween(a: string | null, b: string | null, deviceId?: string): string;
```

## 7. `packages/core/src/Sync/api.ts` — server API (W0; used by W1-F server and W3-A/B client)

All under `/api/sync/v1`. JSON bodies; byte fields are b64url strings. Web authenticates with the HttpOnly cookie
`kth_sync` (+ Origin check on mutating requests); desktop with `Authorization: Bearer <token>`.

```ts
export const SYNC_API_PREFIX = '/api/sync/v1';
export const LIMITS = { maxRecordBytes: 1024 * 1024 + 64, maxPushRecords: 500, maxPushBodyBytes: 8 * 1024 * 1024,
  maxPullLimit: 1000, defaultQuotaBytes: 100 * 1024 * 1024 } as const;

export interface ApiError { error: ApiErrorCode; message?: string; retryAfterSec?: number }
export type ApiErrorCode = 'bad_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict_email'
  | 'email_unverified' | 'quota_exceeded' | 'too_large' | 'rate_limited' | 'signup_closed' | 'server_error';

export interface InfoResponse { apiVersion: 1; signupOpen: boolean; quotaBytes: number; minKdf: { m: number; t: number };
  termsUrl?: string; privacyUrl?: string; minAge: number }

export interface DeviceWire { id: DeviceId; nameSealed: string }

export interface PreloginRequest  { email: string }
export interface PreloginResponse { kdf: KdfParamsJson }            // fake but stable for unknown emails

export interface SignupRequest { email: string; accountId: AccountId; material: AccountKeyMaterial; device: DeviceWire;
  consent: { terms: true; ageConfirmed: true }; wantToken?: boolean }
export interface SessionResponse {
  accountId: AccountId; emailVerified: boolean;
  wrappedAk: WrappedKey;              // password wrap on login, recovery wrap on /recover
  wrappedRecordIdKey: WrappedKey; keysets: KeysetWire[]; currentEpoch: number;
  token?: string;                     // only when wantToken (desktop); web gets the cookie
}
export interface LoginRequest   { email: string; authKey: string; device: DeviceWire; wantToken?: boolean }
export interface RecoverRequest { email: string; recoveryAuthKey: string; device: DeviceWire; wantToken?: boolean }
export interface VerifyEmailRequest { token: string }
export interface ResetRequest  { email: string }                                  // always 204
export interface ResetConfirmRequest { token: string; material: AccountKeyMaterial; device: DeviceWire; wantToken?: boolean } // wipes records

export type KeysRequest =
  | { kind: 'password'; currentAuthKey: string; kdf: KdfParamsJson; authKey: string; wrappedAkPassword: WrappedKey; signOutOthers: boolean }
  | { kind: 'recovery'; currentAuthKey: string; recoveryAuthKey: string; wrappedAkRecovery: WrappedKey }
  | { kind: 'rotate';   currentAuthKey: string; material: AccountKeyMaterial };    // revokes all other sessions
// 'currentAuthKey' may instead be proof from a recovery session (server accepts a session created by /recover for 'password').

export interface PullResponse { records: EncryptedRecordWire[]; next: number; more: boolean }
export interface EncryptedRecordWire { id: RecordId; seq: number; deleted: boolean; blob: string | null }
export interface PushRecord { id: RecordId; baseSeq: number | null; deleted: boolean; blob: string | null }
export interface PushRequest  { records: PushRecord[] }
export interface PushResponse { accepted: Array<{ id: RecordId; seq: number }>; conflicts: Array<{ id: RecordId; current: EncryptedRecordWire }> }
// Server rule: accept iff (no row and baseSeq === null) or row.seq === baseSeq. Tombstones keep id+seq forever.
// [R1: tombstones also keep their sealed blob; a tombstone push without a blob is refused. See Changes.]

export interface AccountResponse { email: string; emailVerified: boolean; bytesUsed: number; quotaBytes: number; createdAt: string; recordCount: number }
export interface DevicesResponse { devices: Array<{ id: DeviceId; nameSealed: string; createdAt: string; lastSeenAt: string; userAgent: string | null; current: boolean }> }
export interface DeleteAccountRequest { authKey: string }
export interface ServerExport { format: 'kth-sync-export'; version: 1; account: AccountResponse & { accountId: AccountId; kdf: KdfParamsJson };
  devices: DevicesResponse['devices']; keysets: KeysetWire[]; records: EncryptedRecordWire[] }

// Routes: GET info | POST prelogin, signup, login, recover, logout, verify-email, reset, reset/confirm
//         GET account | PUT keys | GET changes?since=&limit= | POST push | GET devices | DELETE devices/:id
//         GET export | DELETE account
```

## 8. `packages/core/src/Sync/engine/*` — transport, secret store, engine, status (W3-A; ISecretStore/SyncStatus used from W2)

```ts
// ISecretStore.ts
export interface ISecretStore {
  get(name: SecretName): Promise<Uint8Array | null>;
  set(name: SecretName, value: Uint8Array): Promise<void>;
  delete(name: SecretName): Promise<void>;
  /** 'persistent' = survives restart; 'memory' = web "remember this device" off. */
  readonly persistence: 'persistent' | 'memory';
}
export type SecretName = 'sync.unlocked' | 'sync.token';   // 'sync.unlocked' = serialised UnlockedAccount
export function serializeUnlocked(u: UnlockedAccount): Uint8Array;   // versioned binary, W1-B
export function deserializeUnlocked(b: Uint8Array): UnlockedAccount;
export class MemorySecretStore implements ISecretStore { /* tests + web "don't remember" */ }

// ISyncTransport.ts
export interface ISyncTransport {
  pull(since: number, limit: number, signal?: AbortSignal): Promise<{ records: EncryptedRecord[]; next: number; more: boolean }>;
  push(records: PushRecord[], signal?: AbortSignal): Promise<{ accepted: Array<{ id: RecordId; seq: number }>; conflicts: Array<{ id: RecordId; current: EncryptedRecord }> }>;
}
export class SyncHttpError extends Error { constructor(readonly status: number, readonly body: ApiError | null); }
export interface HttpClientOptions { baseUrl: string; /* origin; SYNC_API_PREFIX appended */
  auth: { kind: 'cookie' } | { kind: 'bearer'; token: () => Promise<string | null> };
  fetch?: typeof fetch; onUnauthorized?: () => void }
export class SyncApiClient {                   // typed wrapper for every route in api.ts (W3-A)
  constructor(o: HttpClientOptions);
  info(): Promise<InfoResponse>; prelogin(r: PreloginRequest): Promise<PreloginResponse>;
  signup(r: SignupRequest): Promise<SessionResponse>; login(r: LoginRequest): Promise<SessionResponse>;
  recover(r: RecoverRequest): Promise<SessionResponse>; logout(): Promise<void>;
  verifyEmail(r: VerifyEmailRequest): Promise<void>; reset(r: ResetRequest): Promise<void>;
  resetConfirm(r: ResetConfirmRequest): Promise<SessionResponse>; account(): Promise<AccountResponse>;
  keys(r: KeysRequest): Promise<void>; devices(): Promise<DevicesResponse>; revokeDevice(id: DeviceId): Promise<void>;
  exportAll(): Promise<ServerExport>; deleteAccount(r: DeleteAccountRequest): Promise<void>;
  transport(): ISyncTransport;
}

// SyncStatus.ts  (a core ReadableStore, so both apps' hooks can read it)
import type { ReadableStore } from '../../Ui/ReadableStore';
export interface SyncStatus {
  state: 'signed-out' | 'locked' | 'idle' | 'syncing' | 'offline' | 'error';
  accountEmail?: string; lastSyncedAt?: string; pending: number; opaque: number;
  error?: { code: ApiErrorCode | 'crypto' | 'network' | 'internal'; message: string };
}
export interface SyncStatusStore extends ReadableStore<SyncStatus> { set(patch: Partial<SyncStatus>): void }
export function createSyncStatusStore(initial?: Partial<SyncStatus>): SyncStatusStore;

// SyncEngine.ts
export interface SyncEngineOptions {
  sql: ISql; tracker: ChangeTracker; codecs: CodecRegistry; cipher: RecordCipher; transport: ISyncTransport;
  unlocked: UnlockedAccount; hlc: HlcClock; status: SyncStatusStore; modules: ModuleRefResolver;
  /** Extra sources that are not rows of `sql` (desktop .bn files, extension DBs). */
  adapters?: SyncAdapter[];
  now?: () => number; pageSize?: number;           // default 500
}
export interface SyncAdapter {
  kind: string;                                    // e.g. 'bn.file', 'ext.db:<ext>/<db>/<table>'
  codec: RecordCodec;
  /** Called before each push to let the adapter mark its own dirty rows (e.g. scan .bn mtimes). */
  collect?(): Promise<void>;
  /** Called after applyRemote committed, outside the SQL transaction (file writes, extension events). */
  afterApply?(changed: Array<{ kind: string; localKey: string; deleted: boolean }>): Promise<void>;
}
export interface SyncResult { pulled: number; pushed: number; conflicts: number; conflictCopies: number; opaque: number }
export class SyncEngine {
  constructor(o: SyncEngineOptions);
  /** pull -> merge -> push; retries conflicts up to 3 times; single-flight (concurrent calls share one run). */
  syncNow(signal?: AbortSignal): Promise<SyncResult>;
  /** Called after a local edit; debounced 5 s. */
  notifyLocalChange(): void;
  /** Start/stop the 5 min timer + online/visibility hooks supplied by the host. */
  start(scheduler: SyncScheduler): void; stop(): void;
}
export interface SyncScheduler { every(ms: number, fn: () => void): () => void; onOnline(fn: () => void): () => void }
```

## 9. `packages/core/src/Sync/account/AccountClient.ts` (W3-B, Opus)

```ts
export interface AccountClientDeps {
  api: SyncApiClient; secrets: ISecretStore; status: SyncStatusStore;
  kdf?: (password: string, params: KdfParams) => Promise<Uint8Array>;   // desktop worker
  deviceId: DeviceId; deviceName: () => string; random?: RandomSource;
  /** Minimum password strength 0-4 (default 3) via the lazy estimator in Sync/password.ts. */
  minStrength?: number;
}
export class WeakPasswordError extends Error { constructor(readonly score: number, readonly feedback: string[]); }

export class AccountClient {
  constructor(d: AccountClientDeps);
  /** Returns the recovery code: the UI MUST show it and require re-typing 4 random characters before continuing. */
  signUp(email: string, password: string, consent: SignupRequest['consent']): Promise<{ recoveryCode: string }>;
  signIn(email: string, password: string): Promise<void>;        // refuses KDF params below floor
  signInWithRecoveryCode(email: string, code: string, newPassword: string): Promise<{ recoveryCode: string }>; // sets new password + new code
  /** Restore a remembered device from ISecretStore; 'locked' if nothing stored. */
  resume(): Promise<UnlockedAccount | null>;
  changePassword(current: string, next: string, signOutOthers: boolean): Promise<void>;
  regenerateRecoveryCode(currentPassword: string): Promise<{ recoveryCode: string }>;
  rotateKeys(currentPassword: string): Promise<{ recoveryCode: string }>;   // engine then re-encrypts everything
  startOver(token: string, password: string): Promise<{ recoveryCode: string }>; // reset-by-email path
  signOut(opts: { wipeLocal: boolean }): Promise<void>;
  deleteAccount(password: string): Promise<void>;
  readonly unlocked: UnlockedAccount | null;
}

// Sync/password.ts
export function passwordStrength(pw: string, userInputs?: string[]): Promise<{ score: 0 | 1 | 2 | 3 | 4; feedback: string[] }>;
```

## 10. Extension sync (W3-C) — manifest, host API, record shapes

`packages/core/src/Extensions/ExtensionManifest.ts` (W3-C owns; also the JSON schema + parity test):

```ts
export interface ExtensionUserDataConfig {
  backup?: boolean;
  /** Sync the KV store end-to-end encrypted when the user is signed in. Default false. */
  sync?: boolean;
  databases?: Record<string, {
    backup?: boolean;
    /** Sync these tables row by row. Each table needs a single INTEGER PRIMARY KEY. */
    sync?: boolean | { tables: Record<string, ExtensionSyncTableDecl> };
  }>;
}
export interface ExtensionSyncTableDecl {
  pk: string;                                   // INTEGER PRIMARY KEY column
  fks?: Record<string, string>;                 // column -> table (must also be declared); translated to record ids
  merge?: 'lww' | 'appendOnly';                 // appendOnly: rows are never updated (review logs) -> union, updates ignored
  moduleColumns?: string[];                     // Bible module ids to translate like core highlights
}
```

`packages/core/src/Extensions/ExtensionApiTypes.ts` (IStorageApi additions, W3-C):

```ts
  /** Sync state for this extension's opted-in data. Never exposes keys or other extensions' data. */
  syncStatus(): Promise<{ enabled: boolean; signedIn: boolean; lastSyncedAt?: string }>;
// New event on the extension events API: 'storage.synced' { kv: string[]; tables: Record<string, number> }
// fired after remote changes to this extension's KV keys / DB tables were applied.
```

Record payloads (`RecordPlaintext.d`):

```ts
// t = 'ext.kv', id = deriveRecordId(idk, 'ext.kv', extId + '\u001f' + key)
interface ExtKvData { ext: string; key: string; value: string /* JSON text as stored */; updatedAt: number }
// t = 'ext.db', id random per row
interface ExtDbData { ext: string; db: string; table: string; row: Record<string, unknown> /* fks as RecordIds, pk omitted */ }
// t = 'bn.file', id = deriveRecordId(idk, 'bn.file', relPath lowercased NFC)
interface BnFileData { path: string; bn: unknown /* whole .bn JSON */; mtime: string }
```

Rules: only declared tables of declared databases; host-owned bookkeeping in the extension DB is `_kth_sync_record`
(same shape as `sync_record`) and `_kth_sync_state`; `ExtensionSqlGuard` rejects extension SQL naming any `_kth_`
object. A client without the extension installed (and every web client) keeps its records opaque in the user DB's
`sync_opaque` and applies them when the extension is installed.

## 11. Server package `packages/sync-server/src/*` (W1-F, W2-C, W2-D)

```ts
// types.ts
import type { ISql } from '@bible/core';
export interface SyncServerOptions {
  sql: ISql;                               // its own SQLite file (WAL), never a module DB
  serverSecret: Uint8Array;                // 32 B, persisted by the host; HMAC for fake prelogin salts
  publicUrl: string;                       // for email links
  email: EmailSender;
  signupOpen?: boolean; quotaBytes?: number; minAge?: number; termsUrl?: string; privacyUrl?: string;
  allowedOrigins: string[];                // Origin check for cookie-auth writes
  cookieSecure?: boolean;                  // false only for http://localhost dev
  now?: () => number; random?: (n: number) => Uint8Array; log?: (level: 'info' | 'warn' | 'error', msg: string, meta?: object) => void;
}
export interface EmailSender { send(m: { to: string; subject: string; text: string; html?: string }): Promise<void> }
export interface SyncServer {
  router: import('express').Router;        // mount at SYNC_API_PREFIX; carries its own json parser (8 MB) and rate limits
  purgeExpired(): Promise<{ accounts: number; tokens: number; sessions: number }>;  // host runs hourly
  close(): void;
}
export function createSyncServer(o: SyncServerOptions): SyncServer;

// store/SyncStore.ts (W1-F) — all queries scoped by account_id
export interface SyncStore {
  migrate(): void;
  accounts: { create(a: NewAccount): void; byEmail(email: string): AccountRow | undefined; byId(id: string): AccountRow | undefined;
    update(id: string, patch: Partial<AccountRow>): void; delete(id: string): void };
  sessions: { create(s: SessionRow): void; byTokenHash(h: Uint8Array): SessionRow | undefined; touch(h: Uint8Array, at: number): void;
    deleteForDevice(accountId: string, deviceId: string): void; deleteAllExcept(accountId: string, keepHash?: Uint8Array): void };
  devices: { upsert(d: DeviceRow): void; list(accountId: string): DeviceRow[]; delete(accountId: string, id: string): void };
  keysets: { replaceAll(accountId: string, ks: KeysetWire[]): void; list(accountId: string): KeysetWire[] };
  records: { changes(accountId: string, since: number, limit: number): EncryptedRecordWire[];
    /** One transaction: seq check, quota check, next_seq bump, bytes_used update. */
    push(accountId: string, recs: PushRecord[], quotaBytes: number): PushResponse | { error: 'quota_exceeded' };
    count(accountId: string): number; wipe(accountId: string): void };
  emailTokens: { create(t: EmailTokenRow): void; consume(hash: Uint8Array, purpose: 'verify' | 'reset', now: number): EmailTokenRow | undefined };
}
// Row types mirror the design's server schema plus: recovery_auth_hash, wrapped_idk, current_epoch, session.kind ('normal' | 'recovery').
```

## 12. Web user DB worker `apps/web/src/userdb/protocol.ts` (W1-E)

```ts
/** Main thread <-> user-DB worker (one leader tab owns OPFS via navigator.locks 'kth-userdb'; others proxy over BroadcastChannel 'kth-userdb'). */
export type UserDbRequest =
  | { op: 'open' }                                          // create/upgrade schema (core createUserSchema)
  | { op: 'call'; repo: UserRepoName; method: string; args: unknown[] }
  | { op: 'sync'; action: 'configure'; baseUrl: string; remember: boolean }
  | { op: 'sync'; action: 'account'; method: keyof AccountClientMethods; args: unknown[] }
  | { op: 'sync'; action: 'syncNow' }
  | { op: 'backup'; action: 'exportPlain' | 'exportEncrypted'; password?: string }
  | { op: 'wipe' };                                          // sign-out with wipeLocal / delete account
export type UserRepoName = 'notes' | 'commentaries' | 'markup' | 'collections' | 'crossRefs' | 'verseLinks' | 'readingPlans' | 'prayer' | 'journal';
export type UserDbResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: { name: string; message: string; code?: string } };
export type UserDbEvent = { event: 'changed'; tables: string[] } | { event: 'syncStatus'; status: SyncStatus } | { event: 'leader'; isLeader: boolean };
type AccountClientMethods = Pick<AccountClient, 'signUp' | 'signIn' | 'signInWithRecoveryCode' | 'resume' | 'changePassword'
  | 'regenerateRecoveryCode' | 'rotateKeys' | 'startOver' | 'signOut' | 'deleteAccount'>;

/** Sync ISql over @sqlite.org/sqlite-wasm oo1 + opfs-sahpool VFS (worker only). */
export function createWasmSql(db: unknown /* oo1.DB */, path: string): ISql;
```

`apps/web/src/userdb/IndexedDbSecretStore.ts` (W2-F): `class IndexedDbSecretStore implements ISecretStore` — DB
`kth-secrets`, store `keys`; a non-extractable AES-GCM `CryptoKey` (created once, `extractable: false`) wraps each value
(AAD = utf8(name)); `persistence: 'persistent'`. Runs inside the user-DB worker.

## 13. Desktop IPC (superseded: now `electron/modules/accounts/types.ts`, see Changes above)

```ts
export const SYNC_CHANNELS = ['sync:status', 'sync:info', 'sync:signUp', 'sync:signIn', 'sync:recover', 'sync:signOut',
  'sync:changePassword', 'sync:newRecoveryCode', 'sync:rotate', 'sync:devices', 'sync:revokeDevice', 'sync:syncNow',
  'sync:setServerUrl', 'sync:deleteAccount', 'sync:exportServerData'] as const;
export const SYNC_EVENTS = ['sync:statusChanged'] as const;
export type SyncIpcResult<T> = { ok: true; value: T } | { ok: false; code: ApiErrorCode | 'weak_password' | 'crypto' | 'network' | 'internal'; message: string };
export interface DesktopSyncSettings { serverUrl: string /* default https://<official> */; askPasswordEachLaunch: boolean; secretStoreWeak: boolean /* linux basic_text */ }
```

## 14. Account UI components `packages/ui/src/account/*` (W5-A; W5-B/C code against these props)

Labels are props with English defaults (package rule); no i18n library, no fetch; kth-* classes only.

```ts
export interface PasswordStrength { score: 0 | 1 | 2 | 3 | 4; feedback: string[] }
export interface SignUpFormProps { onSubmit(v: { email: string; password: string; consentTerms: boolean; ageConfirmed: boolean }): Promise<void>;
  checkStrength(pw: string): Promise<PasswordStrength>; minScore?: number; minAge: number; termsUrl?: string; privacyUrl?: string;
  busy?: boolean; error?: string; labels?: Partial<SignUpFormLabels> }
export interface RecoveryCodeStepProps { code: string; /* 8 groups */ onConfirmed(): void; onDownload?(): void; labels?: Partial<RecoveryCodeLabels> }
  // shows the code, asks for 4 characters at random positions; onConfirmed only after they match
export interface SignInFormProps { onSubmit(v: { email: string; password: string; remember: boolean }): Promise<void>;
  onForgot(): void; showRemember: boolean; busy?: boolean; error?: string; labels?: Partial<SignInFormLabels> }
export interface RecoverFormProps { onRecover(v: { email: string; code: string; newPassword: string }): Promise<void>;
  onStartOver(email: string): Promise<void>; checkStrength: SignUpFormProps['checkStrength']; busy?: boolean; error?: string; labels?: Partial<RecoverFormLabels> }
export interface AccountPanelProps { email: string; status: SyncStatus; usage: { bytesUsed: number; quotaBytes: number };
  devices: Array<{ id: string; name: string; lastSeenAt: string; current: boolean }>;
  onSyncNow(): void; onRevoke(id: string): Promise<void>; onChangePassword(): void; onNewRecoveryCode(): void;
  onSignOut(wipeLocal: boolean): Promise<void>; labels?: Partial<AccountPanelLabels> }
export interface ChangePasswordFormProps { onSubmit(v: { current: string; next: string; signOutOthers: boolean }): Promise<void>;
  checkStrength: SignUpFormProps['checkStrength']; busy?: boolean; error?: string; labels?: Partial<ChangePasswordLabels> }
export interface PrivacyPanelProps { onExportPlain(): Promise<void>; onExportEncrypted(): Promise<void>; onExportServerData(): Promise<void>;
  onDeleteAccount(password: string): Promise<void>; serverSees: string[]; labels?: Partial<PrivacyPanelLabels> }
export interface SyncStatusBadgeProps { status: SyncStatus; onClick?(): void; labels?: Partial<SyncStatusLabels> }
// Each *Labels interface lists every visible string; W5-A exports DEFAULT_*_LABELS.
```
