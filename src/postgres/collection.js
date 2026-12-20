// Mongoose 5 collection interface for the operations used by Trustify.
// PostgreSQL filters simple equalities and locks writes. Mingo evaluates the
// remaining document predicates and pipelines over this small portfolio dataset.
const { find, aggregate, update } = require('mingo');
const { Types } = require('mongoose');
const { table, encode, decode, transaction, insert } = require('./records');

const queryOptions = { scriptEnabled: false };
const finish = (work, cb) => work.then((value) => cb(null, value), cb);
const cursor = (rows) => ({ toArray: (cb) => cb(null, rows) });
const sortSpec = (sort) => (Array.isArray(sort) ? Object.fromEntries(sort) : sort);
const equality = (filter) =>
  Object.fromEntries(
    Object.entries(filter).filter(
      ([key, val]) =>
        !key.startsWith('$') &&
        !key.includes('.') &&
        (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean' || val instanceof Types.ObjectId)
    )
  );

class Collection {
  constructor(pool, name) {
    this.pool = pool;
    this.name = name;
  }

  async rows(db, filter, opts = {}, lock = false) {
    const simple = equality(filter);
    const params = [this.name];
    let sql = `SELECT body FROM ${table} WHERE collection=$1`;
    if (simple._id) {
      params.push(String(simple._id));
      sql += ' AND id=$2';
    } else if (Object.keys(simple).length > 0) {
      params.push(encode(simple));
      sql += ' AND body @> $2::jsonb';
    }
    const { rows } = await db.query(sql + ' ORDER BY id' + (lock ? ' FOR UPDATE' : ''), params);
    const results = find(
      rows.map(({ body }) => decode(body)),
      filter,
      opts.projection || {},
      queryOptions
    );
    if (opts.sort) results.sort(sortSpec(opts.sort));
    if (opts.skip) results.skip(opts.skip);
    if (opts.limit) results.limit(Math.abs(opts.limit));
    return results.all();
  }

  find(filter, opts, cb) {
    finish(this.rows(this.pool, filter, opts).then(cursor), cb);
  }

  findOne(filter, opts, cb) {
    finish(
      this.rows(this.pool, filter, { ...opts, limit: 1 }).then(([doc]) => doc || null),
      cb
    );
  }

  countDocuments(filter, opts, cb) {
    finish(
      this.rows(this.pool, filter, opts).then((docs) => docs.length),
      cb
    );
  }

  aggregate(pipeline, opts, cb) {
    // Fetch only the named collections, from a single consistent snapshot.
    const names = [this.name, ...pipeline.filter((s) => s.$lookup).map((s) => s.$lookup.from)];
    const work = this.pool
      .query(`SELECT collection,body FROM ${table} WHERE collection=ANY($1::text[]) ORDER BY id`, [names])
      .then(({ rows }) => {
        const sets = new Map(names.map((name) => [name, []]));
        rows.forEach(({ collection, body }) => sets.get(collection).push(decode(body)));
        return cursor(
          aggregate(sets.get(this.name), pipeline, {
            ...queryOptions,
            collectionResolver: (name) => sets.get(name) || [],
          })
        );
      });
    finish(work, cb);
  }

  insertOne(doc, opts, cb) {
    finish(
      transaction(this.pool, async (db) => {
        await insert(db, this.name, doc);
        return { insertedId: doc._id, result: { ok: 1, n: 1 }, ops: [doc] };
      }),
      cb
    );
  }

  insertMany(docs, opts, cb) {
    finish(
      transaction(this.pool, async (db) => {
        for (const doc of docs) await insert(db, this.name, doc);
        return {
          insertedCount: docs.length,
          insertedIds: docs.map((d) => d._id),
          result: { ok: 1, n: docs.length },
          ops: docs,
        };
      }),
      cb
    );
  }

  async write(filter, modifier, opts, many = false) {
    return transaction(this.pool, async (db) => {
      const docs = await this.rows(db, filter, { sort: opts.sort, limit: many ? 0 : 1 }, true);
      const old = docs.length ? decode(encode(docs[0])) : null;
      const inserting = !old && opts.upsert && modifier;
      if (inserting) docs.push({ _id: new Types.ObjectId(), ...equality(filter) });
      let modified = 0;
      for (const doc of docs) {
        if (!modifier) {
          await db.query(`DELETE FROM ${table} WHERE collection=$1 AND id=$2`, [this.name, String(doc._id)]);
        } else {
          const { $setOnInsert, ...ops } = modifier;
          if (inserting && $setOnInsert) Object.assign(doc, $setOnInsert);
          const paths = update(doc, ops, opts.arrayFilters, filter, { queryOptions });
          if (inserting) await insert(db, this.name, doc);
          else if (paths.length) {
            await db.query(`UPDATE ${table} SET body=$3 WHERE collection=$1 AND id=$2`, [
              this.name,
              String(doc._id),
              encode(doc),
            ]);
            modified += 1;
          }
        }
      }
      const n = docs.length;
      return {
        value: opts.returnDocument === 'after' || opts.returnOriginal === false ? docs[0] || null : old,
        result: { ok: 1, n, nModified: modified },
        matchedCount: inserting ? 0 : n,
        modifiedCount: modified,
        deletedCount: modifier ? 0 : n,
        upsertedCount: inserting ? 1 : 0,
      };
    });
  }

  updateOne(filter, ops, opts, cb) {
    finish(this.write(filter, ops, opts), cb);
  }
  findOneAndUpdate(filter, ops, opts, cb) {
    finish(this.write(filter, ops, opts), cb);
  }
  findOneAndDelete(filter, opts, cb) {
    finish(this.write(filter, null, opts), cb);
  }
  deleteOne(filter, opts, cb) {
    finish(this.write(filter, null, opts), cb);
  }
  deleteMany(filter, opts, cb) {
    finish(this.write(filter, null, opts, true), cb);
  }
}
module.exports = Collection;
