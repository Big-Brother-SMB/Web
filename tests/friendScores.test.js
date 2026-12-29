const assert = require('node:assert/strict');
const test = require('node:test');
const sqlite3 = require('sqlite3');
const initDB = require('../server/initDB.js');
const User = require('../server/User.js');
const funcSocket = require('../server/functionsSocket.js');
const { run } = require('../server/midi/dbHelpers.js');

async function requestScore(user, request) {
  let handler;
  const replies = [];
  funcSocket.getScoreAmi({
    on(name, callback) {
      assert.equal(name, 'getScoreAmi');
      handler = callback;
    },
    emit(name, scores) {
      assert.equal(name, 'getScoreAmi');
      replies.push(scores);
    },
  }, user);
  await handler(request);
  assert.equal(replies.length, 1);
  return replies[0];
}

test('Un élève peut lire son score et celui de ses amis enregistrés', async (t) => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  await initDB(db);
  User.setDB(db);
  for (const [uuid, score] of [['eleve', 4], ['ami', 7], ['tiers', 9]]) {
    await run(db, 'INSERT INTO point_perso (uuid, value) VALUES (?, ?)', [uuid, score]);
  }
  await run(db, 'INSERT INTO amis (uuid, ami, procuration) VALUES (?, ?, ?)', ['eleve', 'ami', 0]);
  const user = new User('eleve');

  assert.deepEqual(await requestScore(user, ['tiers']), []);
  assert.deepEqual(await requestScore(user, ['tiers', 'ami', 'eleve', 'ami']), [
    { uuid: 'ami', score: 7 }, { uuid: 'eleve', score: 4 },
  ]);
  assert.deepEqual(await requestScore(user, ['ami', ...Array(49).fill('tiers')]), [{ uuid: 'ami', score: 7 }]);
});

test('Une demande hors limite ou sans session ne consulte pas la liste des amis', async () => {
  let consulted = false;
  const user = {
    uuid: 'eleve',
    get amis() {
      consulted = true;
      return [];
    },
  };
  assert.deepEqual(await requestScore(user, Array(51).fill('ami')), []);
  assert.deepEqual(await requestScore(user, { 0: 'ami', length: 1 }), []);
  assert.deepEqual(await requestScore(user, []), []);
  assert.equal(consulted, false);
  assert.deepEqual(await requestScore({ uuid: null }, ['ami']), []);
});
