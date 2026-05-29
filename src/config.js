require('dotenv').config();
const path = require('path');
const fs = require('fs');

let targets = [];
const targetsFilePath = process.env.TARGETS_FILE || 'targets.json';
const absoluteTargetsPath = path.resolve(__dirname, '..', targetsFilePath);

try {
  if (fs.existsSync(absoluteTargetsPath)) {
    targets = JSON.parse(fs.readFileSync(absoluteTargetsPath, 'utf8'));
  }
} catch (e) {
  console.error(`Failed to load targets from ${absoluteTargetsPath}:`, e);
}

module.exports = {
  bookingUrl: process.env.BOOKING_URL || 'https://learner.saveetha.in/academicevents/event-booking/',
  targets: targets,
  checkIntervalMs: Number(process.env.CHECK_INTERVAL_MS || 10000),
  headless: process.env.HEADLESS === 'true',
  maxRuntimeMinutes: Number(process.env.MAX_RUNTIME_MINUTES || 60),
  sessionPath: path.resolve(__dirname, '../storage/session.json'),
  logsDir: path.resolve(__dirname, '../logs'),
};
