const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { google } = require('googleapis');
const sqlite3 = require('sqlite3');
const createGoogleLogin = require('../server/googleLogin.js');
const initDB = require('../server/initDB.js');
const User = require('../server/User.js');
const { all, get, run } = require('../server/midi/dbHelpers.js');

const address = 'https://foyer.example/';
const clientId = 'client-fixture';
const clientSecret = 'secret-fixture';

function response() {
  return {
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end() { this.ended = true; },
  };
}

function start(login) {
  const res = response();
  login.start(res);
  assert.equal(res.ended, true);
  assert.equal(res.status, 302);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  const authorization = new URL(res.headers.Location);
  const cookie = res.headers['Set-Cookie'];
  const pair = cookie.split(';')[0];
  const [name, value] = pair.split('=');
  const [state, verifier] = value.split('.');
  return { authorization, cookie, pair, name, state, verifier };
}

async function complete(login, query, cookie) {
  const res = response();
  await login.complete({ url: '/connexion/oauth2callback?' + query, headers: { cookie } }, res);
  assert.equal(res.ended, true);
  assert.equal(res.status, 302);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  const index = new URL(res.headers.Location);
  assert.equal(index.pathname, '/index.html');
  return { index, cookie: res.headers['Set-Cookie'] };
}

test('Chaque connexion Google crée son état et son vérificateur PKCE dans un cookie temporaire', () => {
  const login = createGoogleLogin({ address, clientId, clientSecret, isLocal: false });
  const flow = start(login);
  const second = start(login);
  assert.match(flow.cookie, /^__Host-smb-google-.*; Path=\/; Max-Age=300; HttpOnly; SameSite=Lax; Secure$/);
  assert.notEqual(flow.name, second.name);
  assert.notEqual(flow.state, second.state);
  assert.notEqual(flow.verifier, second.verifier);
  assert.equal(flow.authorization.origin, 'https://accounts.google.com');
  assert.equal(flow.authorization.searchParams.get('redirect_uri'), address + 'connexion/oauth2callback');
  assert.equal(flow.authorization.searchParams.get('state'), flow.state);
  assert.equal(flow.authorization.searchParams.get('hd'), 'stemariebeaucamps.fr');
  assert.equal(flow.authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(flow.authorization.searchParams.get('code_challenge'),
    createHash('sha256').update(flow.verifier).digest('base64url'));
  assert.equal(flow.authorization.searchParams.has('code_verifier'), false);

  const local = createGoogleLogin({ address: 'http://localhost:3000/', clientId, clientSecret, isLocal: true });
  assert.match(start(local).cookie, /^smb-google-.*; Path=\/; Max-Age=300; HttpOnly; SameSite=Lax$/);
});

test('Un retour annulé, incomplet ou incohérent redirige sans contacter Google', async (t) => {
  const exchange = t.mock.method(google.auth.OAuth2.prototype, 'getToken', async () => {});
  const login = createGoogleLogin({ address, clientId, clientSecret });
  const flow = start(login);
  const other = start(login);
  for (const [query, cookie, clearsFlow] of [
    ['code=fixture', undefined, false],
    ['code=fixture&state=' + flow.state, undefined, true],
    ['error=access_denied', undefined, false],
    ['error=access_denied&state=' + flow.state, flow.pair, true],
    ['code=fixture&state=' + flow.state, flow.name + '=' + other.state + '.' + flow.verifier, true],
    ['code=fixture&state=' + flow.state, flow.pair + '; ' + flow.pair, true],
    ['code=fixture&code=other&state=' + flow.state, flow.pair, true],
  ]) {
    const reply = await complete(login, query, cookie);
    assert.ok(reply.index.searchParams.has('err'));
    assert.equal(reply.index.searchParams.has('token'), false);
    if (clearsFlow) assert.match(reply.cookie, /^__Host-smb-google-.*=; Path=\/; Max-Age=0; HttpOnly; SameSite=Lax; Secure$/);
  }
  assert.equal(exchange.mock.callCount(), 0);
});

test('Les retours Google simultanés restent associés à leur compte et les sessions existantes restent valides', { timeout: 5000 }, async (t) => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  await initDB(db);
  User.setDB(db);
  const student = { uuid: 'student', email: 'eleve@STEMARIEBEAUCAMPS.FR', hd: 'STEMARIEBEAUCAMPS.FR', verified_email: true };
  const admin = { uuid: 'admin', email: 'admin@stemariebeaucamps.fr', verified_email: true };
  for (const [level, user] of [student, admin].entries()) {
    await run(db, 'INSERT INTO users (uuid, email, admin) VALUES (?, ?, ?)', [user.uuid, user.email, level]);
    await run(db, 'INSERT INTO token (token, uuid) VALUES (?, ?)', ['legacy-' + user.uuid, user.uuid]);
  }

  const login = createGoogleLogin({ address, clientId, clientSecret });
  const flows = {
    student: start(login), admin: start(login), firstLogin: start(login),
    unverified: start(login), wrongDomain: start(login),
  };
  const accounts = {
    student,
    admin,
    firstLogin: { email: 'nouvel.eleve@stemariebeaucamps.fr', verified_email: true },
    unverified: { email: 'autre@stemariebeaucamps.fr', verified_email: false },
    wrongDomain: { email: 'autre@stemariebeaucamps.fr', verified_email: true, hd: 'example.com' },
  };
  const clients = new Set();
  t.mock.method(google.auth.OAuth2.prototype, 'getToken', async function ({ code, codeVerifier }) {
    assert.equal(codeVerifier, flows[code].verifier);
    clients.add(this);
    return { tokens: { access_token: code } };
  });
  let arrived = 0;
  let release;
  const together = new Promise(resolve => { release = resolve; });
  t.mock.method(google, 'oauth2', ({ auth }) => ({
    userinfo: {
      async get() {
        if (['student', 'admin'].includes(auth.credentials.access_token)) {
          arrived++;
          if (arrived === 2) release();
          await together;
        }
        return { data: accounts[auth.credentials.access_token] };
      },
    },
  }));
  const cookieHeader = Object.values(flows).map(flow => flow.pair).join('; ');
  const callback = code => complete(login, 'code=' + code + '&state=' + flows[code].state, cookieHeader);
  const [studentResult, adminResult] = await Promise.all([callback('student'), callback('admin')]);
  assert.equal(clients.size, 2);

  for (const [result, account] of [[studentResult, student], [adminResult, admin]]) {
    const token = result.index.searchParams.get('token');
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal((await User.searchToken(token)).uuid, account.uuid);
    assert.equal((await User.searchToken('legacy-' + account.uuid)).uuid, account.uuid);
    assert.ok(result.cookie.startsWith(flows[account.uuid].name + '=;'));
  }
  for (const rejected of ['unverified', 'wrongDomain']) {
    const result = await callback(rejected);
    assert.ok(result.index.searchParams.has('err'));
    assert.equal(result.index.searchParams.has('token'), false);
    assert.ok(result.cookie.startsWith(flows[rejected].name + '=;'));
  }
  const firstLogin = await callback('firstLogin');
  const firstToken = firstLogin.index.searchParams.get('token');
  assert.match(firstToken, /^[A-Za-z0-9_-]{43}$/);
  const newStudent = await get(db, 'SELECT uuid, admin FROM users WHERE email = ?', [accounts.firstLogin.email]);
  assert.equal(newStudent.admin, 0);
  assert.equal((await User.searchToken(firstToken)).uuid, newStudent.uuid);
  assert.equal((await all(db, 'SELECT token FROM token')).length, 5);
  assert.equal((await all(db, 'SELECT uuid FROM users')).length, 3);
  assert.deepEqual(await all(db, 'SELECT uuid, admin FROM users WHERE uuid IN (?, ?) ORDER BY uuid', [student.uuid, admin.uuid]), [
    { uuid: 'admin', admin: 1 }, { uuid: 'student', admin: 0 },
  ]);
});
