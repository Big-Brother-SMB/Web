const assert = require('node:assert/strict');
const test = require('node:test');
const User = require('../server/User.js');
const adminSocket = require('../server/functionsSocketAdmin.js');
const studentSocket = require('../server/functionsSocket.js');

const uuid = 'bc15fecd-27c5-4486-a43b-cb231a28b071';

function registerAchievement(handler, user) {
  const replies = [];
  let dispatch;
  handler.setAchievement({
    on(event, callback) {
      assert.equal(event, 'setAchievement');
      dispatch = callback;
    },
    emit(...args) {
      replies.push(args);
    },
  }, user);
  return { dispatch, replies };
}

test('Le modèle rejette les colonnes inconnues avant tout accès SQLite', () => {
  User.setDB({});
  const user = new User(uuid);

  for (const invalid of [null, { 0: 'gold', 1: 1 }, ['unknown_column', 1], ['constructor', 1]]) {
    assert.throws(() => { user.achievement = invalid; }, { message: 'Invalid achievement column' });
  }
});

test('Les événements admin refusent un identifiant ou un succès invalide', async () => {
  User.setDB({});
  const { dispatch, replies } = registerAchievement(adminSocket, { admin: 1 });
  await dispatch({ uuid, event: 'unknown_column', value: 1 });
  await dispatch({ uuid: 'unknown-account-id', event: 'gold', value: 1 });
  await dispatch(null);
  assert.deepEqual(replies, Array(3).fill(['setAchievement', 'error']));

  const student = registerAchievement(adminSocket, { admin: 0 });
  await student.dispatch({ uuid, event: 'gold', value: 1 });
  assert.deepEqual(student.replies, []);
});

test('Les succès valides restent disponibles côté élève et admin', async () => {
  const writes = [];
  const usedIds = new Set([uuid]);
  User.setDB({
    get(_sql, [id], callback) {
      callback(null, usedIds.has(id) ? { uuid: id } : undefined);
    },
    run(sql, params) {
      writes.push([sql, params]);
    },
  });
  const notifications = [];
  adminSocket.init({
    of(namespace) {
      assert.equal(namespace, '/interruption');
      return { emit: (...args) => notifications.push(args) };
    },
  });

  const student = registerAchievement(studentSocket, new User(uuid));
  await student.dispatch({ event: 'zelda', value: true });
  assert.deepEqual(student.replies, [['setAchievement', 'ok']]);

  const admin = registerAchievement(adminSocket, { admin: 1 });
  await admin.dispatch({ uuid, event: 'zelda', value: false });
  await admin.dispatch({ uuid: 'admin-uuid-777', event: 'gold', value: 1 });
  assert.deepEqual(admin.replies, [['setAchievement', 'ok'], ['setAchievement', 'ok']]);
  assert.deepEqual(notifications, [['achievement', { event: 'gold', uuid: 'admin-uuid-777' }]]);
  assert.deepEqual(writes, [
    ['UPDATE achievement SET zelda=? where uuid=?', [1, uuid]],
    ['UPDATE achievement SET zelda=? where uuid=?', [0, uuid]],
    ['INSERT INTO achievement(uuid,gold) VALUES (?,?)', ['admin-uuid-777', 1]],
  ]);
});
