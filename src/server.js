// Web dashboard: pick events/times from lists, store portal credentials, start/stop the bot.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const logger = require('./logger');
const runner = require('./runner');
const store = require('./store');
const { EVENT_TYPES, TIME_SLOTS, VENUES } = require('./catalog');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
// Without a dashboard password, only listen on this machine.
const HOST = process.env.HOST || (ADMIN_PASSWORD ? '0.0.0.0' : '127.0.0.1');

const app = express();
app.use(express.json({ limit: '50kb' }));

app.get('/healthz', (_req, res) => res.send('ok'));

// HTTP Basic auth (any username, password = ADMIN_PASSWORD).
app.use((req, res, next) => {
  if (!ADMIN_PASSWORD) return next();
  const [, b64 = ''] = (req.headers.authorization || '').split(' ');
  const pass = Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':');
  const a = Buffer.from(pass), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  res.set('WWW-Authenticate', 'Basic realm="SEC Booking Bot"').status(401).send('Authentication required');
});

app.use(express.static(path.resolve(__dirname, '..', 'public')));

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

app.get('/api/catalog', (_req, res) => res.json({ eventTypes: EVENT_TYPES, timeSlots: TIME_SLOTS, venues: VENUES }));

app.get('/api/live-events', wrap(async (_req, res) => {
  if (runner.state.running) throw new Error('Stop the running bot before loading live events.');
  res.json(await runner.liveEvents());
}));

app.get('/api/targets', (_req, res) => res.json(runner.loadTargets()));

app.put('/api/targets', wrap(async (req, res) => {
  const list = req.body;
  if (!Array.isArray(list) || list.length > 20) throw new Error('Expected an array of up to 20 targets.');
  const clean = list.map((t, i) => {
    const s = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
    const out = { event: s(t.event), date: s(t.date), time: s(t.time), venue: s(t.venue), purpose: s(t.purpose) };
    if (!out.event) throw new Error(`Target ${i + 1}: pick an event.`);
    return out;
  });
  runner.saveTargets(clean);
  res.json(clean);
}));

app.get('/api/credentials', (_req, res) => {
  const c = store.loadCredentials();
  res.json(c ? { saved: true, username: c.username, source: c.source } : { saved: false });
});

app.put('/api/credentials', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) throw new Error('Username and password are required.');
  store.saveCredentials(String(username).trim(), String(password));
  // Drop the old session so the next run signs in with the new account.
  require('fs').rmSync(config.sessionPath, { force: true });
  logger.log(`Credentials saved for ${String(username).trim()}.`);
  res.json({ saved: true, username: String(username).trim() });
}));

app.delete('/api/credentials', (_req, res) => {
  store.clearCredentials();
  require('fs').rmSync(config.sessionPath, { force: true });
  res.json({ saved: false });
});

app.post('/api/run', wrap(async (req, res) => {
  const targets = runner.loadTargets();
  const dryRun = !!req.body?.dryRun;
  const minutes = Number(req.body?.maxRuntimeMinutes) || config.maxRuntimeMinutes;
  runner.run(targets, { dryRun, headless: true, maxRuntimeMinutes: minutes }).catch(() => {});
  res.json({ started: true });
}));

app.post('/api/stop', (_req, res) => { runner.stop(); res.json({ stopping: true }); });

app.get('/api/status', (_req, res) => res.json({ ...runner.state, logs: logger.recent.slice(-200) }));

app.listen(PORT, HOST, () => {
  logger.log(`Dashboard on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${ADMIN_PASSWORD ? ' (password protected)' : ' (local only; set ADMIN_PASSWORD to expose)'}`);
  if (process.env.AUTO_RUN === 'true' && runner.loadTargets().length) {
    logger.log('AUTO_RUN=true: starting bot for saved targets.');
    runner.run(runner.loadTargets(), { headless: true }).catch(() => {});
  }
});
