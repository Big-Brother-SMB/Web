const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const sqlite3 = require('sqlite3');
const initDB = require('../server/initDB.js');
const User = require('../server/User.js');
const funcDB = require('../server/functionsDB.js');
const funcSocket = require('../server/functionsSocket.js');
const upload = require('../server/postImageUpload.js');
const { all, get, run } = require('../server/midi/dbHelpers.js');

const club = { uuid: 'club-student', groups: ['Club info'], admin: 0 };
const bdl = { uuid: 'bdl-student', groups: ['BDL'], admin: 0 };
const admin = { uuid: 'admin', groups: [], admin: 1 };
const postId = '93b41120-fdfc-4c12-90e1-2df6ec6718ca';

async function setup(t) {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  await initDB(db);
  funcDB.setDB(db);
  return db;
}

async function dispatch(event, user, payload) {
  let handler;
  const replies = [];
  funcSocket[event]({
    on(name, callback) {
      assert.equal(name, event);
      handler = callback;
    },
    emit(name, value) {
      assert.equal(name, event);
      replies.push(value);
    },
  }, user);
  await handler(payload);
  assert.equal(replies.length, 1);
  return replies[0];
}

test('Les droits de modification, de lecture des accusés et de suppression suivent la publication', async (t) => {
  const db = await setup(t);
  const text = '<p>Publication BDL <img src="externe.png" onerror="fixture"></p>';
  await run(db, 'INSERT INTO post (id, from2, group2, title, text) VALUES (?, ?, ?, ?, ?)',
    [postId, bdl.uuid, 'BDL', 'Origine', text]);
  await funcDB.postLu(postId, 'lecteur');

  const notify = t.mock.method(User, 'sendNotifAll', async () => {});
  const params = { id: postId, title: 'Modification', text: '<p>Nouvelle annonce</p>' };
  assert.equal(await dispatch('setPost', club, { ...params, group: 'Club info' }), 'error');
  assert.equal(await dispatch('setPost', { ...club, groups: ['BDL', 'Club info'] }, { ...params, group: 'Club info' }), 'error');
  assert.equal(await dispatch('setPost', admin, { ...params, group: 'Club info' }), 'error');
  assert.equal(await dispatch('getPostWithAllLu', club, { id: postId }), null);
  assert.equal(await dispatch('delPost', club, { id: postId }), 'error');
  assert.deepEqual(await get(db, 'SELECT group2, title, text FROM post WHERE id = ?', [postId]),
    { group2: 'BDL', title: 'Origine', text });

  const feed = await dispatch('getPost', club);
  assert.equal(feed[0].text, '<p>Publication BDL </p>');
  assert.equal(feed[0].lu, false);
  for (const actor of [bdl, admin]) {
    const post = await dispatch('getPostWithAllLu', actor, { id: postId });
    assert.deepEqual(post.lu, ['lecteur']);
    assert.equal(post.text, '<p>Publication BDL </p>');
  }
  assert.equal(await dispatch('setPost', bdl, { ...params, group: 'BDL' }), 'ok');
  assert.equal(await dispatch('setPost', admin, { ...params, group: 'BDL' }), 'ok');
  assert.equal(notify.mock.callCount(), 0);
  assert.equal(await dispatch('delPost', admin, { id: postId }), 'ok');
  assert.equal(await get(db, 'SELECT * FROM post WHERE id = ?', [postId]), undefined);
  await funcDB.postLu(postId, 'lecteur');
  assert.deepEqual(await all(db, 'SELECT * FROM post_lu WHERE id = ?', [postId]), []);
});

test('Le HTML est nettoyé avant stockage et la notification suit uniquement une création réussie', async (t) => {
  const db = await setup(t);
  const writes = [];
  t.mock.method(User, 'sendNotifAll', async (title, text, _icon, url) => {
    writes.push({ title, text, url, post: await get(db, 'SELECT title, text FROM post WHERE id = ?', [postId]) });
  });
  const safeText = '<p><strong>Annonce</strong><a href="https://example.com">Lien</a><a>Relatif</a>' +
    '<img src="/asso/post_image/photo.png" class="image_post"></p>';
  const params = {
    id: postId,
    group: 'Club info',
    title: 'Atelier <photo> & musique',
    text: '<p style="color:red"><strong>Annonce</strong><a href="https://example.com">Lien</a>' +
      '<a href="/relative">Relatif</a><img src="absente.png" onerror="fixture">' +
      '<img src="/asso/post_image/photo.png" class="image_post autre" onerror="fixture"></p>',
  };
  assert.equal(await dispatch('setPost', club, { ...params, group: 'constructor' }), 'error');
  assert.equal(await dispatch('setPost', club, { ...params, title: 'a'.repeat(256) }), 'error');
  assert.equal(await dispatch('setPost', club, params), 'ok');
  assert.deepEqual(writes, [{ title: params.title, text: safeText, url: 'asso/Club_Info', post: { title: params.title, text: safeText } }]);
  assert.equal(await dispatch('setPost', club, { ...params, text: '<p>Révision</p>' }), 'ok');
  assert.equal(await dispatch('delPost', club, { id: postId }), 'ok');

  await run(db, 'CREATE TRIGGER skip_publication BEFORE INSERT ON post BEGIN SELECT RAISE(IGNORE); END');
  assert.equal(await dispatch('setPost', club, params), 'error');
  assert.equal(writes.length, 1);
});

test('L’envoi d’image conserve le groupe de la publication et ne renotifie pas lors d’un remplacement', async (t) => {
  const db = await setup(t);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'smb-post-images-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAX8AAAAASUVORK5CYII=', 'base64');
  let user = admin;
  t.mock.method(User, 'searchToken', async () => user);
  const notify = t.mock.method(User, 'sendNotifAll', async () => {});

  async function send(group) {
    const boundary = 'publication-test-boundary';
    const fields = Object.entries({
      token: 'test-token', group, id: postId, title: 'Photo', date: '2026-12-29T10:00:00Z',
    });
    const bytes = Buffer.concat([
      ...fields.map(([name, value]) => Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
      )),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="photo.png"\r\nContent-Type: image/png\r\n\r\n`),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const req = Readable.from([bytes]);
    req.method = 'POST';
    req.headers = { 'content-type': 'multipart/form-data; boundary=' + boundary, 'content-length': String(bytes.length) };
    const res = {
      writeHead(status, headers) { this.status = status; this.location = headers.Location; },
      end() {},
    };
    await upload(req, res, dir);
    return [res.status, res.location];
  }

  assert.deepEqual(await send('BDL'), [303, '/asso/BDL']);
  const initialFiles = await fs.readdir(dir);
  assert.equal(initialFiles.length, 1);
  assert.deepEqual(await send('Club info'), [403, undefined]);
  assert.deepEqual(await fs.readdir(dir), initialFiles);
  user = bdl;
  assert.deepEqual(await send('BDL'), [303, '/asso/BDL']);
  assert.equal(notify.mock.callCount(), 1);
  const [post] = await dispatch('getPost', bdl);
  assert.equal(post.group2, 'BDL');
  const file = (await fs.readdir(dir)).find(name => !initialFiles.includes(name));
  assert.equal(post.text, '<img src="/asso/post_image/' + file + '" class="image_post">');
  assert.deepEqual(await fs.readFile(path.join(dir, file)), png);
  assert.deepEqual(await get(db, 'SELECT group2 FROM post WHERE id = ?', [postId]), { group2: 'BDL' });
});
