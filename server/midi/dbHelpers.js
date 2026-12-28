// Petites fonctions pour lire et écrire dans la base.
function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

// Évite que deux changements se mélangent dans la base.
const txQueues = new WeakMap();

function withTransaction(db, fn) {
  const prev = txQueues.get(db) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  txQueues.set(db, chained);

  return prev.then(async () => {
    let begun = false;
    try {
      await run(db, 'BEGIN IMMEDIATE');
      begun = true;
      const result = await fn();
      await run(db, 'COMMIT');
      return result;
    } catch (err) {
      if (begun) {
        try {
          await run(db, 'ROLLBACK');
        } catch (_) {
          // La base a peut-être déjà annulé le changement.
        }
      }
      throw err;
    } finally {
      release();
      if (txQueues.get(db) === chained) {
        txQueues.delete(db);
      }
    }
  });
}

module.exports = {
  run,
  get,
  all,
  withTransaction,
};
