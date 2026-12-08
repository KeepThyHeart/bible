# Usage Stats (privacy-first, web only)

**Last verified:** task 0236, on branch `feature/usage-stats`

Anonymous, aggregate usage statistics for the **web** app, for the site operator. It answers "how many people read, from which countries, which chapters and features" without storing anything about an individual. **The desktop app never sends anything**, and the module is not even loaded there.

**Off by default.** Nothing is mounted, counted or sent until `features.usageStats` is `true` in `site-config.json`.

## Files

| Area | Path |
|---|---|
| Server (config, routes, collector, aggregator/folding, store, queries, auth, GeoIP, bot filter, restricted list) | `server/modules/usage-stats/` |
| Collection endpoint | `POST /api/usage` (the beacon; always answers 204) |
| Client beacon, opt-out and privacy settings | `src/modules/usage-stats/` (`PrivacySettingsView.tsx`, `optOut.ts`) |
| In-app privacy text | `src/locales/en/usageStats.json` |
| Dashboard (separate page) | `stats/` entry and `src/stats/`, served at `/stats` |
| GeoIP download script | `scripts/fetch-geoip.mjs` |

## Enabling

```json
{
  "features": { "usageStats": true },
  "usageStats": {
    "operatorToken": "REPLACE-WITH-24+-RANDOM-CHARS",
    "allowIps": ["203.0.113.7", "198.51.100.0/24"],
    "k": 10,
    "restrictedCountries": ["KP", "SO", "..."],
    "extraRestrictedCountries": [],
    "geoipFile": "geoip/dbip-city-lite.mmdb",
    "dbFile": "usage-stats/stats.db",
    "retentionDays": null,
    "flushSeconds": 60,
    "site": "web"
  }
}
```

| Key | Default | Meaning |
|---|---|---|
| `operatorToken` | none | Dashboard secret, at least 24 characters. Without a valid one the dashboard is disabled (collection still works). |
| `allowIps` | `[]` | IPs or CIDR ranges (IPv4 or IPv6) allowed to reach the dashboard. Empty means the dashboard is disabled. |
| `k` | `10` | Anonymity threshold, integer >= 2. |
| `restrictedCountries` | Open Doors list (see below) | **Replaces** the default list of 2-letter codes. |
| `extraRestrictedCountries` | `[]` | **Adds** codes to whatever list is in force. |
| `geoipFile` | `<data dir>/geoip/dbip-city-lite.mmdb` | MMDB file; a relative path is resolved against the data dir. |
| `dbFile` | `<app state dir>/usage-stats/stats.db` | SQLite file for the aggregates; relative to the app state dir. |
| `retentionDays` | `null` | Delete daily rows older than this many days; `null` keeps everything. |
| `flushSeconds` | `60` | How often the in-memory day is folded and written (10 to 3600). |
| `site` | `"web"` | A label mixed into the visitor key (letters, digits, `_ . -`, up to 40). |

Invalid values produce a startup warning (never containing the token) and fall back to the default.

## Secrets

- `operatorToken` must be **at least 24 characters**. Generate one: `openssl rand -hex 24` (48 hex characters).
- Keep `site-config.json` private: it holds the token. It is read server-side only and is never sent to the browser or logged.
- The token is compared in constant time; sign-in attempts are rate limited per client.

## Allow-list and reverse proxy

The dashboard (`/stats` and its API) needs **both** a matching `allowIps` entry **and** the token. Either one alone is refused.

- From a non-allowed address `/stats` answers a plain "Not available from this network" page (HTTP 403). The allow-list is checked first, so only an allowed address can learn that the dashboard is "not configured" (404) or failed to start (503). With **no allow-list at all** everybody gets a bare 404 "Not found". Nothing on the page links to it.
- The address checked is the one Express resolves with `trust proxy`. Behind a reverse proxy (nginx, Apache, a CDN) set `TRUST_PROXY` (an Express `trust proxy` value such as a hop count or the proxy's CIDR; the default is `loopback`) so the real client address is used, and make the proxy overwrite `X-Forwarded-For`. If this is wrong, either nobody can reach the dashboard or everybody appears to come from the proxy.
- Responses carry `Cache-Control: no-store` and `X-Robots-Tag: noindex`.
- What the operator sees from outside the allow-list: the "Not available" page, nothing else.
- Session cookie: HttpOnly, SameSite=Strict, `Path=/` (so the dashboard also works behind a `BASE_PATH` prefix; being HttpOnly and SameSite=Strict it is only sent by the operator's own browser to this site), one hour. It gets the `Secure` flag only when Express sees HTTPS, so the proxy must send `X-Forwarded-Proto: https` (with `TRUST_PROXY` set); otherwise the cookie is sent without `Secure`.
- API clients can send `Authorization: Bearer <token>` instead. Failed Bearer attempts count against the same per-address login limiter as sign-in (HTTP 429 when exhausted).

## GeoIP

Locations come from the **DB-IP "IP to City Lite"** database (free, **CC BY 4.0**).

- **Attribution is required.** The in-app Privacy settings show "IP Geolocation by DB-IP" with a link to https://db-ip.com. Keep it, and put the same credit on your privacy page (see the text below).
- Install or refresh it: `node scripts/fetch-geoip.mjs` (from `apps/web`). It downloads the current month (previous month if not yet published), validates it, and replaces the file atomically; on failure the old file stays. Options: `--out <file>`, `--dry-run`, `--help`. Restart the server afterwards: the database is read at startup.
- DB-IP updates monthly. Example cron (4th of each month, 03:15):

  ```
  15 3 4 * *  cd /srv/bible/apps/web && node scripts/fetch-geoip.mjs >> /var/log/bible-geoip.log 2>&1 && systemctl restart bible
  ```

- Alternative: MaxMind **GeoLite2-City** (`.mmdb`, free with an account and its own license/attribution terms). Download it yourself, point `usageStats.geoipFile` at it, and credit MaxMind as its license requires. The same code reads both.
- With no database, everything still works and every visitor is counted as Unknown (`ZZ`); the server logs one warning at startup.

## Restricted countries

For visitors in a **restricted country** only the country is recorded: never region or city, and no per-country breakdowns (chapters, translations, searches, features). The default list is seeded from the **Open Doors World Watch List** (top 50, 2025 edition), in `server/modules/usage-stats/restrictedCountries.ts`.

- **Check it against the current edition** each year at https://www.opendoors.org/en-US/persecution/countries/ and lean towards including borderline entries.
- Replace it without code changes: set `usageStats.restrictedCountries` (full replacement), or extend it with `usageStats.extraRestrictedCountries`. Codes are ISO 3166-1 alpha-2.
- The restriction is applied when the visit is recorded, before anything is stored, when each day is folded (a country on the list is treated as restricted even for rows already stored), and again when the dashboard reads data.
- **At startup** any stored region/city rows, city coordinates and per-country breakdown rows of countries on the current list are deleted (a count-only log line says how many), so adding a country to the list also cleans up earlier data.

## Privacy model

What is **stored**: only daily aggregate tables in SQLite (`geo`, `counts`, `places`, `meta`). Per UTC day: visitor and view totals by country (and region/city where allowed), counts of chapters read (`book.chapter`), translations, search types (keyword, semantic, strongs, reference), features opened, device class (phone/tablet/computer), browser language, and referrer domain.

What is **never stored**: IP addresses, user agents, search text, notes, highlights, accounts, cookies, or any visitor ID. The access logs of this module are empty of visitor data (warnings carry no address).

How uniqueness works without an ID:

- A visitor key is an HMAC of address + user agent + site label with a **random salt held only in memory**. It lives only in the running process, is used to count a visitor once per day, and is never written anywhere.
- The salt is replaced at UTC midnight, so keys cannot be linked across days. The old salt lives until the first flush after midnight (at most `flushSeconds` later), when the day rolls over. If the server **restarts mid-day** the salt is lost, so the same person may be counted twice that day: a small, deliberate overcount.
- A client address may send at most 30 beacons a minute. Large NATs (a campus or a mobile carrier behind one address) can therefore be undercounted.
- A visit is a *view*: views are counted once per page load and once per app switch, so views are not unique pages.

Folding (k-anonymity), default `k = 10`:

- Before a day is stored, any region or city with fewer than `k` visitors that day is **dropped**; its visitors still count in the country and site totals. A city is only kept if its region is kept.
- Referrers are counted as **distinct visitors per domain** per day; referrer domains and browser languages below `k` visitors are merged into `other`.
- Per-country breakdowns are stored **only for non-restricted, known countries with at least `k` visitors that day**.
- **Per-country breakdown suppression (complementary):** the site-wide rows minus the per-country rows would reveal what the hidden visitors (restricted, unknown or below-`k` countries) did. So when the hidden remainder is between 1 and `k - 1` visitors, the smallest country's breakdown rows are dropped, repeating until the remainder is 0 or at least `k`. Its visitors still count in the country totals.
- **Complementary suppression counts every published country**, with or without per-country rows (a country with at least `k` visitors that is not restricted or unknown). After a mid-day restart, a country that was at least `k` in the stored base but has no stored per-country rows was suppressed when last written and stays suppressed for the rest of the day.
- **Small days keep only totals.** When the day's site-wide visitors are below `k`, the fold stores only the site-wide `visitors` and `views` rows and the country geo rows: no chapter, translation, search, feature, device, language or referrer rows, and no per-country rows.
- **Translations are counted by distinct visitor** (a visitor counts once per translation per day, like referrers); translation keys with fewer than `k` visitors fold into `other`, site-wide and per country. Chapter, search and feature counts remain event counts.
- **Raising `k` does not re-fold stored days.** Days already written keep the rows folded under the old `k`; the dashboard's range-`k` check hides rows below the new `k` on display. Lowering `k` never reveals rows that were already dropped.
- The beacon is validated against allow-lists: only known feature ids, translations that are installed Bible modules (the list is cached for ten minutes), and chapters that exist (book and chapter within the real KJV counts, so at most 1189 chapter keys). Unknown values are dropped.
- The dashboard applies `k` **again over the chosen date range**: a place whose summed visitors over the range are still below `k` is shown only inside a **Redacted** row. Because the daily rows are pre-folded, small places never appear individually.
- **Redacted** rows are derived (total minus shown places), so inside a country that has regions they can occasionally be small; they are never attributed to a named place.
- Labels: **Redacted** = folded for being below `k`; **Unknown** = the GeoIP database had no answer (country `ZZ`, or a missing region/city); **Not recorded** = deliberately not collected (restricted countries below country level).
- There is **no cross-tab below country level**: chapters, translations, searches and features are never split by region or city, only by country (and only where allowed above).
- City map markers use coordinates **rounded to 0.1 degrees** (about 11 km).

Opt-out and signals:

- The beacon is ignored (and nothing is counted) when the request carries **Sec-GPC: 1** or **DNT: 1**, and the browser never sends it when it sees those signals.
- Visitors can also switch counting off in **Settings > Privacy** ("Count my visits..."); the preference is a single boolean in the browser's localStorage (`kth.usage.optOut`), not an identifier.
- Bots and crawlers (by user agent), cross-site requests, and clients over a per-client rate limit are ignored. Bodies over 4 KB or with unexpected shapes are rejected; free text is never read.

## Dashboard

Open `https://your-site/stats` from an allow-listed address and sign in with the token.

- **Today is never shown.** The latest selectable day is yesterday (UTC): the default range is the 30 days ending yesterday, a range reaching today is clamped to yesterday, and the page displays the range the server actually used. This stops anyone from differencing two reads taken minutes apart to isolate one visitor. The finished day is closed on read: every dashboard data request first runs the collector's rollover, so the first read after midnight (UTC) already shows the final fold of the previous day instead of the last intraday snapshot, even if no beacon has arrived since midnight. Today's partial totals are written to the database as the day goes (every `flushSeconds`) and only become readable in the dashboard once the day has closed; they exist on disk (in `stats.db`) until then.
- Date range picker with a comparison to the previous period; KPI tiles (visitors, views, chapters, searches) and a time series.
- A world map and tables with drill-down: world, country, region (restricted countries stop at the country).
- Breakdowns: top chapters and books, translations, search types, features, devices, languages, referrers; site-wide or per country.
- **CSV export** of the tables currently on screen (the file is generated in the browser from data already shown).
- The dashboard only reads folded rows; it cannot show anything finer than what was stored.

## Retention

`retentionDays: null` (default) keeps every day. Set a number (for example `730`) and rows older than that are deleted at each UTC rollover, together with city coordinates no longer referenced. Deleting `stats.db` resets everything.

## Privacy page text

Ready to publish on the site's privacy page. Adjust the wording to your organization; keep the DB-IP credit.

> **Anonymous usage statistics**
>
> To understand how this Bible site is used and where to put our effort, we keep simple daily totals: how many people visited, which chapters and translations were read, which kinds of search and which features were used, the type of device (phone, tablet or computer), the browser language, the website that referred the visitor, and the country, region and city the visit came from. We work out the place from your internet address when you visit, and then we discard the address.
>
> We never store your IP address, what you searched for, your notes or highlights, or any account, cookie or ID. We cannot tell who you are, and we cannot follow you from one day to the next: the temporary code used to avoid counting you twice in a day exists only in the server's memory and is replaced every day at midnight UTC.
>
> Places with fewer than 10 visitors on a day are merged into larger totals before anything is saved, so small towns never show up. For visitors from countries where being a Christian can be dangerous, we record only the country, nothing more.
>
> You can opt out at any time: turn off "Count my visits in the anonymous usage statistics" in Settings > Privacy, or enable "Do Not Track" or "Global Privacy Control" in your browser, and nothing from your visits is counted. The desktop app never sends any statistics.
>
> Location data: IP Geolocation by [DB-IP](https://db-ip.com) (licensed CC BY 4.0).
