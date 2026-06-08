const fs = require('fs');
const path = require('path');
const config = require('./config');

if (!fs.existsSync(config.logsDir)) {
  fs.mkdirSync(config.logsDir, { recursive: true });
}

const logFile = path.join(config.logsDir, 'bot.log');

function log(message) {
  const timestamp = new Date().toISOString();
  const formattedMessage = `[${timestamp}] ${message}`;
  console.log(formattedMessage);
  fs.appendFileSync(logFile, formattedMessage + '\n');
}

function error(message, err) {
  const timestamp = new Date().toISOString();
  const formattedMessage = `[${timestamp}] ERROR: ${message}`;
  console.error(formattedMessage);
  if (err) {
    console.error(err);
    fs.appendFileSync(logFile, formattedMessage + '\n' + err.stack + '\n');
  } else {
    fs.appendFileSync(logFile, formattedMessage + '\n');
  }
}

/**
 * Creates a prefixed logger for a specific bot instance.
 * @param {string} label - e.g. "[Target 1 | 8 a.m.]"
 */
function createLogger(label) {
  return {
    log: (message) => log(`${label} ${message}`),
    error: (message, err) => error(`${label} ${message}`, err),
  };
}

module.exports = { log, error, createLogger };
