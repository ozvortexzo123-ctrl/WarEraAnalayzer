# WarEra Analyzer (website)

A dark, animated website that loads your WarEra account from the real API, calculates combat damage,
shows your gear with rarity colors and hover details, and recommends ONE cost-aware six-slot build.

## Run it
1. Install Node.js LTS (https://nodejs.org) once.
2. Double-click **Start WarEra Analyzer.bat** (Windows) or run `./start.sh` (Mac/Linux).
3. Your browser opens http://localhost:3000. Enter your username and API token.

Why a small local server? The browser cannot call the WarEra API directly without exposing your token and
hitting CORS limits. The server forwards read-only requests, uses the token for that one request only,
never stores or logs it, and never sends it back to the page.

## How the lookup works
`search.searchUsers {searchText}` returns user IDs -> each ID is checked with `user.getUserLite {userId}` and
matched to the exact username (case-insensitive). "User not found" is shown ONLY when the search succeeded and
no account matches; a bad token (401), rate limit (429), network error, or odd response each get their own message.
Auth header: `X-API-Key`. Source for procedure names and schemas: the supplied API encyclopedia.

## What the page shows
Damage & rankings (Weekly / Total damages + the game's ranking tiles), your military unit (name, unit damage, your share),
country bonus (classified Combat/Production/Resource, applied to damage only if it is a combat bonus), gear with images,
and one cost-aware recommended build. Item images: the server probes a few likely WarEra image URLs; if none answers,
a clearly generic icon is shown (never a fake picture).

## Unit page
Click the unit name (or its avatar) to open the full unit page: unit rankings, podium (top 3 damage), who is on / not on a
pill with live countdowns, and members who have been inactive for more than 3 days. Pill and "last hit" fields are not
documented by WarEra, so they are read defensively (see the honest-status table).
API diagnostics and the account ID are hidden; open `http://localhost:3000/?debug` to show diagnostics.

## Verification, roles and the Admin Panel
1. After username + token, the site shows a random 6-character code. The user renames ANY of their companies to that code
   and presses Verify; the server reads the user's companies (`company.getCompanies` -> `company.getById`) and checks the name.
   This proves the person really owns the account (a username alone proves nothing). Codes expire after 15 minutes.
2. Roles: **Founder** (account `1ozVORTEXzo1`, assigned automatically after verification, pinned to that account ID, cannot be
   banned, demoted or removed by anyone), **Admin**, **Member**.
3. Countries: every country is blocked except Benin, South Sudan and Egypt (base countries, only the Founder can change them).
   Admins search a country and press UnBan. The Founder can also Ban a country again.
4. Admin Panel (Founder): all registered members with photo, role and 3 buttons: **Admin**, **Ban**, **UnBan** (UnBan only appears for
   banned members). Admins only see the Countries section. Bans apply instantly, even to people already logged in.
5. Data (members, roles, bans, enabled countries) is saved in `data/store.json`. Back this file up.

### Running it for other people
Members can only register on the server they open. For others to use it, host this folder on a server (Node 18+) with
`HOST=0.0.0.0` and `SECURE_COOKIES=1` behind HTTPS. Visitors then send their API token to YOUR server (kept in memory for
the session only, never written to disk or logs). Tell them so.

## Keep me signed in
You stay signed in on a device until you press Log out (renewed on every visit, up to a year of inactivity). The browser only receives a random,
HttpOnly device cookie; your API token is stored on the server, encrypted (AES-256-GCM, key in `data/.key` or the `SESSION_KEY`
environment variable) in `data/remember.json`. Next visit you are signed in automatically (ban/country checks still apply).
Log out deletes it. It is also deleted if the token stops working. Keep the `data` folder private.

## Tests
`npm test` runs 46 unit tests plus the browser end-to-end run (engine + server against a MOCK API). `node test/e2e.js` drives a real Chromium
against the mock (needs Playwright).

## Honest status
| Item | Status |
|---|---|
| Damage engine, optimizer, error handling, token safety, UI, hover, mobile | **Mock-tested** (passes) |
| Request shapes / procedure names | **Documentation-verified** (encyclopedia), not checked against the live API |
| Live WarEra API with a real account | **NOT tested** - the build environment could not reach api2.warera.io |
| Damage formula | **Experimental** - no official formula was available; all assumptions are editable in the page |
| Item images | URL pattern is guessed and probed at login (see Diagnostics > Item images); falls back to a generic icon |
| Military unit / rankings / country bonus | Mock-tested; field names for rankings and unit members are partly undocumented, parsed defensively |
| Verification, founder, admin, bans, country gate | Mock-tested end to end (server + browser). Company endpoints are documented but not live-tested |
| Unit page (pills, activity, podium) | Mock-tested. Pill = any future date inside the user's `buffs`; activity = last time online (no "last hit" field is documented) |
| Lowest sell order | Not exposed by the documented API -> "not exposed by API" |
| Windows .exe | Not built; this is a website (as requested) |

If something fails on your account, open the **API diagnostics** section: it lists every request, HTTP status and
safe error text (never the token).

## Deploy to Vercel
1. Push this folder to GitHub (or run `vercel` from inside it).
2. In the Vercel project: **Storage / Marketplace -> Upstash Redis** (adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`).
3. Add environment variable `SESSION_KEY` = a long random string (encrypts saved tokens). Keep it secret and never change it afterwards.
4. Deploy. Until step 2 and 3 are done the API answers with a clear "not configured" message.
Locally nothing changes: `node server.js` keeps data in `data/kv.json`.

## Where data is stored
Members, roles, bans, enabled countries, locks and saved sign-ins are stored permanently, never in memory.
- Local: `~/.warera-analyzer/kv.json` (outside the project folder, so replacing the site with a new zip does not erase it). Back this folder up.
- Vercel: Upstash Redis (required; functions have no permanent disk).
The founder can lock or remove the lock of any country (Admin Panel -> search country -> Remove lock / Lock).
