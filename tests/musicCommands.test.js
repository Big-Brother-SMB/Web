const assert = require('node:assert/strict');
const test = require('node:test');
const adminSocket = require('../server/functionsSocketAdmin.js');

function registerMusic(admin) {
  let dispatch;
  const replies = [];
  const broadcasts = [];
  adminSocket.init({
    of(namespace) {
      assert.equal(namespace, '/music');
      return { emit: (...args) => broadcasts.push(args) };
    },
  });
  adminSocket.sendMusic({
    on(name, callback) {
      assert.equal(name, 'sendMusic');
      dispatch = callback;
    },
    emit(...args) {
      replies.push(args);
    },
  }, { admin });
  return { dispatch, replies, broadcasts };
}

test('Les commandes du panneau musique sont relayées au lecteur avec leurs paramètres', async () => {
  const { dispatch, replies, broadcasts } = registerMusic(1);
  const commands = [
    { event: 'download', url: 'https://example.invalid/media-fixture', type: 'video', cacher: false },
    { event: 'play', cacher: true },
    { event: 'pause', cacher: false },
    { event: 'stop', cacher: false },
    { event: 'play itunes', cacher: true },
    { event: 'pause itunes', cacher: true },
    { event: 'close', cacher: false },
    { event: 'progress', progress: 35 },
    { event: 'volume', volume: 125 },
  ];
  for (const command of commands) await dispatch(command);

  assert.deepEqual(broadcasts, commands.map(command => [command.event, command]));
  assert.deepEqual(replies, commands.map(() => ['sendMusic', 'ok']));
});

test('Les événements hors liste et les demandes mal formées sont rejetés', async () => {
  const { dispatch, replies, broadcasts } = registerMusic(2);
  const requests = [{ event: 'connect' }, { event: '__proto__' }, { event: 'info' }, { event: ['play'] }, {}, null];
  for (const request of requests) await dispatch(request);

  assert.deepEqual(broadcasts, []);
  assert.deepEqual(replies, requests.map(() => ['sendMusic', 'error']));
});

test('Un élève ne peut pas émettre une commande musique', async () => {
  const { dispatch, replies, broadcasts } = registerMusic(0);
  await dispatch({ event: 'play', cacher: false });
  assert.deepEqual(broadcasts, []);
  assert.deepEqual(replies, []);
});
