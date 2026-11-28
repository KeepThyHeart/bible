# Accounts and sync: operator guide

**Last verified:** 0235-accounts-ready (2026-11-28)

Accounts give a reader end-to-end encrypted sync of notes, highlights, bookmarks and memory data between devices. The server stores encrypted blobs, and in Recoverable mode an escrow of each account key (see below). This page is for the person who runs the web server: how to turn it on, what to configure and what the server can and cannot see. Code map:

- Server module: `apps/web/server/modules/accounts/manifest.ts` (flag `accounts`), `routes.ts` (mounts `/api/sync/v1`), `createAccounts.ts` (database, master key, purge timer, HSTS), `masterKey.ts` (loads and checks the master secret), `syncOptions.ts` (site config to sync-server options), `rotateMasterKey.ts` (offline rotation and `keys-status` tool).
- The sync server itself: `packages/sync-server/src/createSyncServer.ts` (an Express router, SQLite store, its own per-IP and per-account rate limits).
- Config: `apps/web/server/SiteConfig.ts` (`accounts` and `server.trustProxy`), `apps/web/config/site-config.example.json`, `apps/web/config/site-config.schema.json`.

## Turning it on

Two switches, both off by default:

```json
{
  "features": { "localUserDb": true, "accounts": true },
  "server": { "trustProxy": 1 },
  "accounts": {
    "publicUrl": "https://bible.example.org",
    "signupOpen": true,
    "quotaMB": 50,
    "minAge": 16,
    "termsUrl": "https://bible.example.org/terms",
    "privacyUrl": "https://bible.example.org/privacy",
    "masterKeyFile": "/etc/kth-bible/accounts-master.key",
    "recoverable": true,
    "allowUsernameOnly": true,
    "historyDays": 30,
    "email": { "kind": "smtp", "host": "smtp.example.org", "port": 587, "user": "bible", "pass": "...", "from": "Bible <noreply@example.org>" }
  }
}
```

- `features.accounts` is the only on switch (it requires `features.localUserDb`, the browser's local database). The `accounts` block holds settings only.
- With the flag off, the module's code is never loaded and every `/api/sync/*` request answers the standard "not available" 404. The server behaves exactly as before.
- `publicUrl` is required. It is used for links in emails and for the Origin check that protects cookie-authenticated writes: only the origin of `publicUrl` (plus any explicit `accounts.allowedOrigins`) may write. The request's own Host header is never trusted. If it is missing or invalid the site stays up and `/api/sync/v1/*` answers 503 with the reason (see the server log).
- Session cookies are `Secure` unless `publicUrl` is plain `http` on `localhost`, `127.0.0.1`, `[::1]` or `*.localhost`.
- When `publicUrl` is https, responses under `/api/sync/v1` carry `Strict-Transport-Security: max-age=31536000`. Site-wide HSTS (and `includeSubDomains`) belongs to the reverse proxy; the main server leaves it off on purpose so plain-http development keeps working.
- `quotaMB` is the per-account storage quota (default 100, the sync server's built-in limit). `minAge` defaults to 16. `signupOpen: false` closes sign-up to new accounts while existing ones keep syncing.
- Email: `kind: "console"` prints each message, including sign-in and reset links, to the server log, so it is accepted only when `publicUrl` is a loopback `http://` address (development). With any other `publicUrl` the accounts module refuses to start (the API answers 503) until you configure `"smtp"` (works with SES, Postmark or any relay) or, for a test site without SMTP, opt in with `accounts.email.allowConsoleOnPublicHost: true` (see [Console mail for a test site](#console-mail-for-a-test-site)). `smtp` needs `host` and `from`; `port` defaults to 587 (465 when `secure` is true). The console sender prints the subject and the link, never the address.
- The master secret is required: see the next section. Without it the module does not start (the API answers 503 and the log names the missing setting).

## The master secret

Everything the server derives from a secret (the lookup keys that replace stored email addresses and usernames, the verifier MAC, the outer seal of stored key wraps, the escrow key of Recoverable accounts and the fake prelogin salts) comes from **one 32-byte master secret**.

Generate it once and keep it:

```sh
openssl rand -base64 32
```

Give it to the server in one of two ways (the environment variable wins when both are set):

- `KTH_ACCOUNTS_MASTER_KEY`: the base64 value in the server's environment (for systemd, an `EnvironmentFile` readable only by the service user).
- `accounts.masterKeyFile`: the path of a key file, mode `0600`. It is either the bare base64 value, or the JSON the rotation tool writes: `{"master": "<base64>", "identity": {"lookup": "...", "auth": "...", "prelogin": "..."}}`. Keep the `identity` part if it is there (see Rotation).

The server refuses to start accounts (503, with a log line naming the setting) when the key is missing, is not 32 bytes of base64, or when `accounts.masterKeyFile` resolves to a place inside the app data directory (`apps/web/data`, or `BIBLE_DATA_DIR`; symlinks resolved): a key next to the database would travel with every database backup. The key, its path and file contents are never logged. The old `server-secret.key` is no longer created or read; an existing one can be deleted.

**Back it up** to a password manager or other protected storage **outside `apps/web/data`**, with the same protection as your database backups, and never inside the database backup set. **Losing it is fatal for logins**: no password verifier, key wrap or email/username lookup works without it, and reset mail cannot find accounts. The recovery path is blunt: stop the server, move `sync.db` (with `-wal` and `-shm`) aside, start with a new master secret, users sign up again and their devices upload their local data again. Data that lived only on the server (a user whose devices were all gone) is lost.

### What a leak reveals

| Leaked | Reveals |
|---|---|
| The database (or a backup) alone | No email addresses or usernames in clear (they are stored as keyed hashes), no key wraps that open (they are sealed under the master secret), no notes. Account counts, sizes, times, device counts. |
| The database and the master secret | Which email address or username an account has can be tested for a guess (not listed), the outer seals open, and in **Recoverable** mode the escrow opens: the account keys, and with them every record of those accounts. Treat this as a breach: rotate with `--compromise` (see Rotation) and tell users. |
| The master secret alone | Nothing without the database. |

### The two modes: `accounts.recoverable`

- `accounts.recoverable: true` (the default, "Recoverable"): each account key is also wrapped to a key derived from the master secret, so a user who forgot their password and lost the recovery code can still get their data back through the verified mailbox. The price: the operator could in principle read that user's data (database plus master secret), and anyone who controls the user's mailbox can reset into the account. Say so in your privacy policy.
- `accounts.recoverable: false` ("Private"): no escrow is kept. **Setting it to false is destructive and one-way:** at every start the server deletes every stored escrow wrap (and logs the count at warn level, no identities). Users who relied on email recovery lose it for good, their mode then reads "Only I can unlock", and switching back to `true` does not bring the wraps back; each user must choose Recoverable again in the app, signed in with a verified email. A user who loses both password and recovery code loses their data. Users can also switch their own account to Private in the app; going private protects only writes made afterwards.

### Username-only sign-ups: `accounts.allowUsernameOnly`

With `accounts.allowUsernameOnly: true` (the default) a reader may sign up with a username and no email address. Such an account has no email reset: lose the password and the recovery code and the data is gone (it is always Private in effect). Set it to `false` to require an email address at sign-up. Existing username-only accounts keep working.

### Version history: `accounts.historyDays`, `accounts.historyMB`

The server keeps recent versions of each record, so a user can undo a change or restore a deleted note. `accounts.historyDays` (default 30, `0` = history off) is how long versions are kept (the apps read it from `GET info`: with `0` they hide Recently deleted, Activity and note history, and the "kept for N days" text follows the setting); `accounts.historyMB` (default: the same as `accounts.quotaMB`) is the per-account budget for them. Older versions are dropped first when the budget is full, and bursts of edits are coalesced into one version. History is encrypted like the records, and it counts as stored data: when a user deletes a note's history, the account or all data, it is erased.

### Deleted means deleted (`secure_delete` and compaction)

Every connection to `sync.db` runs `PRAGMA secure_delete = ON`, so freed pages are zeroed, and a new database uses incremental auto-vacuum (an existing one is vacuumed once on upgrade). After an account delete, a "start over" and a purge, and at the end of the hourly job, the server compacts the file and truncates the WAL (old pages also live in `-wal`). Backups you made earlier still hold the old data until they expire.

### Rotating the master secret

Offline, with the server stopped. The tool is `apps/web/server/modules/accounts/rotateMasterKey.ts`, run with `tsx` from `apps/web`:

```sh
# status: accounts per key id, escrow wraps, how many accounts are flagged rotate_recommended
npx tsx server/modules/accounts/rotateMasterKey.ts keys-status --key-file /etc/kth-bible/accounts-master.key

# routine rotation (a new random master is made when --new-master is left out)
npx tsx server/modules/accounts/rotateMasterKey.ts rotate \
  --old-key-file /etc/kth-bible/accounts-master.key \
  --out-key-file /etc/kth-bible/accounts-master.new.key

# the old master leaked, possibly together with a database copy
npx tsx server/modules/accounts/rotateMasterKey.ts rotate --old-key-file ... --out-key-file ... --compromise
```

`--new-master` takes a base64 value or a file; `--state-dir` points at another state directory (default `BIBLE_APP_STATE_DIR` or `apps/web/data`); with no `--old-key-file`/`--key-file` the tool reads `KTH_ACCOUNTS_MASTER_KEY`. The tool works on `sync.db` directly, so **stop the server first** and take a backup. It writes the new key file (mode `0600`, never overwriting, never inside the app data directory) before touching the database, then re-seals every stored wrap under the new master and re-wraps every escrow wrap to the new escrow key, in one transaction. It prints counts only.

- **The identity keys must be kept.** The lookup, verifier and fake-salt subkeys do not rotate (they would force a change to every login and lookup). The new key file therefore carries the identity subkeys of the old master in its `identity` object. Use that file as `accounts.masterKeyFile` from now on (the bare environment variable cannot carry them), and back it up. Without the `identity` object, logins stop working.
- **Routine rotation** protects the stored data against a later leak of the old secret by itself.
- **`--compromise`** also flags every account `rotate_recommended`. An old master plus an old database copy opened the escrow and the outer seals, so the account keys themselves must change: the apps ask each user to rotate their keys the next time they sign in. `keys-status` shows how many are still flagged.
- Then start the server with the new file, check the log's `keys:` line, sign in, and only then destroy the old master (and old backups it protected).

### Console mail for a test site

`kind: "console"` is for development. For a test site without SMTP set `accounts.email.allowConsoleOnPublicHost: true`: console mail then works with a non-loopback `publicUrl`, and a warning is logged at start. Sign-in and reset links go to the server log (the address is never printed), so only people you trust may read that log. Turn it off and configure SMTP for a real site.

## The site password gate

The sync routes mount after the site password gate, like every other module. If `auth.enabled` is true, a browser must have passed the gate before it can sign up or sync, and a client that cannot hold the gate cookie (for example the desktop app talking to this server) cannot reach the API. Run the sync server on a site without the gate if desktop devices should use it.

## Reverse proxy and `server.trustProxy`

The rate limiters count requests per `req.ip`. Behind a reverse proxy that address is the proxy's unless Express is told to trust the forwarded header.

- `server.trustProxy` accepts `true`, `false`, a hop count (`1`), a subnet string (`"loopback, 10.0.0.0/8"`) or a list of them, exactly as Express's `trust proxy`.
- Unset, the rest of the site uses the `TRUST_PROXY` environment variable, else `"loopback"` (only a proxy on the same machine is trusted; `apps/web/server/trustProxy.ts`).
- **The accounts module requires an explicit `server.trustProxy`.** Unset is refused, because it defers to `TRUST_PROXY`, which may be `true`, and the per-IP rate limits are only as good as this setting. `true` is refused: with `true` Express trusts the left-most `X-Forwarded-For` entry, which a client chooses, so it could dodge the per-IP rate limits. With either, the module logs an error saying how to set `server.trustProxy` and the sync API answers 503; the rest of the site keeps working.
- Set a hop count (`1` behind a single nginx/Apache/Caddy), the proxy's subnet (`"loopback, 10.0.0.0/8"`), or `false` when the server is reached directly.

The sync API is exempt from the main server's global and tier rate limits (`isGloballyRateLimitExempt` in `apps/web/server/middleware/rateLimiter.ts`), because the sync server enforces its own.

## Storage and backups

Everything the sync server keeps is under the instance state directory (`apps/web/data`), in `plugin-data/sync/`:

| File | What it is | Notes |
|---|---|---|
| `sync.db` (+ `-wal`, `-shm`) | accounts, devices, sessions and the encrypted records | SQLite in WAL mode. |

Back up with SQLite's online backup, not a plain copy of a live WAL database:

```sh
sqlite3 plugin-data/sync/sync.db ".backup 'sync-backup.db'"
```

Continuous replication with Litestream works too. Do **not** put the master secret in the backup set: keep it apart (see The master secret), with the same protection. A backup alone contains only ciphertext and keyed hashes (no clear email addresses or usernames); with the master secret it opens more (see What a leak reveals). To restore a backup you need the master secret it was made under.

An hourly timer (unreferenced, so it never keeps the process alive) removes expired sessions, tokens, unverified accounts and old history, then compacts the database. At start the server logs key counts only (accounts per key id, escrow wraps, `rotate_recommended`).

A `sync.db` from the test-era schema (version 1) that holds accounts is refused: the API answers 503 and the log says to stop the server and move `sync.db` (with `-wal` and `-shm`) aside; users then sign up again.

## What the server can and cannot see

Can see:

- Whether an account has an email address or a username, but not the address or name itself: they are stored only as keyed hashes. An address is seen in clear only while the server sends mail to it (it is not logged), and when a user types it into a request. Account creation and last-seen times, the list of devices (their names are sealed on the device; the server cannot read them) and when each device last synced.
- Record counts, sizes, record ids (random-looking, derived with a key the server does not have) and change times.
- IP addresses of requests, in memory only for rate limiting (and in your reverse proxy's logs, which you control).
- Metadata of encrypted records that must be visible to route them: the account they belong to and a version number.

Cannot see:

- Notes, highlights, bookmarks, memory data or anything else inside a record: each is encrypted on the device with a key derived from the account password (and an optional recovery code) that never leaves the device. (Recoverable mode excepted: see below.)
- The account password. The server stores only a verifier derived from it.

In **Private** mode the operator cannot reset a forgotten password and recover the data: a user who loses both the password and the recovery code loses their synced data (devices that are still signed in keep their local copy). In **Recoverable** mode (`accounts.recoverable: true`, the default) the server keeps an escrow wrap of each account key, sealed so that only the master secret opens it: the operator, holding the database and the master secret, could in principle read that user's data. Say so in your privacy policy.

Never put keys, tokens or passwords in server logs. The sync server logs only error names and messages, never request bodies or headers.

## What the web build can and cannot promise

End-to-end encryption on the web means the browser encrypts before upload. The browser runs JavaScript this server delivers, so a server (or anyone who controls its files, its CDN or the TLS endpoint) that wants to read user data could serve altered JavaScript that captures the password or the keys. Encryption protects against a database leak, a backup leak and a passive observer. It does not protect against a malicious or compromised operator of the site the user is signing in to. The same is true of every browser-based E2EE product.

The Content-Security-Policy (`apps/web/server/cspDirectives.ts`) keeps `'unsafe-inline'` for scripts because `index.html` has an inline error fallback, so CSP is not a defence against injected inline script here. Users who need the stronger guarantee should use the desktop app, whose code is signed and installed rather than delivered on every visit. State this plainly in your privacy policy; the app's privacy panel says the same.

## Service worker

The service worker never caches `/api/sync` or anything under it (`NEVER_CACHE_PATHS` in `apps/web/src/sw/cacheRules.ts`, covered by `apps/web/src/sw/cacheRules.test.ts`). Responses carry `Cache-Control: no-store`.

## Request and record size

The largest note (or other record) that syncs is one setting, `accounts.maxRecordKB` (KiB of note content, integer 64 to 16384, default 1024). Records are padded to 16 KiB buckets before encryption, so the effective limit is the setting rounded down to a multiple of 16 KiB; pick a multiple of 16. The server advertises it in `GET /api/sync/v1/info`, and both apps read it from there, so raising it needs no app update. A note over the limit stays on the device that has it; the account panel says how many notes are too large to sync. Bigger notes than 16 MiB would need a chunked record format (a new envelope version), not a bigger setting.

The record push may be up to 8 MiB, or about 1.4 times `maxRecordKB` when that is larger. The sync router parses the push body itself (after its per-IP limit and origin check), and the host's 100 kB parser skips that one path; every other route under `/api/sync/v1` and the rest of the site keep small limits. If a reverse proxy sits in front, allow at least 9 MB request bodies for that path (nginx: `client_max_body_size 9m;`), more if you raise `maxRecordKB`.

## See also

- [deploy.md](deploy.md): reverse proxy (Caddy, nginx), TLS, SMTP, Litestream backup and restore, systemd, upgrades.
- [privacy-notes.md](privacy-notes.md): what the server sees, retention, deletion and export (draft, needs legal review).
- [user-guide.md](user-guide.md): the user-facing guide (recovery code, devices, start over).
