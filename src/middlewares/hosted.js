const { timingSafeEqual } = require('crypto');
const auth = require('./auth');
const catchAsync = require('../utils/catchAsync');

function matches(value, secret) {
  if (!secret || !value) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

function hosted(app) {
  const { jobs } = require('../services/cron.service');
  app.post(
    '/internal/jobs/:job',
    catchAsync(async (req, res) => {
      const secret = process.env.CRON_SECRET;
      if (!secret || !matches(req.get('authorization'), 'Bearer ' + secret)) return res.sendStatus(401);
      if (!Object.prototype.hasOwnProperty.call(jobs, req.params.job)) return res.sendStatus(404);
      await jobs[req.params.job]();
      res.sendStatus(204);
    })
  );

  // Only the upload relay can supply file descriptors. Users must still
  // authenticate, pass route permissions and satisfy normal input validation.
  app.use((req, res, next) => {
    if (!req.get('x-trustify-upload')) return next();
    if (!matches(req.get('x-trustify-upload'), process.env.UPLOAD_SECRET)) return res.sendStatus(403);
    req.uploadRelay = true;
    return next();
  });
  app.post('/internal/authorize', auth(), (req, res) => res.sendStatus(req.uploadRelay ? 204 : 403));
}
module.exports = hosted;
