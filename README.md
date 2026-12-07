# SEC Booking Bot

Watches the Saveetha learner event booking page and books the events in `targets.json` as soon as they open. Built with Node.js and Playwright.

## Setup

```bash
npm install
cp .env.example .env
```

### Credentials (pick one)

1. **Manual login (default, nothing stored in plain text).** Run `npm run login`. A browser opens; sign in normally. The session cookie is saved to `storage/session.json` (git-ignored) and reused by every later run, including headless ones. Run it again when the session expires.
2. **Username and password in `.env`.** Set `SEC_USERNAME` and `SEC_PASSWORD` in `.env` (git-ignored). The bot then signs in by itself whenever the session is missing or expires, so unattended service runs keep working.

Never commit `.env` or `storage/session.json`.

### Targets

```json
[
  { "event": "Module Assessment", "date": "today", "time": "3 p.m.", "venue": "", "purpose": "QA II" }
]
```

`event` is matched against the card title (see `src/catalog.js` for the known types). `date` is `today`, `tomorrow`, `Dec 7, 2026` or `2026-12-07`; leave it empty for any date. `time` must equal the card start time (e.g. `3 p.m.`). Leave `time` or `venue` empty to accept any.

## How fast booking works

Before a slot opens, its card says **Opening Soon** and shows the booking window (e.g. `Dec 7, 2026, 7 p.m. →`) and the slot's session id. The bot:

1. Reads the opening time and waits (re-logging in every 5 min so the session is fresh).
2. From 3 s before opening it sends the same form the **Book Now** button sends (`session_id`, `action=book`, `purpose`) about once per second, without reloading the 170-card page, for up to 2 minutes or until booked. If one venue is full it moves to the next matching venue.
3. Afterwards it keeps checking every `CHECK_INTERVAL_MS` for cancellations until the run time ends.

So start a run any time **before** the window opens (up to ~5¾ h ahead on GitHub Actions): a late start only shortens the wait.

## Web dashboard

```bash
npm run server        # http://localhost:3000
```

- **Portal login**: enter your register number and password. Stored encrypted (AES-256-GCM) in `storage/credentials.json`.
- **What to book**: pick the event type, date (today/tomorrow), start time and venue from lists. *Load today's events from portal* pulls the live list with status and capacity, so you can click **Add** on a slot.
- **Run**: *Dry run* reports whether targets are open without booking; *Start booking* keeps trying until booked or the time limit.

Without `ADMIN_PASSWORD` the dashboard only listens on localhost. Set `ADMIN_PASSWORD` to expose it (HTTP Basic auth, any username).

Event types and usual times live in `src/catalog.js` (`EVENT_TYPES`, `TIME_SLOTS`, `VENUES`).

## Run free on GitHub Actions

`.github/workflows/book.yml` runs the bot on GitHub's servers, free within the 2,000 Actions minutes/month of a private repo.

1. Add your portal login as repo secrets: **Settings → Secrets and variables → Actions → New repository secret**: `SEC_USERNAME` and `SEC_PASSWORD`.
2. **Actions → Book a slot → Run workflow**: pick the event and start time from the dropdowns, type the date (`2026-12-08`, `08-12-2026`, `today` or `tomorrow`), choose how long to run, then Run. Leave *Dry run* ticked to only check. Start it well before the booking window opens; GitHub can take a few minutes to start a job.
3. Open the run to see the log; screenshots are under *Artifacts*.

To book `targets.json` automatically every evening when booking windows open (7 p.m. IST), uncomment the `schedule` block.

## Deploy to Render (paid)

`render.yaml` defines one Docker web service (plan `1c-2g`, Singapore, health check `/healthz`).

1. Push this repo to a GitHub repo you own.
2. Open `https://dashboard.render.com/blueprint/new?repo=<your repo URL>` and click Apply.
3. When prompted, set `ADMIN_PASSWORD` (dashboard password) and optionally `SEC_USERNAME` / `SEC_PASSWORD`.
4. Open the service URL, sign in with any username + `ADMIN_PASSWORD`.

Render's disk is wiped on every deploy/restart: credentials typed into the dashboard and edited targets are lost then. Put the portal login in the `SEC_USERNAME`/`SEC_PASSWORD` env vars to survive restarts, and commit long-lived targets to `targets.json`. Set `AUTO_RUN=true` to start booking automatically on boot.

## Command line

| Command | What it does |
|---|---|
| `npm run login` | Visible browser, sign in, save session |
| `npm run dry-run` | Check whether targets are open, never submits |
| `npm run server` | Web dashboard |
| `npm start` | Watch and book (`HEADLESS=true` in `.env` to hide the browser) |

Settings in `.env`: `CHECK_INTERVAL_MS` (min 3000), `MAX_RUNTIME_MINUTES`, `HEADLESS`, `DRY_RUN`.

Exit codes: `0` all targets booked, `2` some target not booked (timeout/failed/unknown), `1` fatal error.

## Run as a Windows service

```powershell
pwsh scripts/install-service.ps1 -At 07:00 -RunNow   # daily at 07:00 + at logon, headless
Get-ScheduledTaskInfo -TaskName "SEC Booking Bot"      # status / last result
pwsh scripts/uninstall-service.ps1                     # remove
```

The task runs as your user while you are logged in, keeps watching for up to `SERVICE_MAX_RUNTIME_MINUTES` (default 600) and restarts up to 3 times on failure. Output goes to `logs/service.log`, details and screenshots to `logs/`.

## Safety
- Do not bypass login, CAPTCHA or access controls.
- Keep `CHECK_INTERVAL_MS` reasonable to avoid hammering the server.
