# Accounts and sync: privacy notes (draft)

> **Draft — needs legal review.** This is a factual description of what the software does, to help the operator write a privacy policy. It is not legal advice and not a finished policy. Check it against the law that applies to you (for example GDPR, CCPA, children's-privacy rules) before publishing anything.

**Last verified:** 0235-accounts-ready (2026-11-28)

Written for the operator of a server with accounts turned on ([operator.md](operator.md), [deploy.md](deploy.md)). Statements describe the code at the verified commit; if you change the configuration or the code, re-check them.

## What the server stores

Per account (the SQLite tables `account`, `keyset`, `device`, `session`, `record`, `record_version`, `email_token` in `apps/web/data/plugin-data/sync/sync.db`):

| Data | Visible to the server? | Notes |
|---|---|---|
| Email address | No | Never stored in clear. Only a lookup hash is stored: `HMAC-SHA256(lookup key, normalised address)`. The lookup key is derived from the server's master secret, which is kept outside the database. |
| Username (optional sign-in name) | No | The same: only a keyed lookup hash. |
| Sealed profile | Stored, not readable | The user's email and username, encrypted on the device under the account key. The server cannot open it. It reveals the approximate length of that text. |
| Whether the email is verified, account creation time | Yes | |
| Password | No | Only a verifier is stored: a keyed HMAC (under a key derived from the master secret) of a key derived from the password on the device. The password never leaves the device. |
| Recovery code | No | Only a keyed verifier of a key derived from it. |
| Wrapped account keys and data keys | Stored, not readable | Encrypted on the device with keys derived from the password and from the recovery code. Each stored wrap also has an **outer seal** under a key derived from the master secret. |
| Escrow copy of the account key | Only in Recoverable mode | See "The two modes". Also outer-sealed. |
| Key-derivation parameters (cost settings, salt) | Yes | Not secret. |
| Notes, highlights, bookmarks, memory data | No | Each is one encrypted record (a ciphertext blob). |
| Record ids | Opaque | Derived on the device with a key the server does not have. |
| Record count, sizes, version numbers, change order | Yes | Needed to sync and enforce the quota. A record's size and when it changed are visible. |
| Whether a record was deleted | Yes | The deleted marker; its content is sealed. |
| History (table `record_version`) | Ciphertext only | Older versions of records, kept for `accounts.historyDays` (default 30; see Retention). The server sees the ciphertext, its size, when each version was replaced, and a random per-action batch tag that groups the changes made by one user action. |
| Purge generation, last recovery time | Yes | A counter bumped when records are purged (see "Sync my writing"), and the time of the last restore by email. |
| Devices | Partly | Device id and creation time are visible. The device name is sealed on the device. |
| Sessions | Yes | A hash of the session token, device id, creation, last-seen and expiry times, and the browser's User-Agent string (cut to 256 characters). |
| Email tokens | Yes | Hashes of single-use verify and reset tokens, their expiry, and for a verify token the lookup hash of the address being verified. |
| IP addresses | Not stored in the database | Used in memory for rate limiting only (windows of minutes to an hour), keyed by lookup hash, never by address. Your reverse proxy and the app's log may record them: you decide. |
| Message contents | Not logged | The sync server logs error names and messages, never request bodies, headers, keys, tokens, addresses, usernames or their hashes. |

### What a leaked database gives an attacker

The master secret (`KTH_ACCOUNTS_MASTER_KEY` or `accounts.masterKeyFile`) is kept outside the database.

- **Database (or backup) alone:** no email addresses or usernames, nothing to test password guesses against (the verifiers are keyed HMACs, and the wrapped keys carry an outer seal, so even their encryption tags cannot be used to check a guess), and no readable data. The attacker sees ciphertext plus the metadata in the table above.
- **Database plus the master secret:** this is the full exposure. The attacker can map known addresses to accounts, test password guesses offline, remove the outer seals and, for Recoverable accounts, open the escrow copies and read their data. Keep the master secret apart from the database and backups, with equal or better protection ([operator.md](operator.md)).

## The two modes

Everything is encrypted on the device first, in both modes. The difference is whether the server holds a way to recover the key.

- **Recoverable** (the default when the account has an email). Encrypted on the device, **and** the server keeps a copy of the account key wrapped to a server-held escrow key (derived from the master secret). So the operator, or anyone holding the database plus the master secret, could in principle read this user's data. Also, whoever controls the user's mailbox can use the emailed link to restore the account and read the data. A restore signs out every other device, and the app shows the user a notice ("Your account was recovered by email on ...") until dismissed.
- **Only I can unlock** (forced when there is no email; also what an account reads when the operator sets `accounts.recoverable: false`, which deletes every stored escrow copy at the next server start). Zero-knowledge as before: the server holds no copy of the key. If the user loses both password and recovery code, nobody can recover the data.

Switching to **Only I can unlock** rotates the account key and deletes the escrow copy, and signs out the other devices. It protects what is written **after** the switch. Data written before it stays readable to someone who holds an old database backup plus the master secret, because the old escrow copy opens the old key. That includes the retained history (up to `accounts.historyDays`, default 30), unless the user chose "also clear history" (on by default), which deletes the history at once. The record-id key is not rotated, so record ids stay stable.

## Sync my writing

Off by default. When it is off, these never leave the device: notes, user commentaries, journal entries, prayer items and updates, notes saved as files (desktop), the links of notes to verses and note-to-content links, and bookmarks of notes. (Highlights, other bookmarks, collections, cross references, reading plans, Memory and extension data sync as always, encrypted.)

Turning it off from a device removes those records and their history from the server. It does not tell other devices to delete anything: no deletion is propagated, and each device keeps its own copy. A purge generation counter on the server tells other devices the purge happened. The purge is the one case where a record leaves the server without a deletion marker. If a device's purge is refused (wrong password), the server copies stay for the moment and are removed on that device's next sync. Compaction clears the freed pages at once.

Limit: records the app cannot read (opaque ones, for example from a newer client) cannot be sorted into a category and stay on the server.

## What the server cannot see

Anything inside a record, the password, the recovery code and the keys, and (outside Recoverable mode) a way to get them. A curious administrator reading only the database sees ciphertext plus the metadata above, and no addresses.

## Limits you must disclose

- **Web delivery.** The browser runs JavaScript delivered by your server. Whoever controls that server (or its CDN or TLS endpoint) could deliver code that captures the password. End-to-end encryption on the web therefore protects against database and backup leaks and passive observers, not against a malicious or compromised operator. The desktop app, installed and signed, does not have this weakness. See [operator.md](operator.md).
- **Recoverable mode** (above): the operator could in principle read the data, and mailbox access equals data access.
- **Metadata.** Activity times, data volumes, record sizes and the change history's timing and batch tags are visible to you. Addresses and usernames are not, but the server sees an address for the moment it sends mail (below).
- **Usernames can be probed.** A sign-up with a taken username is refused, so someone can test whether a username exists (rate limited). Email addresses are protected against this. The user guide tells users not to use a real name.
- **Email.** Verification, reset and restore messages pass through your mail provider, which sees the address and the link. They contain no user data.

## Email

The address is used only to send mail the user just asked for: the verification link (sign-up, add or change email), the reset or restore link, and the notices "already registered" (sign-up with a taken address) and "address already in use" (add or change to a taken address). The address in the request is used to send that mail and is not stored or logged. The console mail option prints the subject and link, never the address. No other mail is ever sent: there are no security-change mails, because the server has no address to send them to. The app shows an in-app notice instead.

## Breach notification

Because the server stores no addresses, it cannot email users after a breach. Notice is given by public notice (a banner on the site and a status page) and by an in-app notice. The operator must prepare both channels.

**Draft paragraph for legal review (GDPR Art. 34), not legal advice:**

> If a personal data breach occurs, we will inform the supervisory authority within 72 hours where required (Art. 33). We do not hold users' email addresses or other contact details, so we cannot contact individual users directly. Under Art. 34(3)(c), individual communication would involve disproportionate effort, and we will instead make a public communication on our website and in the app, which informs users in an equally effective manner. Under Art. 34(3)(a), a direct notice to users may also not be required where the personal data are protected by encryption that renders them unintelligible to unauthorised persons: record content is encrypted on the user's device, and for "Only I can unlock" accounts the keys are never available to us either. For "Recoverable" accounts this holds only if the server's master secret was not also compromised; if it was, we will say so in the public notice and recommend that users rotate their keys and change their password.

Whether these exceptions apply to a given incident is a legal judgement for you and your counsel.

## Retention

| Data | Kept |
|---|---|
| Account and records | Until the user deletes the account |
| History of replaced and deleted records | `accounts.historyDays` after replacement (default 30; 0 turns history off, and the apps then hide the history screens). Also capped per record and by an allowance (`accounts.historyMB`); the oldest go first. |
| Unverified account (never confirmed by email) | Deleted after 7 days |
| Sessions | 90 days after sign-in; recovery sessions 30 minutes |
| Verify and reset links | 24 hours and 1 hour; single use |
| Rate-limit counters | In memory only; lost on restart |
| Automatic local backups on devices | Not on the server. 7 daily and 5 event backups per device (on the web, listed under "Backups on this device" with a Download button). Removed on sign-out with wipe and on account deletion. |
| Backups of the server (for example Litestream) | As long as you configure; a deleted account stays in older backups until they expire |
| Reverse proxy and server logs | As long as you configure |

The hourly purge job does the deletions in the first four rows.

## Deleting data

- **By the user.** The account privacy panel offers account deletion (needs the password). It removes the account row and all its records, history, keys, devices, sessions and tokens in one transaction, and signs the browser out. Local data on devices is kept unless the user chooses to wipe it. Local automatic backups are removed with it.
- **"Start over".** After a forgotten password and recovery code (Only I can unlock), the emailed reset link empties the account (all records, history, devices and sessions) and re-keys it under a new password. The user retypes the email so the app can seal its profile again.
- **Really gone from the file.** Every connection to the database runs `secure_delete`, so freed pages are zeroed. The database uses incremental auto-vacuum, and after account deletion, start over, clearing history, purging and the hourly job the server compacts the file and truncates the write-ahead log (which holds old pages too). Old copies in your own backups are not touched.
- **By the operator.** There is no admin interface. Deleting an account by request means deleting its rows in the database. Because the server holds no addresses, it cannot find an account from an email; the user must sign in and delete it, or give the username. Ask the requester to delete through the app.

## Export

The account privacy panel offers a download of one JSON file (`sync-export.json`, format `kth-sync-export`): account creation time, usage, mode, the device list, the sealed profile, the key sets, every encrypted record and the history rows. It holds no email address (the server has none). The records are ciphertext: the file is only readable with the user's password or recovery code in this software. It is limited to 3 exports per hour per account. The user's own notes and highlights are also on their devices in the app's normal export and backup features.

## Age and consent

The sign-up form requires the user to confirm the terms and the minimum age (`accounts.minAge`, default 16) and links your `termsUrl` and `privacyUrl`. Set both to real pages before opening sign-up. Whether 16 is right for your jurisdiction is a legal question.

## Checklist for your policy

1. Controller identity and contact.
2. The table above, with your own log and backup retention.
3. The limits (operator can in principle serve altered code; metadata is visible; usernames can be probed).
4. The two modes in plain words, including that in Recoverable mode the operator could in principle read the data and mailbox access equals data access, and that going private protects only later writes.
5. "Sync my writing": what stays on the device by default, and what turning it off does.
6. History: what is kept, for how long, and that it can be cleared.
7. Master secret custody: who holds it, where it is backed up, and that database plus secret together is the full exposure.
8. Breach notification channels (public notice, in-app notice) and the Art. 34 paragraph, reviewed by counsel.
9. Mail provider and any hosting or CDN providers as processors.
10. How users delete and export, and what you do on a request that arrives by email.
11. Legal basis, user rights, regulator contact: needs legal review.
