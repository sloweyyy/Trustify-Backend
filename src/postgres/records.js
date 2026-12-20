// PostgreSQL is the durable store. Keep BSON types across JSONB round trips so
// existing validators, references, date ranges and aggregations keep working.
const mongoose = require('mongoose');
const { Pool } = require('pg');
const schema = process.env.TRUSTIFY_SCHEMA || 'trustify';
if (!['trustify', 'trustify_stage'].includes(schema)) throw new Error('Unexpected Postgres schema');
const table = schema + '.records';

function encode(value) {
  if (value instanceof Date) return { $date: value.toISOString() };
  if (value instanceof mongoose.Types.ObjectId || value?._bsontype === 'ObjectId') return { $oid: value.toHexString() };
  if (Array.isArray(value)) return value.map(encode);
  if (!value || typeof value !== 'object') return value;
  if (value instanceof mongoose.Document) return encode(value.toObject({ transform: false, depopulate: true }));
  if (value._bsontype || Buffer.isBuffer(value)) throw new Error('Unsupported BSON type');
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, encode(v)]));
}

function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (!value || typeof value !== 'object') return value;
  if (Object.keys(value).length === 1) {
    if (typeof value.$oid === 'string') return new mongoose.Types.ObjectId(value.$oid);
    if (typeof value.$date === 'string') return new Date(value.$date);
  }
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, decode(v)]));
}

function createPool(connectionString) {
  if (!connectionString) throw new Error('Postgres connection is missing');
  const url = new URL(connectionString);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!local && url.search) throw new Error('Use a pooler URI without SSL overrides');
  const pool = new Pool({
    connectionString,
    ssl: local
      ? false
      : {
          rejectUnauthorized: true,
          ca: url.hostname.endsWith('.pooler.supabase.com')
            ? require('fs').readFileSync(require('path').join(__dirname, 'supabase-ca.crt'))
            : undefined,
        },
    max: 4,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });
  pool.on('error', (err) => console.error('Postgres connection failed', err.code));
  return pool;
}

async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') throw Object.assign(new Error('Duplicate key'), { code: 11000 });
    throw err;
  } finally {
    client.release();
  }
}

async function insert(db, collection, doc) {
  await db.query(`INSERT INTO ${table} (collection,id,body) VALUES ($1,$2,$3)`, [collection, String(doc._id), encode(doc)]);
}
module.exports = { table, encode, decode, createPool, transaction, insert };
