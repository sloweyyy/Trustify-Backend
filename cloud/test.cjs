// Integration coverage for the exact subset of Mongoose used by Trustify.
// Run only with local, disposable Postgres and MongoDB services.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { MongoClient } = require('mongodb');
const { Types } = require('mongoose');
const { connect } = require('../src/postgres');
const { table, encode, decode, transaction, insert } = require('../src/postgres/records');
const migrate = require('./import.cjs');

async function run() {
  const { TRUSTIFY_DATABASE_URL, MONGODB_URL } = process.env;
  for (const uri of [TRUSTIFY_DATABASE_URL, MONGODB_URL]) {
    if (!['127.0.0.1', 'localhost'].includes(new URL(uri).hostname)) throw Error('Tests require local databases');
  }
  assert.equal(process.env.NODE_ENV, 'test');
  const sql = fs.readFileSync(__dirname + '/schema.sql', 'utf8').replace(/\btrustify\b/g, 'trustify_stage');
  assert.equal(table, 'trustify_stage.records');
  const pool = connect();
  const mongo = new MongoClient(MONGODB_URL);
  const { Role, NotarizationField, NotarizationService } = require('../src/models');
  const id = new Types.ObjectId();
  const name = 'test-' + id;
  const row = { _id: id, name, permissions: ['read'], createdAt: new Date(), ref: { id } };
  const source = mongo.db().collection('roles');
  try {
    await pool.query(sql);
    assert.equal(
      (await pool.query('SELECT 1 FROM ' + table + ' LIMIT 1')).rowCount,
      0,
      'Use an empty, disposable test schema'
    );
    assert.deepEqual(decode(encode(row)), row);
    await assert.rejects(
      transaction(pool, async (client) => {
        await insert(client, 'roles', row);
        await insert(client, 'roles', row);
      }),
      { code: 11000 }
    );
    assert.equal(await Role.countDocuments({}), 0);
    await Role.create({ name, permissions: ['read'] });
    const role = await Role.findOne({ name });
    assert(role._id instanceof Types.ObjectId);
    assert.equal(await Role.countDocuments({ name, _id: { $ne: role._id } }), 0);
    const previous = await Role.findOneAndUpdate({ name }, { $push: { permissions: 'sign' } });
    assert.deepEqual([...previous.permissions], ['read']);
    const added = await Role.findById(role.id);
    assert.deepEqual([...added.permissions], ['read', 'sign']);
    assert.deepEqual(Object.keys(await Role.findById(role.id).select('name').lean()).sort(), ['_id', 'name']);
    await Promise.all(['check', 'write'].map((value) => Role.updateOne({ name }, { $push: { permissions: value } })));
    assert.equal((await Role.findById(role.id)).permissions.length, 4);
    await added.remove();
    const field = await NotarizationField.findOneAndUpdate(
      { name },
      { name, description: name, code: name, name_en: name },
      { upsert: true, new: true }
    );
    const service = await NotarizationService.findOneAndUpdate(
      { name },
      { name, fieldId: field._id },
      { upsert: true, new: true }
    );
    assert.equal(
      (await NotarizationService.findById(service.id).populate({ path: 'fieldId', model: NotarizationField })).fieldId.name,
      name
    );
    const summary = await NotarizationService.aggregate([
      { $match: { fieldId: field._id } },
      { $lookup: { from: 'notarizationFields', localField: 'fieldId', foreignField: '_id', as: 'catalog' } },
      { $unwind: '$catalog' },
      { $group: { _id: '$catalog.name', total: { $sum: 1 } } },
    ]);
    assert.deepEqual(summary, [{ _id: name, total: 1 }]);
    await NotarizationService.deleteMany({ name });
    await NotarizationField.deleteMany({ name });
    assert.equal((await pool.query('SELECT 1 FROM ' + table + ' LIMIT 1')).rowCount, 0);
    // Snapshot reads require a replica set. The CI Mongo service is standalone.
    if ((await mongo.db().admin().command({ hello: 1 })).setName) {
      assert.equal((await mongo.db().listCollections().toArray()).length, 0);
      await source.insertOne({ name, permissions: ['sign'], createdAt: new Date() });
      await migrate(mongo, pool, false);
      await migrate(mongo, pool, true);
      await assert.rejects(migrate(mongo, pool, false), /already populated/);
      await source.updateOne({ name }, { $set: { permissions: [] } });
      await assert.rejects(migrate(mongo, pool, true), /Record mismatch/);
    }
    console.log('Postgres integration checks passed');
  } finally {
    await Promise.all([Role, NotarizationService, NotarizationField].map((model) => model.deleteMany({ name }))).catch(
      () => {}
    );
    await source.deleteOne({ name }).catch(() => {});
    await mongo.close();
    await pool.end();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
