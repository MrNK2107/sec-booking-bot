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

/** Reads "Dec 7, 2026 · 3 p.m. - 4:29 p.m." from a card -> { date, start } (either may be null). */
async function cardWhen(card) {
  const timeDiv = card.locator('.text-muted.small').filter({ hasText: '·' }).first();
  if ((await timeDiv.count()) === 0) return { date: null, start: null };
  const parts = (await timeDiv.innerText()).split('·');
  if (parts.length < 2) return { date: null, start: null };
  const d = new Date(parts[0].trim());
  return {
    date: isNaN(d) ? null : d.toDateString(),
    start: parts[1].split(/[-–]/)[0].trim().toLowerCase(),
  };
}

/** "today" | "tomorrow" | "Dec 7, 2026" | "2026-12-07" -> Date#toDateString(), or null. */
function wantedDate(value) {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  const d = new Date();
  if (v === 'today') return d.toDateString();
  if (v === 'tomorrow') { d.setDate(d.getDate() + 1); return d.toDateString(); }
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00') : new Date(value);
  if (isNaN(parsed)) throw new Error(`Unrecognised date "${value}" (use today, tomorrow, Dec 7, 2026 or 2026-12-07)`);
  return parsed.toDateString();
}

async function cardMatches(card, target) {
  const text = (await card.innerText()).toLowerCase();
  // Match the event name against the card title, not the whole card (badges say "Open", etc.).
  const titleEl = card.locator('h5').first();
  const title = (await titleEl.count()) > 0 ? (await titleEl.innerText()).toLowerCase() : text;
  if (!title.includes(target.event.toLowerCase().trim())) return false;

  const when = await cardWhen(card);
  const date = wantedDate(target.date);
  if (date && when.date !== date) return false;

  if (target.time) {
    const want = target.time.toLowerCase().trim();
    const start = when.start;
    // Strict: if the start time can be parsed it must be equal; otherwise require it in the text.
    if (start !== null ? start !== want : !text.includes(want)) return false;
  }

  if (target.venue) {
    const want = target.venue.toLowerCase().trim();
    const venueDiv = card.locator('.text-muted.small').filter({ hasText: 'Venue:' }).first();
    const venueText = (await venueDiv.count()) > 0 ? (await venueDiv.innerText()).toLowerCase() : text;
    if (!venueText.includes(want)) return false;
  }
  return true;
}

async function badgeOf(card) {
  const badge = card.locator('.badge').first();
  if ((await badge.count()) === 0) return '';
  return (await badge.innerText({ timeout: 1000 }).catch(() => '')).trim().toLowerCase();
}

async function findMatchingCards(page, target) {
  const cards = page.locator(CARD_SELECTOR);
  const count = await cards.count();
  const matches = [];
  for (let i = 0; i < count; i++) {
    const card = cards.nth(i);
    if (await cardMatches(card, target)) matches.push(card);
  }
  return { count, matches };
}

/**
 * Runs a booking loop for a SINGLE target. Returns 'booked' | 'failed' | 'unknown' | 'timeout' | 'dry-run'.
 */
async function runBookingBot(browser, config, target, label) {
  const logger = createLogger(label);
  const desc = `"${target.event}"${target.time ? ` at "${target.time}"` : ''}${target.venue ? ` (Venue: ${target.venue})` : ''}`;
  if (!target.event) {
    logger.error('Target has no "event" field; skipping.');
    return 'failed';
  }

  const context = await browser.newContext({ storageState: config.sessionPath });
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  try {
    logger.log(`Monitoring ${desc}${config.dryRun ? ' [DRY RUN - will not submit]' : ''}`);
    const startTime = Date.now();
    const maxRuntimeMs = config.maxRuntimeMinutes * 60 * 1000;
    let attempt = 0;

    while (!config.signal?.aborted && Date.now() - startTime < maxRuntimeMs) {
      attempt++;
      try {
        await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await page.waitForSelector(CARD_SELECTOR, { timeout: 60000 }).catch(() => {});
        if (isLoginPage(page)) {
          logger.log('Session expired, logging in again...');
          await login(page, config, logger);
          await context.storageState({ path: config.sessionPath });
          continue;
        }

        const { count, matches } = await findMatchingCards(page, target);
        const statuses = [];
        for (const card of matches) statuses.push(await badgeOf(card));
        logger.log(`Attempt ${attempt}: ${count} cards, ${matches.length} match; status: ${statuses.join(', ') || 'n/a'}`);

        const idx = statuses.findIndex((s) => s === 'open' || s === 'waitlist open');
        if (idx !== -1) {
          const card = matches[idx];
          if (config.dryRun) {
            logger.log(`DRY RUN: ${desc} is ${statuses[idx].toUpperCase()} and would be booked now.`);
            await screenshot(page, config, `dryrun-${target.event}-${target.time}`, logger);
            return 'dry-run';
          }

          logger.log(`Event is ${statuses[idx].toUpperCase()}! Booking...`);
          const purposeInput = card.locator('input[name="purpose"], textarea[name="purpose"]');
          if ((await purposeInput.count()) > 0) {
            await purposeInput.first().fill(target.purpose || 'Academic requirement');
          }
          const submitBtn = card.locator('button[type="submit"]').first();
          await Promise.all([
            // Wait for the form POST to finish so the next reload doesn't abort it.
            page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {}),
            submitBtn.click(),
          ]);
          await page.waitForTimeout(2000);
          return await verifyBooking(page, config, target, desc, logger);
        }
      } catch (err) {
        logger.error(`Error during attempt ${attempt}:`, err);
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
    return await page.locator(CARD_SELECTOR).evaluateAll((cards) => cards.map((c) => {
      const q = (sel) => (c.querySelector(sel)?.innerText || '').trim();
      const smalls = [...c.querySelectorAll('.text-muted.small')].map((e) => e.innerText.trim());
      const when = smalls.find((t) => t.includes('·')) || '';
      const [date, range = ''] = when.split('·').map((x) => x.trim());
      const venue = (smalls.find((t) => t.startsWith('Venue:')) || '').replace('Venue:', '').trim();
      const capacity = (c.innerText.match(/Capacity:\s*([\d/]+)/) || [])[1] || '';
      return {
        event: q('h5'), date, start: range.split(/[-–]/)[0].trim(), end: (range.split(/[-–]/)[1] || '').trim(),
        venue, status: q('.text-end .badge'), capacity,
      };
    }));
  } finally {
    await context.close();
  }
}

/** Checks flash messages and then the card's own badge to decide the outcome. */
async function verifyBooking(page, config, target, desc, logger) {
  const flash = (await page.locator('.alert, .messages li, .toast-body').allInnerTexts().catch(() => []))
    .join(' | ').trim();
  if (flash) logger.log(`Page message: ${flash}`);
  const f = flash.toLowerCase();

  // Re-read the card's status from a fresh page load.
  let status = '';
  try {
    await page.goto(config.bookingUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await page.waitForSelector(CARD_SELECTOR, { timeout: 60000 }).catch(() => {});
    const { matches } = await findMatchingCards(page, target);
    if (matches.length) status = await badgeOf(matches[0]);
  } catch (_) { /* fall through */ }
  logger.log(`Card status after submit: "${status || 'n/a'}"`);

  await screenshot(page, config, `result-${target.event}-${target.time}`, logger);

  if (/booked|success|confirmed|registered|waitlisted|joined/.test(f) || /booked|registered|confirmed|waitlisted/.test(status)) {
    logger.log(`SUCCESS: ${desc} booked.`);
    return 'booked';
  }
  if (/full|closed|error|not allowed|failed/.test(f)) {
    logger.log(`FAILED: ${desc}: ${flash}`);
    return 'failed';
  }
  logger.log('UNKNOWN: could not confirm the result. Check the screenshot and the portal.');
  return 'unknown';
}

module.exports = { runBookingBot, ensureSession, listEvents };
