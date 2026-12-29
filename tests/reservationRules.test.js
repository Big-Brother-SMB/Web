const assert = require('node:assert/strict');
const test = require('node:test');
const sqlite3 = require('sqlite3');
const initDB = require('../server/initDB.js');
const User = require('../server/User.js');
const funcDB = require('../server/functionsDB.js');
const funcSocket = require('../server/functionsSocket.js');
const funcDate = require('../server/functionsDate.js');
const calendar = require('../server/midi/calendar.js');
const menuAdapter = require('../server/midi/menuAdapter.js');
const { all, get, run } = require('../server/midi/dbHelpers.js');

const student = 'd09270a8-dcc2-4c85-811c-bf245c76fb14';
const friend = 'b6f215f7-c3f3-479d-98ab-d83a785ba56d';
const other = 'a9e31b11-4cfb-436c-9575-176269a3cfea';

async function setup(t) {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  await initDB(db);
  User.setDB(db);
  funcDB.setDB(db);
  funcSocket.setDB(db);
  menuAdapter.setDB(db);

  const RealDate = globalThis.Date;
  const now = new RealDate(2026, 11, 28, 8).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  t.after(() => { globalThis.Date = RealDate; });
  t.mock.method(User.prototype, 'sendNotif', async () => {});

  for (const [uuid, classe] of [[student, null], [friend, 'T1'], [other, '1A']]) {
    await run(db, 'INSERT INTO users(uuid, first_name, last_name, classe) VALUES (?, ?, ?, ?)',
      [uuid, 'Élève', 'Test', classe]);
  }
  await run(db, 'INSERT INTO amis(uuid, ami, procuration) VALUES (?, ?, 0), (?, ?, 1)',
    [student, friend, friend, student]);
  return db;
}

async function dispatch(event, uuid, payload) {
  let handler;
  const replies = [];
  funcSocket[event]({
    on(name, callback) {
      assert.equal(name, event);
      handler = callback;
    },
    emit(name, result) {
      assert.equal(name, event);
      replies.push(result);
    },
  }, new User(uuid));
  await handler(payload);
  assert.equal(replies.length, 1);
  return replies[0];
}

async function addBan(db, uuid) {
  await run(db, 'INSERT INTO ban(uuid, debut, fin) VALUES (?, ?, ?)',
    [uuid, new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() + 60_000).toISOString()]);
}

async function mealFixture() {
  const date = '2027-01-04';
  const { semaine: w, j } = calendar.weekAndJFromDateStr(date);
  const { option } = await menuAdapter.getAdapter().saveOption({ date, nom: 'Sandwich', categorie: 'SANDWICH', actif: 1 });
  return { w, j, h: 0, amis: [], menuOptionId: option.id };
}

test('Les réservations midi personnelles et par procuration appliquent les mêmes règles', async (t) => {
  const db = await setup(t);
  const request = await mealFixture();
  const proxy = { ...request, uuidAmi: friend };

  await addBan(db, student);
  assert.equal((await dispatch('setMyDemande', student, request)).ok, false);
  await run(db, 'DELETE FROM ban WHERE uuid=?', [student]);
  await addBan(db, friend);
  assert.equal((await dispatch('setAmiDemande', student, proxy)).ok, false);
  await run(db, 'DELETE FROM ban WHERE uuid=?', [friend]);

  await run(db, 'INSERT INTO midi_info(semaine, creneau, ouvert) VALUES (?, 0, 0)', [request.w]);
  assert.equal((await dispatch('setAmiDemande', student, proxy)).ok, false);
  await run(db, 'UPDATE midi_info SET ouvert=2 WHERE semaine=? AND creneau=0', [request.w]);
  assert.equal((await dispatch('setAmiDemande', student, { ...proxy, menuOptionId: undefined })).ok, false);
  assert.equal((await dispatch('setAmiDemande', other, proxy)).ok, false);
  await run(db, 'UPDATE menu_options SET actif=0 WHERE id=?', [request.menuOptionId]);
  assert.equal((await dispatch('setAmiDemande', student, proxy)).ok, false);
  await run(db, 'UPDATE menu_options SET actif=1 WHERE id=?', [request.menuOptionId]);
  for (const amis of [null, ['incorrect'], [friend, friend.toUpperCase()], Array(11).fill(friend)]) {
    assert.equal((await dispatch('setMyDemande', student, { ...request, amis })).ok, false);
  }
  assert.deepEqual(await all(db, 'SELECT uuid FROM midi_list'), []);

  assert.equal(await dispatch('setMyDemande', student, { ...request, amis: [friend] }), 'ok');
  assert.equal(await dispatch('setAmiDemande', student, { ...proxy, amis: [student] }), 'ok');
  assert.deepEqual(await all(db, 'SELECT uuid, menu_option_id, repas, sandwich, statut FROM midi_list ORDER BY uuid'), [
    { uuid: friend, menu_option_id: request.menuOptionId, repas: 'Sandwich', sandwich: 1, statut: 'EN_ATTENTE' },
    { uuid: student, menu_option_id: request.menuOptionId, repas: 'Sandwich', sandwich: 1, statut: 'EN_ATTENTE' },
  ]);
  await run(db, "UPDATE midi_list SET statut='NON_SELECTIONNEE' WHERE uuid=?", [friend]);
  assert.equal((await dispatch('setAmiDemande', student, proxy)).ok, false);
  assert.equal((await get(db, 'SELECT statut FROM midi_list WHERE uuid=?', [friend])).statut, 'NON_SELECTIONNEE');
});

test('Le retrait d’un accompagnant conserve le repas et ignore les demandes absentes ou non retenues', async (t) => {
  const db = await setup(t);
  const { w, j, h, menuOptionId } = await mealFixture();
  const request = { w, j, h, uuidAmi: friend };
  assert.equal((await dispatch('removeMeFromMyFriendRequest', student, request)).ok, false);
  assert.deepEqual(await all(db, 'SELECT uuid FROM midi_list'), []);

  await new User(friend).setMidiDemande(w, 0, [student, other], false, false, 1, {
    menuOptionId, repas: 'Sandwich', statut: 'NON_SELECTIONNEE',
  });
  assert.equal((await dispatch('removeMeFromMyFriendRequest', student, request)).ok, false);
  assert.deepEqual(await all(db, 'SELECT amis FROM midi_amis ORDER BY amis'), [{ amis: other }, { amis: student }]);
  await run(db, "UPDATE midi_list SET statut='EN_ATTENTE' WHERE uuid=?", [friend]);
  assert.equal(await dispatch('removeMeFromMyFriendRequest', student, request), 'ok');
  assert.deepEqual(await all(db, 'SELECT amis FROM midi_amis'), [{ amis: other }]);
  assert.deepEqual(await get(db, 'SELECT menu_option_id, repas, sandwich, statut FROM midi_list WHERE uuid=?', [friend]), {
    menu_option_id: menuOptionId, repas: 'Sandwich', sandwich: 1, statut: 'EN_ATTENTE',
  });
});

test('Les dépôts simultanés et les échecs SQLite gardent la réservation et ses accompagnants cohérents', async (t) => {
  const db = await setup(t);
  const request = await mealFixture();
  const results = await Promise.all([
    dispatch('setMyDemande', friend, { ...request, amis: [other] }),
    dispatch('setAmiDemande', student, { ...request, uuidAmi: friend, amis: [student] }),
  ]);
  assert.deepEqual(results, ['ok', 'ok']);
  assert.equal((await all(db, 'SELECT uuid FROM midi_list WHERE uuid=?', [friend])).length, 1);
  const before = await all(db, 'SELECT amis FROM midi_amis WHERE uuid=?', [friend]);
  assert.equal(before.length, 1);
  assert.ok([student, other].includes(before[0].amis));

  t.mock.method(console, 'error', () => {});
  await run(db, "CREATE TRIGGER reject_companion BEFORE INSERT ON midi_amis BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  assert.equal((await dispatch('setMyDemande', friend, { ...request, amis: [other] })).ok, false);
  assert.deepEqual(await all(db, 'SELECT amis FROM midi_amis WHERE uuid=?', [friend]), before);
  assert.equal((await get(db, 'SELECT menu_option_id FROM midi_list WHERE uuid=?', [friend])).menu_option_id, request.menuOptionId);
  await run(db, 'DROP TRIGGER reject_companion');

  const target = new User(friend);
  await target.setMidiDemande(request.w, 0, [student], true, true);
  const updated = await target.getMidiDemande(request.w, 0);
  assert.equal(updated.statut, 'SELECTIONNEE');
  assert.equal(updated.scan, 1);
  assert.equal(updated.menu_option_id, request.menuOptionId);
});

test('Les inscriptions aux lieux contrôlent le créneau, l’ouverture, le bannissement et la classe DOC', async (t) => {
  const db = await setup(t);
  const w = funcDate.actualWeek;
  const request = { lieu: 'DOC', w, j: 0, h: 1 };
  const proxy = { ...request, uuidAmi: friend };
  await run(db, 'INSERT INTO lieu_info(lieu, semaine, day, creneau, ouvert, places) VALUES (?, ?, 0, 1, 0, 5)',
    ['DOC', w]);
  assert.equal((await dispatch('setMyLieu', student, { ...request, h: 99 })).ok, false);
  assert.equal((await dispatch('setAmiLieu', student, proxy)).ok, false);
  await run(db, "UPDATE lieu_info SET ouvert=1 WHERE lieu='DOC'");
  assert.equal((await dispatch('setMyLieu', student, request)).ok, false);
  await addBan(db, friend);
  assert.equal((await dispatch('setAmiLieu', student, proxy)).ok, false);
  assert.deepEqual(await all(db, 'SELECT uuid FROM lieu_list'), []);
  await run(db, 'DELETE FROM ban WHERE uuid=?', [friend]);
  assert.equal(await dispatch('setAmiLieu', student, proxy), 'ok');
  await run(db, "INSERT INTO lieu_info(lieu, semaine, day, creneau, ouvert, places) VALUES ('CDI', ?, 0, 1, 1, 5)", [w]);
  assert.equal(await dispatch('setMyLieu', student, { ...request, lieu: 'CDI' }), 'ok');
  assert.deepEqual(await all(db, 'SELECT uuid, lieu FROM lieu_list ORDER BY uuid'), [
    { uuid: friend, lieu: 'DOC' }, { uuid: student, lieu: 'CDI' },
  ]);
});

test('Les demandes de permanence acceptent une classe ou un groupe du compte et un effectif borné', async (t) => {
  const db = await setup(t);
  const w = funcDate.actualWeek;
  const request = { w, j: 0, h: 1, group: 'BDL', nb: 25 };
  await run(db, 'INSERT INTO perm_info(semaine, day, creneau, ouvert) VALUES (?, 0, 1, 1)', [w]);
  await run(db, "INSERT INTO user_groups(uuid, group2) VALUES (?, 'BDL')", [friend]);
  for (const nb of [0, -1, 101, 2.5, '2e1', true]) {
    assert.equal((await dispatch('setMyDemandePerm', friend, { ...request, nb })).ok, false);
  }
  assert.equal((await dispatch('setMyDemandePerm', student, request)).ok, false);
  assert.equal((await dispatch('setMyDemandePerm', friend, { ...request, group: '1A' })).ok, false);
  assert.deepEqual(await all(db, 'SELECT uuid FROM perm_list'), []);

  assert.equal(await dispatch('setMyDemandePerm', friend, { ...request, group: ' bdl ', nb: '12' }), 'ok');
  assert.deepEqual(await get(db, 'SELECT group2, nb FROM perm_list WHERE uuid=?', [friend]), { group2: 'BDL', nb: 12 });
  assert.equal(await dispatch('setMyDemandePerm', friend, { ...request, group: 'T1' }), 'ok');
  assert.deepEqual(await get(db, 'SELECT group2, nb FROM perm_list WHERE uuid=?', [friend]), { group2: 'T1', nb: 25 });
});
