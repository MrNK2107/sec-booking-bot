require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env'), quiet: true });
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const targetsFilePath = process.env.TARGETS_FILE || 'targets.json';
const absoluteTargetsPath = path.resolve(root, targetsFilePath);

let targets = [];
let targetsError = null;
try {
  targets = JSON.parse(fs.readFileSync(absoluteTargetsPath, 'utf8'));
  if (!Array.isArray(targets)) throw new Error('targets file must contain a JSON array');
} catch (e) {
  targetsError = `Failed to load targets from ${absoluteTargetsPath}: ${e.message}`;
  targets = [];
}

module.exports = {
  bookingUrl: process.env.BOOKING_URL || 'https://learner.saveetha.in/academicevents/event-booking/',
  username: process.env.SEC_USERNAME || '',
  password: process.env.SEC_PASSWORD || '',
  targets,
  targetsError,
  checkIntervalMs: Math.max(3000, Number(process.env.CHECK_INTERVAL_MS || 10000)),
  headless: process.env.HEADLESS === 'true',
  dryRun: process.env.DRY_RUN === 'true' || process.argv.includes('--dry-run'),
  maxRuntimeMinutes: Number(process.env.MAX_RUNTIME_MINUTES || 60),
  sessionPath: path.resolve(root, 'storage/session.json'),
  logsDir: path.resolve(root, 'logs'),
};
