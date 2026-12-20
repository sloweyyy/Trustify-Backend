const express = require('express');
const helmet = require('helmet');
const xss = require('xss-clean');
const mongoSanitize = require('express-mongo-sanitize');
const compression = require('compression');
const cors = require('cors');
const passport = require('passport');
const httpStatus = require('http-status');
const path = require('path');
const mongoose = require('mongoose');
const { uploadDir, driver: storageDriver } = require('./config/storage');
const config = require('./config/config');
const morgan = require('./config/morgan');
const { jwtStrategy } = require('./config/passport');
const { authLimiter } = require('./middlewares/rateLimiter');
const routes = require('./routes/v1');
const signFileRefs = require('./middlewares/signFileRefs');
const { errorConverter, errorHandler } = require('./middlewares/error');
const ApiError = require('./utils/ApiError');

const app = express();

// behind Render/Vercel proxies: use the client IP for rate limiting
app.set('trust proxy', 1);

// set static folder
app.use(express.static(path.join(__dirname, 'public')));

// files saved by the local storage driver (see config/storage.js)
app.use('/uploads', express.static(uploadDir, { fallthrough: false }));

// liveness probe for the hosting platform
app.get('/health', async (req, res) => {
  let dbUp = mongoose.connection.readyState === 1;
  if (process.env.TRUSTIFY_DATABASE_URL) {
    dbUp = await require('./postgres').health().then(() => true, () => false);
  }
  res.status(dbUp ? 200 : 503).json({ status: dbUp ? 'ok' : 'degraded', db: dbUp, storage: storageDriver });
});

if (config.env !== 'test') {
  app.use(morgan.successHandler);
  app.use(morgan.errorHandler);
}

// set security HTTP headers
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// parse json request body
app.use(express.json());

// parse urlencoded request body
app.use(express.urlencoded({ extended: true }));

// sanitize request data
app.use(xss());
app.use(mongoSanitize());

// gzip compression
app.use(compression());

// const corsOptions = {
//   origin: ['http://localhost:3000', '*'],
//   optionsSuccessStatus: 200,
//   credentials: true,
// };

// enable cors
app.use(cors());
app.options('*', cors());

// jwt authentication
app.use(passport.initialize());
passport.use('jwt', jwtStrategy);

// limit repeated failed requests to auth endpoints
if (config.env === 'production') {
  app.use('/v1/auth', authLimiter);
}

if (process.env.TRUSTIFY_DATABASE_URL) require('./middlewares/hosted')(app);

// v1 api routes; private file references in responses become signed links
app.use('/v1', signFileRefs, routes);

// send back a 404 error for any unknown api request
app.use((req, res, next) => {
  next(new ApiError(httpStatus.NOT_FOUND, 'Not found'));
});

// convert error to ApiError, if needed
app.use(errorConverter);

// handle error
app.use(errorHandler);

module.exports = app;
