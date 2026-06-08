const { runBookingBot } = require('./bookingBot');
const config = require('./config');
const logger = require('./logger');

logger.log(`Starting SEC Booking Bot with ${config.targets.length} target(s) in parallel...`);

if (config.targets.length === 0) {
  logger.error('No targets found in targets.json. Please add at least one target and restart.');
  process.exit(1);
}

// Launch one browser instance per target, all simultaneously.
const instancePromises = config.targets.map((target, index) => {
  const label = `[Target ${index + 1}${target.time ? ` | ${target.time}` : ''}]`;
  logger.log(`Spawning instance ${label} for event: "${target.event}"`);
  return runBookingBot(config, target, label);
});

Promise.allSettled(instancePromises).then(results => {
  logger.log('=== ALL INSTANCES FINISHED ===');
  results.forEach((result, index) => {
    const target = config.targets[index];
    const label = `[Target ${index + 1}${target.time ? ` | ${target.time}` : ''}]`;
    if (result.status === 'fulfilled') {
      logger.log(`${label} Completed successfully.`);
    } else {
      logger.error(`${label} Crashed with error: ${result.reason}`);
    }
  });
});
