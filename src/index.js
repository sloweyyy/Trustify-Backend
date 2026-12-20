const mongoose = require('mongoose');
const app = require('./app');
const config = require('./config/config');
const { startCronJob } = require('./services/cron.service');
const logger = require('./config/logger');

let server;
const postgres = Boolean(process.env.TRUSTIFY_DATABASE_URL);
const ready = postgres ? require('./postgres').health() : mongoose.connect(config.mongoose.url, config.mongoose.options);
ready.then(() => {
  logger.info(postgres ? 'Connected to Postgres' : 'Connected to MongoDB');
  server = app.listen(config.port, () => {
    logger.info(`Listening to port ${config.port}`);
  });
  if (!postgres) startCronJob();
});

const exitHandler = () => {
  if (server) {
    server.close(() => {
      logger.info('Server closed');
      process.exit(1);
    });
  } else {
    process.exit(1);
  }
};

const unexpectedErrorHandler = (error) => {
  logger.error(error);
  exitHandler();
};

process.on('uncaughtException', unexpectedErrorHandler);
process.on('unhandledRejection', unexpectedErrorHandler);

process.on('SIGTERM', () => {
  logger.info('SIGTERM received');
  if (server) {
    server.close();
  }
});
