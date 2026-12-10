// CLI: `node src/index.js [--login] [--dry-run]`
const fs = require('fs');
const config = require('./config');
const logger = require('./logger');
const runner = require('./runner');
const { ensureSession } = require('./bookingBot');
const { pending } = require('./pending');

const loginOnly = process.argv.includes('--login');

async function main() {
  if (loginOnly) {
    // Manual login needs a visible window.
    const cfg = runner.buildConfig({ headless: false });
    await runner.withBrowser(cfg, (browser) => ensureSession(browser, cfg));
    logger.log('Login complete. You can now run the bot headless.');
    return 0;
  }
  if (config.targetsError) logger.error(config.targetsError);
  if (config.targets.length === 0) {
    logger.error('No targets found in targets.json. Add at least one target and restart.');
    return 1;
  }
  const targets = pending(config.targets);
  if (targets.length === 0) {
    logger.log('Every target is dated in the past; nothing to do.');
    return 0;
  }
  const results = await runner.run(targets, { dryRun: config.dryRun });
  if (results.some((r) => ['booked', 'already-booked'].includes(r.outcome))) {
    fs.mkdirSync('logs', { recursive: true });
    fs.writeFileSync('logs/booked', '1');
  }
  return results.every((r) => ['booked', 'dry-run', 'already-booked', 'timeout'].includes(r.outcome)) ? 0 : 2;
}

const stop = () => { logger.log('Stopping (signal received).'); runner.stop(); setTimeout(() => process.exit(130), 5000); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

main()
  .then((code) => process.exit(code))
  .catch((e) => { logger.error('Fatal error:', e); process.exit(1); });
