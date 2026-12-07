// Starts/stops one booking run (all targets in parallel) and tracks its state.
const fs = require('fs');
const { chromium } = require('playwright');
const { runBookingBot, ensureSession, listEvents } = require('./bookingBot');
const baseConfig = require('./config');
const logger = require('./logger');
const store = require('./store');

const LAUNCH_ARGS = ['--disable-quic', '--no-sandbox']; // QUIC stalls to this site; no-sandbox for containers

const state = { running: false, dryRun: false, startedAt: null, finishedAt: null, results: [] };
let abort = null;

function buildConfig(overrides = {}) {
  const creds = store.loadCredentials();
  return {
    ...baseConfig,
    username: creds?.username || baseConfig.username,
    password: creds?.password || baseConfig.password,
    ...overrides,
  };
}

async function withBrowser(config, fn) {
  const browser = await chromium.launch({ headless: config.headless, args: LAUNCH_ARGS });
  try {
    return await fn(browser);
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Runs the targets; resolves to the results array. Throws if a run is already active. */
async function run(targets, { dryRun = false, ...overrides } = {}) {
  if (state.running) throw new Error('A run is already in progress.');
  if (!targets?.length) throw new Error('No targets to run.');
  abort = new AbortController();
  Object.assign(state, { running: true, dryRun, startedAt: new Date().toISOString(), finishedAt: null, results: [] });
  const config = buildConfig({ dryRun, signal: abort.signal, ...overrides });
  try {
    return await withBrowser(config, async (browser) => {
      await ensureSession(browser, config);
      logger.log(`Starting ${targets.length} target(s)${dryRun ? ' [DRY RUN]' : ''}...`);
      const settled = await Promise.allSettled(targets.map((t, i) =>
        runBookingBot(browser, config, t, `[Target ${i + 1}${t.time ? ` | ${t.time}` : ''}]`)));
      state.results = settled.map((r, i) => ({
        target: targets[i],
        outcome: r.status === 'fulfilled' ? r.value : `crashed: ${r.reason?.message || r.reason}`,
      }));
      state.results.forEach((r, i) => logger.log(`[Target ${i + 1}] ${r.target.event} ${r.target.time || ''} -> ${r.outcome}`));
      return state.results;
    });
  } catch (e) {
    logger.error('Run failed:', e);
    state.results = [{ target: null, outcome: `error: ${e.message}` }];
    throw e;
  } finally {
    state.running = false;
    state.finishedAt = new Date().toISOString();
  }
}

function stop() {
  if (abort) abort.abort();
}

/** Signs in (if needed) and returns the live list of events from the portal. */
async function liveEvents() {
  const config = buildConfig({ headless: true });
  return withBrowser(config, async (browser) => {
    await ensureSession(browser, config);
    return listEvents(browser, config);
  });
}

function loadTargets() {
  try { return JSON.parse(fs.readFileSync(require('path').resolve(__dirname, '..', process.env.TARGETS_FILE || 'targets.json'), 'utf8')); }
  catch (_) { return []; }
}

function saveTargets(targets) {
  fs.writeFileSync(require('path').resolve(__dirname, '..', process.env.TARGETS_FILE || 'targets.json'), JSON.stringify(targets, null, 2) + '\n');
}

module.exports = { run, stop, state, liveEvents, loadTargets, saveTargets, buildConfig, withBrowser, LAUNCH_ARGS };
