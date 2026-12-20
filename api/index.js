// One function instance reuses one small transaction pool across requests.
if (!process.env.TRUSTIFY_DATABASE_URL || process.env.STORAGE_DRIVER !== 'supabase') {
  throw new Error('Missing hosted database or storage configuration');
}
if (!process.env.SERVER_URL && process.env.VERCEL_URL) process.env.SERVER_URL = 'https://' + process.env.VERCEL_URL;
require('../src/postgres').connect();
module.exports = require('../src/app');
