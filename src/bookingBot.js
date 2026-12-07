const fs = require('fs');
const path = require('path');
const { createLogger } = require('./logger');

const CARD_SELECTOR = '.card.shadow-sm.border-0.h-100';

function isLoginPage(page) {
  return /\/sso\/login|\/login/i.test(page.url());
}

function safeName(s) {
  return String(s || 'unknown').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
}

async function screenshot(page, config, name, logger) {
  try {
    if (!fs.existsSync(config.logsDir)) fs.mkdirSync(config.logsDir, { recursive: true });
    const file = path.join(config.logsDir, `${safeName(name)}-${Date.now()}.png`);
    await page.screenshot({ path: file, fullPage: true });
    logger.log(`Screenshot saved: ${file}`);
  } catch (e) {
    logger.error('Failed to take screenshot:', e);
  }
}

/**
 * Logs in with SEC_USERNAME / SEC_PASSWORD if set; otherwise waits for a manual
 * login in a visible browser. Returns true once the booking page is showing.
 */
async function login(page, config, logger) {
  if (config.username && config.password) {
    logger.log('Logging in with credentials from .env ...');
    await page.fill('input[name="username"]', config.username);
    await page.fill('input[name="password"]', config.password);
    await Promise.all([
      // SSO bounces through several redirects; wait until we leave the login page.
      page.waitForURL((u) => !/\/login/i.test(u.toString()), { timeout: 90000 }).catch(() => {}),
      page.click('form button[type="submit"]'),
    ]);
    await page.waitForLoadState('networkidle').catch(() => {});
    if (isLoginPage(page)) {
      // Django re-renders the login form on bad credentials.
      const err = await page.locator('.alert, .errorlist, .invalid-feedback').allInnerTexts().catch(() => []);
      throw new Error(`Login failed (still on login page). ${err.join(' ').trim()}`);
    }
    if (!page.url().startsWith(config.bookingUrl)) {
      await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    }
    return true;
  }

  if (config.headless) {
    throw new Error('Not logged in. Set SEC_USERNAME/SEC_PASSWORD in .env or run `npm run login` once (opens a browser).');
  }
  logger.log('PLEASE LOG IN IN THE BROWSER WINDOW (waiting up to 10 minutes)...');
  await page.waitForURL((u) => u.toString().startsWith(config.bookingUrl), { timeout: 10 * 60 * 1000 });
  return true;
}

/**
 * Makes sure we have a valid session saved in storage/session.json.
 * Called once, before targets run, so parallel instances don't race on login.
 */
async function ensureSession(browser, config) {
  const logger = createLogger('[session]');
  const context = await browser.newContext(
    fs.existsSync(config.sessionPath) ? { storageState: config.sessionPath } : {}
  );
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    if (isLoginPage(page)) {
      logger.log('Session missing or expired.');
      await login(page, config, logger);
    } else {
      logger.log('Saved session is valid.');
    }
    await page.waitForSelector(CARD_SELECTOR, { timeout: 30000 }).catch(() => {
      logger.log('Warning: no event cards visible on booking page right now.');
    });
    fs.mkdirSync(path.dirname(config.sessionPath), { recursive: true });
    await context.storageState({ path: config.sessionPath });
    logger.log(`Session saved to ${config.sessionPath}`);
  } finally {
    await context.close();
  }
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** Parses Django-style "Dec 7, 2026" + optional ", 7 p.m." / "9:45 a.m." / "noon" / "midnight" as IST. */
function parsePortalDate(text) {
  const m = String(text || '').match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})(?:,\s*(noon|midnight|(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?))?/i);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  let h = 0, min = 0;
  if (m[4]) {
    const w = m[4].toLowerCase();
    if (w === 'noon') h = 12;
    else if (w !== 'midnight') {
      h = Number(m[5]) % 12 + (m[7].toLowerCase() === 'p' ? 12 : 0);
      min = Number(m[6] || 0);
    }
  }
  // Portal times are IST (UTC+5:30), independent of the machine's timezone.
  return new Date(Date.UTC(Number(m[3]), month, Number(m[2]), h, min) - 330 * 60 * 1000);
}

/** Calendar day key in IST, e.g. "2026-12-07". */
function istDay(date) {
  return new Date(date.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

/** "today" | "tomorrow" | "2026-12-08" | "08-12-2026" | "Dec 8, 2026" -> IST day key, or null for any. */
function wantedDate(value) {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (!v || v === 'any') return null;
  if (v === 'today') return istDay(new Date());
  if (v === 'tomorrow') return istDay(new Date(Date.now() + 86400000));
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); // DD-MM-YYYY (Indian order)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = parsePortalDate(value);
  if (d) return istDay(d);
  throw new Error(`Unrecognised date "${value}" (use 2026-12-08, 08-12-2026, Dec 8, 2026, today or tomorrow)`);
}

/** Reads every card in one pass. */
async function scanCards(page) {
  return page.locator(CARD_SELECTOR).evaluateAll((cards) => cards.map((c, index) => {
    const smalls = [...c.querySelectorAll('.text-muted.small')].map((e) => e.innerText.trim());
    const when = smalls.find((t) => t.includes('·')) || '';
    const [date = '', range = ''] = when.split('·').map((x) => x.trim());
    const text = c.innerText;
    const form = c.querySelector('form input[name="action"][value="book"]')?.form;
    const sid = form?.querySelector('input[name="session_id"]')?.value
      || (c.querySelector('[id^="book-now-disabled-"]')?.id || '').replace('book-now-disabled-', '')
      || c.querySelector('input[name="session_id"]')?.value || '';
    return {
      index,
      title: (c.querySelector('h5')?.innerText || '').trim(),
      date,
      start: range.split(/[-–]/)[0].trim(),
      venue: (smalls.find((t) => t.startsWith('Venue:')) || '').replace('Venue:', '').trim(),
      status: (c.querySelector('.text-end .badge')?.innerText || '').trim(),
      window: (text.match(/Booking Window:\s*([^\n→]+)→/) || [])[1]?.trim() || '',
      capacity: (text.match(/Capacity:\s*([\d/]+)/) || [])[1] || '',
      sessionId: sid,
      canBook: !!form,
      actions: [...c.querySelectorAll('input[name="action"]')].map((i) => i.value),
    };
  }));
}

function matchCards(cards, target) {
  const day = wantedDate(target.date);
  const ev = target.event.toLowerCase().trim();
  const time = (target.time || '').toLowerCase().trim();
  const venue = (target.venue || '').toLowerCase().trim();
  return cards.filter((c) => {
    if (!c.title.toLowerCase().includes(ev)) return false;
    if (day) {
      const d = parsePortalDate(c.date);
      if (!d || istDay(d) !== day) return false;
    }
    if (time && c.start.toLowerCase() !== time) return false;
    if (venue && !c.venue.toLowerCase().includes(venue)) return false;
    return true;
  });
}

const isOpen = (c) => /^(open|waitlist open)$/i.test(c.status);
const isSoon = (c) => /opening soon/i.test(c.status);
const isMine = (c) => /booked|registered|confirmed|waitlisted/i.test(c.status) || c.actions.includes('cancel');

/** Extracts Django flash messages from an HTML response. */
function flashMessages(html) {
  const out = [];
  const re = /<div[^>]*class="[^"]*\balert\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  let m;
  while ((m = re.exec(html))) {
    const t = m[1].replace(/<[^>]+>/g, ' ').replace(/&times;|×/g, '').replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out.join(' | ');
}

/** Card status for one session id inside a raw HTML page. */
function sessionStateInHtml(html, sessionId) {
  const i = html.indexOf(`value="${sessionId}"`) >= 0 ? html.indexOf(`value="${sessionId}"`) : html.indexOf(`book-now-disabled-${sessionId}`);
  if (i < 0) return '';
  const start = html.lastIndexOf('card shadow-sm', i);
  const chunk = html.slice(start, i + 600);
  const badge = (chunk.match(/<span class="badge bg-[^"]*">\s*([^<]+?)\s*<\/span>/) || [])[1] || '';
  const cancel = /name="action" value="cancel"/.test(chunk);
  return cancel ? `${badge} (cancel available)` : badge;
}

/**
 * Sends the booking form for one session directly (same fields as the "Book Now" button).
 * Returns { outcome: 'booked'|'full'|'not-open'|'error'|'unknown', message }.
 */
async function postBooking(page, config, sessionId, purpose) {
  const cookies = await page.context().cookies(config.bookingUrl);
  const csrf = cookies.find((c) => c.name === 'csrftoken')?.value
    || (await page.locator('input[name="csrfmiddlewaretoken"]').first().getAttribute('value').catch(() => ''));
  const origin = new URL(config.bookingUrl).origin;
  const res = await page.request.post(config.bookingUrl, {
    form: {
      csrfmiddlewaretoken: csrf || '',
      session_id: String(sessionId),
      action: 'book',
      next: new URL(config.bookingUrl).pathname,
      purpose: purpose || 'Academic requirement',
    },
    headers: { Referer: config.bookingUrl, Origin: origin, 'X-CSRFToken': csrf || '' },
    timeout: 30000,
  });
  const html = await res.text();
  if (/\/login/i.test(res.url())) return { outcome: 'login', message: 'session expired' };
  const message = flashMessages(html);
  const state = sessionStateInHtml(html, sessionId);
  const all = `${message} ${state}`.toLowerCase();
  if (/booked|success|confirmed|registered|waitlisted|joined|cancel available/.test(all)) return { outcome: 'booked', message: message || state };
  if (/not (yet )?open|opening soon|not started|has not opened|window/.test(all)) return { outcome: 'not-open', message: message || state };
  if (/full|no seats|capacity/.test(all)) return { outcome: 'full', message: message || state };
  if (res.status() >= 400) return { outcome: 'error', message: `HTTP ${res.status()} ${message}` };
  return { outcome: 'unknown', message: message || state || `HTTP ${res.status()}` };
}

async function loadBookingPage(page, config, context, logger) {
  await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
  if (isLoginPage(page)) {
    logger.log('Session expired, logging in again...');
    await login(page, config, logger);
    await context.storageState({ path: config.sessionPath });
    if (!page.url().startsWith(config.bookingUrl)) await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded' });
  }
  await page.waitForSelector(CARD_SELECTOR, { timeout: 60000 }).catch(() => {});
}

/**
 * Runs a booking loop for a SINGLE target.
 * Returns 'booked' | 'already-booked' | 'failed' | 'unknown' | 'timeout' | 'dry-run' | 'stopped'.
 */
async function runBookingBot(browser, config, target, label) {
  const logger = createLogger(label);
  const desc = `"${target.event}"${target.date ? ` on ${target.date}` : ''}${target.time ? ` at ${target.time}` : ''}${target.venue ? ` (Venue: ${target.venue})` : ''}`;
  if (!target.event) {
    logger.error('Target has no "event" field; skipping.');
    return 'failed';
  }
  try { wantedDate(target.date); } catch (e) { logger.error(e.message); return 'failed'; }

  const context = await browser.newContext({ storageState: config.sessionPath });
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const deadline = Date.now() + config.maxRuntimeMinutes * 60 * 1000;
  const live = () => !config.signal?.aborted && Date.now() < deadline;
  const burstLeadMs = 3000;      // start firing this long before the window opens
  const burstLengthMs = 120000;  // keep firing this long after
  const burstGapMs = 1000;       // one request per second during the burst

  try {
    logger.log(`Watching ${desc}${config.dryRun ? ' [DRY RUN - will not submit]' : ''}`);
    let attempt = 0;
    while (live()) {
      attempt++;
      try {
        await loadBookingPage(page, config, context, logger);
        const cards = await scanCards(page);
        const matches = matchCards(cards, target);
        logger.log(`Check ${attempt}: ${cards.length} cards, ${matches.length} match: ${matches.map((c) => `${c.venue || '?'}=${c.status}`).join(', ') || 'none'}`);

        if (matches.some(isMine)) {
          logger.log(`Already booked: ${desc}.`);
          return 'already-booked';
        }

        const open = matches.filter(isOpen);
        if (open.length) {
          if (config.dryRun) {
            logger.log(`DRY RUN: ${desc} is OPEN (${open.map((c) => `venue ${c.venue}, session ${c.sessionId}`).join('; ')}). Would book now.`);
            return 'dry-run';
          }
          for (const c of open) {
            logger.log(`OPEN: booking venue ${c.venue} (session ${c.sessionId})...`);
            const r = await postBooking(page, config, c.sessionId, target.purpose);
            logger.log(`Result: ${r.outcome}${r.message ? ` - ${r.message}` : ''}`);
            if (r.outcome === 'booked') return finish(page, config, target, desc, logger, 'booked');
          }
          continue; // re-check immediately
        }

        // Not open yet: wait for the booking window, then fire at the exact opening time.
        const soon = matches.filter(isSoon).map((c) => ({ ...c, opensAt: parsePortalDate(c.window) })).filter((c) => c.opensAt);
        if (soon.length) {
          const opensAt = new Date(Math.min(...soon.map((c) => c.opensAt.getTime())));
          const fireAt = opensAt.getTime() - burstLeadMs;
          const wait = fireAt - Date.now();
          if (config.dryRun) {
            logger.log(`DRY RUN: ${desc} is OPENING SOON. Window opens ${opensAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST; would fire booking requests from ${burstLeadMs / 1000}s before, for ${soon.map((c) => `venue ${c.venue} (session ${c.sessionId})`).join(', ')}.`);
            return 'dry-run';
          }
          if (wait > 0 && opensAt.getTime() > deadline) {
            logger.log(`Booking opens ${opensAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST, after this run ends. Start the run closer to that time or allow more minutes.`);
            return 'timeout';
          }
          if (wait > 60000) {
            logger.log(`Booking opens ${opensAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST (in ${Math.round(wait / 60000)} min). Waiting; refreshing login every 5 min.`);
            await sleep(Math.min(wait - 45000, 5 * 60000), config.signal);
            continue;
          }
          // Warm up: fresh page + cookies right before the burst.
          if (wait > 0) await sleep(wait, config.signal);
          logger.log(`Window opening: sending booking requests for ${soon.map((c) => `venue ${c.venue} (session ${c.sessionId})`).join(', ')}`);
          let i = 0;
          const stopAt = opensAt.getTime() + burstLengthMs;
          while (live() && Date.now() < stopAt && i < 1000) {
            const c = soon[i % soon.length];
            const t0 = Date.now();
            let r;
            try { r = await postBooking(page, config, c.sessionId, target.purpose); }
            catch (e) { r = { outcome: 'error', message: e.message.split('\n')[0] }; }
            logger.log(`Burst ${i + 1} venue ${c.venue}: ${r.outcome}${r.message ? ` - ${r.message.slice(0, 160)}` : ''}`);
            if (r.outcome === 'booked') return finish(page, config, target, desc, logger, 'booked');
            if (r.outcome === 'login') await loadBookingPage(page, config, context, logger);
            if (r.outcome === 'full') soon.splice(i % soon.length, 1);
            if (!soon.length) break;
            if (r.outcome !== 'full') i++;
            await sleep(Math.max(0, burstGapMs - (Date.now() - t0)), config.signal);
          }
          continue; // fall back to normal checks (cancellations etc.)
        }
      } catch (err) {
        logger.error(`Error during check ${attempt}:`, err);
        await screenshot(page, config, `error-${target.time}`, logger);
      }
      await sleep(config.checkIntervalMs, config.signal);
    }

    if (config.signal?.aborted) {
      logger.log('Stopped by user.');
      return 'stopped';
    }
    logger.log('Max runtime reached without booking. Stopping.');
    return 'timeout';
  } finally {
    await context.close().catch(() => {});
  }
}

/** Reloads, logs the card's final status and saves a screenshot. */
async function finish(page, config, target, desc, logger, outcome) {
  try {
    await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    const m = matchCards(await scanCards(page), target);
    logger.log(`Card status now: ${m.map((c) => `${c.venue}=${c.status}`).join(', ') || 'n/a'}`);
    await screenshot(page, config, `result-${target.event}-${target.time}`, logger);
  } catch (_) { /* best effort */ }
  logger.log(`SUCCESS: ${desc} booked.`);
  return outcome;
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

/** Lists every event card currently on the booking page (for the dashboard's pickers). */
async function listEvents(browser, config) {
  const context = await browser.newContext({ storageState: config.sessionPath });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded' });
    if (isLoginPage(page)) throw new Error('Session expired; save credentials or log in again.');
    await page.waitForSelector(CARD_SELECTOR, { timeout: 60000 });
    return (await scanCards(page)).map((c) => ({
      event: c.title, date: c.date, start: c.start, venue: c.venue, status: c.status,
      capacity: c.capacity, opens: c.window, sessionId: c.sessionId,
    }));
  } finally {
    await context.close();
  }
}

module.exports = { runBookingBot, ensureSession, listEvents, parsePortalDate, wantedDate, matchCards, flashMessages, sessionStateInHtml };
