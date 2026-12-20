const mongoose = require('mongoose');
const Collection = require('./collection');
const { table, createPool } = require('./records');

let pool;

function connect() {
  if (pool) return pool;
  pool = createPool(process.env.TRUSTIFY_DATABASE_URL);
  mongoose.set('useFindAndModify', false);
  mongoose.set('autoIndex', false);
  mongoose.connection.db = { collection: (name) => new Collection(pool, name) };
  mongoose.connection.onOpen();
  return pool;
}

async function health() {
  await connect().query(`SELECT 1 FROM ${table} LIMIT 1`);
}

module.exports = { connect, health };
