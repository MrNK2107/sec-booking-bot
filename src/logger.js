const fs = require('fs');
const path = require('path');
const config = require('./config');

if (!fs.existsSync(config.logsDir)) fs.mkdirSync(config.logsDir, { recursive: true });
const logFile = path.join(config.logsDir, 'bot.log');

// Last N lines kept in memory for the web dashboard.
const recent = [];
const MAX_RECENT = 500;
function remember(line) {
  recent.push(line);
  if (recent.length > MAX_RECENT) recent.shift();
}

function write(line, isError, err) {
  const out = isError ? console.error : console.log;
  out(line);
  remember(line);
  let text = line + '\n';
  if (err) {
    out(err);
    const detail = (err.stack || String(err)).split('\n').slice(0, 3).join('\n');
    remember(detail);
    text += (err.stack || String(err)) + '\n';
  }
  try { fs.appendFileSync(logFile, text); } catch (_) { /* read-only FS: console only */ }
}

function log(message) {
  write(`[${new Date().toISOString()}] ${message}`, false);
}

function error(message, err) {
  write(`[${new Date().toISOString()}] ERROR: ${message}`, true, err);
}

function createLogger(label) {
  return {
    log: (message) => log(`${label} ${message}`),
    error: (message, err) => error(`${label} ${message}`, err),
  };
}

module.exports = { log, error, createLogger, recent };
