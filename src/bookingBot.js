const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

async function runBookingBot(config) {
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

  // Check if we need to login
  if (!fs.existsSync(config.sessionPath)) {
    logger.log('Waiting for manual login and navigation to booking page...');
    logger.log('PLEASE LOGIN IN THE BROWSER WINDOW.');
    logger.log('Waiting for the booking page to load... (waiting for .card or manual intervention)');
    
    // Wait for at least one card to appear, which indicates successful login and navigation to the page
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

  logger.log(`Starting monitoring loop for ${config.targets.length} target(s).`);
  const startTime = Date.now();
  const maxRuntimeMs = config.maxRuntimeMinutes * 60 * 1000;
  let attempt = 0;
  
  const bookedTargets = new Set();

  while (Date.now() - startTime < maxRuntimeMs) {
    attempt++;
    logger.log(`--- Check Attempt ${attempt} ---`);
    
    try {
      await page.reload({ waitUntil: 'networkidle' });
      
      const cards = page.locator('.card.shadow-sm.border-0.h-100');
      const count = await cards.count();
      logger.log(`Found ${count} event cards on the page.`);
      
      let bookedAnyInThisLoop = false;

      for (let i = 0; i < count; i++) {
        if (bookedTargets.size >= config.targets.length) break;

        const card = cards.nth(i);
        const text = await card.innerText();
        
        let targetMatchIndex = -1;
        
        for (let t = 0; t < config.targets.length; t++) {
          if (bookedTargets.has(t)) continue;
          
          const target = config.targets[t];
          if (!target.event) continue;
          
          if (text.toLowerCase().includes(target.event.toLowerCase())) {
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
            
            if (timeMatches) {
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
              
              if (venueMatches) {
                targetMatchIndex = t;
                break; // Found matching target config for this card
              }
            }
          }
        }
        
        if (targetMatchIndex !== -1) {
          const target = config.targets[targetMatchIndex];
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
            
            // Wait a bit to let the page update or show a toast
            await page.waitForTimeout(2000);
            
            const resultText = await page.innerText('body');
            const resultTextLower = resultText.toLowerCase();
            
            if (resultTextLower.includes('booked') || resultTextLower.includes('success') || resultTextLower.includes('confirmed') || resultTextLower.includes('already booked')) {
              logger.log(`SUCCESS: Booking for "${target.event}" appears to be successful!`);
              bookedTargets.add(targetMatchIndex);
            } else if (resultTextLower.includes('full') || resultTextLower.includes('closed') || resultTextLower.includes('waitlist')) {
              logger.log(`FAILED: Event "${target.event}" appears to be full or waitlisted.`);
              await page.screenshot({ path: path.join(config.logsDir, `error-${target.event.replace(/\\s+/g, '-')}.png`) });
              // We'll also mark it as 'processed' to avoid getting stuck if it's permanently full
              bookedTargets.add(targetMatchIndex);
            } else {
              logger.log('UNKNOWN: Could not definitively determine booking status from page text. Check screenshot.');
              await page.screenshot({ path: path.join(config.logsDir, `unknown-${target.event.replace(/\\s+/g, '-')}.png`) });
              bookedTargets.add(targetMatchIndex); 
            }
            
            bookedAnyInThisLoop = true;
            break; // Break the cards loop to reload the page and look for the next remaining target
          } else {
            logger.log(`Event is not open (Status: ${badgeText}).`);
          }
        }
      }
      
      if (bookedTargets.size >= config.targets.length) {
        logger.log('All configured targets have been booked or processed. Stopping bot.');
        break;
      }
      
    } catch (err) {
      logger.error(`Error during check attempt ${attempt}:`, err);
      try {
        await page.screenshot({ path: path.join(config.logsDir, 'last-error.png') });
      } catch (screenshotErr) {
        logger.error('Failed to take error screenshot:', screenshotErr);
      }
    }

    logger.log(`Waiting ${config.checkIntervalMs}ms before next check...`);
    await new Promise(resolve => setTimeout(resolve, config.checkIntervalMs));
  }
  
  if (Date.now() - startTime >= maxRuntimeMs) {
    logger.log('Max runtime reached. Stopping bot.');
  }

  logger.log('Closing browser...');
  await browser.close();
}

module.exports = { runBookingBot };
