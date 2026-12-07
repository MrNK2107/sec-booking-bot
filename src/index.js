// CLI: `node src/index.js [--login] [--dry-run]`
const config = require('./config');
const logger = require('./logger');
const runner = require('./runner');
const { ensureSession } = require('./bookingBot');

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
  const results = await runner.run(config.targets, { dryRun: config.dryRun });
  return results.every((r) => ['booked', 'dry-run'].includes(r.outcome)) ? 0 : 2;
}

const stop = () => { logger.log('Stopping (signal received).'); runner.stop(); setTimeout(() => process.exit(130), 5000); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

main()
  .then((code) => process.exit(code))
  .catch((e) => { logger.error('Fatal error:', e); process.exit(1); });
