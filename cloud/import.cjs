// One-way, insert-only migration. Read the source at one point in time.
// Compare every collection, identifier, type and value before committing.
const { isDeepStrictEqual } = require('util');
const { MongoClient } = require('mongodb');
const { createPool, table, insert, transaction, encode, decode } = require('../src/postgres/records');

async function migrate(source, pool, check) {
  const models = new Set(Object.values(require('../src/models')).map((m) => m.collection.name));
  const db = source.db();
  const names = (await db.listCollections().toArray()).map((c) => c.name);
  if (!names.length || names.some((name) => !models.has(name))) throw Error('Unexpected source collections');
  const session = source.startSession({ snapshot: true });
  const docs = [];
  try {
    for (const name of names) {
      const records = await db.collection(name).find({}, { session }).toArray();
      for (const doc of records) docs.push([name, doc]);
    }
  } finally {
    await session.endSession();
  }
  if (!docs.length) throw Error('Empty source');
  await transaction(pool, async (client) => {
    if (!check) {
      await client.query('LOCK TABLE ' + table + ' IN SHARE ROW EXCLUSIVE MODE');
      if ((await client.query('SELECT 1 FROM ' + table + ' LIMIT 1')).rowCount) throw Error('Target already populated');
      for (const [name, doc] of docs) await insert(client, name, doc);
    }
    const { rows } = await client.query('SELECT collection,id,body FROM ' + table);
    const target = new Map(rows.map((r) => [r.collection + '/' + r.id, r.body]));
    if (target.size !== docs.length) throw Error('Count mismatch');
    for (const [name, doc] of docs) {
      const value = target.get(name + '/' + doc._id);
      if (!isDeepStrictEqual(encode(doc), value) || !isDeepStrictEqual(value, encode(decode(value))))
        throw Error('Record mismatch');
    }
  });
  console.log('Matched %d records across %d collections', docs.length, names.length);
}

async function main() {
  const mode = process.argv[2];
  if (!['--import', '--check'].includes(mode) || !process.env.MONGODB_URL) throw Error('Missing source or mode');
  const source = new MongoClient(process.env.MONGODB_URL);
  const pool = createPool(process.env.TRUSTIFY_DATABASE_URL);
  try {
    await source.connect();
    await migrate(source, pool, mode === '--check');
  } finally {
    await Promise.all([source.close(), pool.end()]);
  }
}
if (require.main === module)
  main().catch((e) => {
    console.error(
      'Migration failed',
      e.code || e.name,
      /^(Unexpected source collections|Empty source|Target already populated|Count mismatch|Record mismatch|Missing source or mode)$/.test(
        e.message
      )
        ? e.message
        : ''
    );
    process.exitCode = 1;
  });
module.exports = migrate;
