const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { createLogger } = require('./logger');

/**
 * Runs a booking bot instance for a SINGLE target.
 * @param {object} config  - The global config object.
 * @param {object} target  - A single target: { event, time, venue, purpose }
 * @param {string} label   - A human-readable label for logging, e.g. "[Target 1 | 8 a.m.]"
 */
async function runBookingBot(config, target, label) {
  const logger = createLogger(label);

  logger.log('Initializing browser...');
  const browser = await chromium.launch({ headless: config.headless });

  let context;
  if (fs.existsSync(config.sessionPath)) {
    logger.log('Loading saved session...');
    context = await browser.newContext({ storageState: config.sessionPath });
  } else {
    logger.log('No saved session found. Please login manually.');
    context = await browser.newContext();
  }

  const page = await context.newPage();

  // Navigate to booking URL
  logger.log(`Navigating to ${config.bookingUrl}`);
  await page.goto(config.bookingUrl);

  // Check if we need to login (only if no session exists)
  if (!fs.existsSync(config.sessionPath)) {
    logger.log('Waiting for manual login and navigation to booking page...');
    logger.log('PLEASE LOGIN IN THE BROWSER WINDOW.');
    logger.log('Waiting for the booking page to load... (waiting for .card or manual intervention)');

    try {
      await page.waitForSelector('.card', { timeout: 0 });
      logger.log('Booking page detected. Saving session...');
      const storageDir = path.dirname(config.sessionPath);
      if (!fs.existsSync(storageDir)) {
        fs.mkdirSync(storageDir, { recursive: true });
      }
      await context.storageState({ path: config.sessionPath });
      logger.log('Session saved.');
    } catch (e) {
      logger.error('Failed to detect booking page after login.', e);
      await browser.close();
      return;
    }
  }

  logger.log(`Starting monitoring loop for target: "${target.event}"${target.time ? ` at "${target.time}"` : ''}${target.venue ? ` (Venue: ${target.venue})` : ''}`);
  const startTime = Date.now();
  const maxRuntimeMs = config.maxRuntimeMinutes * 60 * 1000;
  let attempt = 0;
  let booked = false;

  while (!booked && Date.now() - startTime < maxRuntimeMs) {
    attempt++;
    logger.log(`--- Check Attempt ${attempt} ---`);

    try {
      await page.reload({ waitUntil: 'networkidle' });

      const cards = page.locator('.card.shadow-sm.border-0.h-100');
      const count = await cards.count();
      logger.log(`Found ${count} event cards on the page.`);

      for (let i = 0; i < count; i++) {
        const card = cards.nth(i);
        const text = await card.innerText();

        // --- Event name match ---
        if (!target.event) continue;
        if (!text.toLowerCase().includes(target.event.toLowerCase())) continue;

        // --- Time match ---
        let timeMatches = true;
        if (target.time) {
          const timeDiv = card.locator('.text-muted.small').filter({ hasText: '·' }).first();
          if (await timeDiv.count() > 0) {
            const timeText = await timeDiv.innerText();
            const timeParts = timeText.split('·');
            if (timeParts.length > 1) {
              const timeRange = timeParts[1].trim();
              const startEndTime = timeRange.split(/[-–]/);
              const startTimeStr = startEndTime[0].trim().toLowerCase();
              if (startTimeStr !== target.time.toLowerCase().trim()) {
                timeMatches = false;
              }
            }
          } else {
            if (!text.toLowerCase().includes(target.time.toLowerCase())) {
              timeMatches = false;
            }
          }
        }
        if (!timeMatches) continue;

        // --- Venue match ---
        let venueMatches = true;
        if (target.venue) {
          const venueDiv = card.locator('.text-muted.small').filter({ hasText: 'Venue:' }).first();
          if (await venueDiv.count() > 0) {
            const venueText = await venueDiv.innerText();
            if (!venueText.toLowerCase().includes(target.venue.toLowerCase().trim())) {
              venueMatches = false;
            }
          } else {
            if (!text.toLowerCase().includes(target.venue.toLowerCase().trim())) {
              venueMatches = false;
            }
          }
        }
        if (!venueMatches) continue;

        // --- Matched! Check status badge ---
        logger.log(`Found target event card: "${target.event}"${target.time ? ` at "${target.time}"` : ''}${target.venue ? ` (Venue: ${target.venue})` : ''}`);

        const badge = card.locator('.badge').first();
        let badgeText = '';
        if (await badge.count() > 0) {
          badgeText = await badge.innerText({ timeout: 1000 }).catch(() => '');
        }

        const currentStatus = badgeText.trim().toLowerCase();
        if (currentStatus === 'open' || currentStatus === 'waitlist open') {
          logger.log(`Event is ${currentStatus.toUpperCase()}! Attempting to book/join...`);

          // Fill purpose
          const purposeInput = card.locator('input[name="purpose"]');
          if (await purposeInput.count() > 0) {
            await purposeInput.fill(target.purpose || 'Academic requirement');
          }

          // Click submit
          const submitBtn = card.locator('button[type="submit"]');
          await Promise.all([
            page.waitForLoadState('networkidle').catch(() => {}),
            submitBtn.click({ force: true })
          ]);

          logger.log('Booking submitted. Checking result...');
          await page.waitForTimeout(2000);

          const resultText = await page.innerText('body');
          const resultTextLower = resultText.toLowerCase();

          if (resultTextLower.includes('booked') || resultTextLower.includes('success') || resultTextLower.includes('confirmed') || resultTextLower.includes('already booked')) {
            logger.log(`SUCCESS: Booking for "${target.event}" appears to be successful!`);
            booked = true;
          } else if (resultTextLower.includes('full') || resultTextLower.includes('closed') || resultTextLower.includes('waitlist')) {
            logger.log(`FAILED: Event "${target.event}" appears to be full or waitlisted.`);
            await page.screenshot({ path: path.join(config.logsDir, `error-${target.event.replace(/\s+/g, '-')}-${target.time || 'unknown'}.png`) });
            booked = true; // Mark as processed to stop retrying a permanently closed slot
          } else {
            logger.log('UNKNOWN: Could not definitively determine booking status from page text. Check screenshot.');
            await page.screenshot({ path: path.join(config.logsDir, `unknown-${target.event.replace(/\s+/g, '-')}-${target.time || 'unknown'}.png`) });
            booked = true;
          }

          break; // Done — exit the cards loop
        } else {
          logger.log(`Event is not open (Status: ${badgeText}). Will retry...`);
          break; // Found the card but it's not open yet — stop scanning, wait and retry
        }
      }

    } catch (err) {
      logger.error(`Error during check attempt ${attempt}:`, err);
      try {
        await page.screenshot({ path: path.join(config.logsDir, `last-error-${target.time || 'unknown'}.png`) });
      } catch (screenshotErr) {
        logger.error('Failed to take error screenshot:', screenshotErr);
      }
    }

    if (!booked) {
      logger.log(`Waiting ${config.checkIntervalMs}ms before next check...`);
      await new Promise(resolve => setTimeout(resolve, config.checkIntervalMs));
    }
  }

  if (!booked && Date.now() - startTime >= maxRuntimeMs) {
    logger.log('Max runtime reached without successful booking. Stopping.');
  }

  logger.log('Closing browser...');
  await browser.close();
}

module.exports = { runBookingBot };
