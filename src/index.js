const { runBookingBot } = require('./bookingBot');
const config = require('./config');
const logger = require('./logger');

logger.log('Starting SEC Booking Bot...');
runBookingBot(config).catch(err => {
  logger.error('Fatal error in booking bot:', err);
  process.exit(1);
});
