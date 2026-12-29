const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3');

const initDB = require('../server/initDB.js');
const User = require('../server/User.js');
const funcDB = require('../server/functionsDB.js');
const UserSelect = require('../server/UserSelect.js');
const funcSocket = require('../server/functionsSocket.js');
const calendar = require('../server/midi/calendar.js');
const menuAdapter = require('../server/midi/menuAdapter.js');
const closureService = require('../server/midi/closureService.js');
const cateringAccess = require('../server/midi/cateringAccess.js');
const { run, get, all } = require('../server/midi/dbHelpers.js');

async function createTestDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smb-midi-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new sqlite3.Database(dbPath);
  await initDB(db);
  User.setDB(db);
  funcDB.setDB(db);
  UserSelect.setDB(db);
  menuAdapter.setDB(db);
  funcSocket.setDB(db);
  return { db, dir, dbPath };
}

async function closeTestDb({ db, dir }) {
  await new Promise((res) => db.close(res));
  fs.rmSync(dir, { recursive: true, force: true });
}

function makeMockRes() {
  return {
    statusCode: null,
    headers: {},
    body: '',
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk);
    },
  };
}

// Dates utilisées pour les jours de repas.

test('Les repas ont lieu lundi, mardi, jeudi et vendredi', () => {
  assert.equal(calendar.isValidMealDay('2027-01-04'), true); // Monday
  assert.equal(calendar.isValidMealDay('2027-01-05'), true); // Tuesday
  assert.equal(calendar.isValidMealDay('2027-01-06'), false); // Wednesday
  assert.equal(calendar.isValidMealDay('2027-01-07'), true); // Thursday
  assert.equal(calendar.isValidMealDay('2027-01-08'), true); // Friday
  assert.equal(calendar.isValidMealDay('2027-01-09'), false); // Saturday
  assert.equal(calendar.isValidMealDay('2027-01-10'), false); // Sunday
});

test('Les réservations ouvrent le lundi de la semaine précédente', () => {
  const days = ['2027-01-04', '2027-01-05', '2027-01-07', '2027-01-08'];
  const openings = days.map((d) => calendar.getOpeningAt(d));
  for (const date of openings) {
    assert.equal(date.getFullYear(), 2026);
    assert.equal(date.getMonth(), 11);
    assert.equal(date.getDate(), 28);
    assert.equal(date.getHours(), 0);
  }
});

test('Chaque repas ferme à 15 h le dernier jour ouvert', () => {
  const cutoffs = [
    ['2027-01-04', 1],
    ['2027-01-05', 4],
    ['2027-01-07', 5],
    ['2027-01-08', 7],
  ];
  for (const [mealDate, day] of cutoffs) {
    const date = calendar.getClosingAt(mealDate);
    assert.equal(date.getFullYear(), 2027);
    assert.equal(date.getMonth(), 0);
    assert.equal(date.getDate(), day);
    assert.equal(date.getHours(), 15);
  }
});

test('Une fermeture décale la limite au jour de repas précédent', () => {
  const closed = new Set(['2027-01-01']);
  const cutoff = calendar.getClosingAt('2027-01-04', closed);
  assert.equal(cutoff.getFullYear(), 2026);
  assert.equal(cutoff.getMonth(), 11);
  assert.equal(cutoff.getDate(), 31);
  assert.equal(cutoff.getHours(), 15);

  const closed2 = new Set(['2027-01-05']);
  const cutoff2 = calendar.getClosingAt('2027-01-07', closed2);
  assert.equal(cutoff2.getDate(), 4);
  assert.equal(cutoff2.getHours(), 15);

  const check = calendar.canModifyReservation('2027-01-05', closed2, new Date(2027, 0, 4, 10));
  assert.equal(check.allowed, false);
  assert.equal(check.window.state, 'FERME_EXCEPTIONNEL');
});

test('Les réservations ferment exactement à 15 h', () => {
  const mealDate = '2027-01-05';
  assert.equal(calendar.canModifyReservation(mealDate, new Set(), new Date(2026, 11, 27, 23, 59, 59)).allowed, false);
  assert.equal(calendar.canModifyReservation(mealDate, new Set(), new Date(2026, 11, 28, 0)).allowed, true);
  assert.equal(calendar.canModifyReservation(mealDate, new Set(), new Date(2027, 0, 4, 14, 59, 59)).allowed, true);
  assert.equal(calendar.canModifyReservation(mealDate, new Set(), new Date(2027, 0, 4, 15)).allowed, false);
});

test('Un menu publié ouvre les créneaux sans réglage manuel le lundi précédent', async (t) => {
  const ctx = await createTestDb();
  try {
    const date = '2027-01-04';
    const { semaine: w } = calendar.weekAndJFromDateStr(date);
    const { option } = await menuAdapter.getAdapter().saveOption({
      date, nom: 'Plat du lundi', categorie: 'PLAT', actif: 1,
    });
    const handlers = {};
    const replies = {};
    const request = async (event, payload) => {
      await handlers[event](payload);
      return replies[event];
    };
    const socket = {
      on(event, handler) { handlers[event] = handler; },
      emit(event, reply) { replies[event] = reply; },
    };
    const user = new User('u1');
    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email) VALUES ('u1','Alice','MARTIN','alice@example.com')");
    funcSocket.allHoraireMidi(socket, user);
    funcSocket.getMidiCalendar(socket, user);
    funcSocket.setMyDemande(socket, user);

    const opening = new Date(2026, 11, 28);
    const reservation = { w, j: 0, h: 0, amis: [], menuOptionId: option.id };
    t.mock.timers.enable({ apis: ['Date'], now: opening.getTime() - 1 });
    const beforeOpening = await request('allHoraireMidi', { w });
    assert.equal(beforeOpening.calendar_days[0].availability[0].open, false);
    assert.equal((await request('setMyDemande', reservation)).ok, false);

    t.mock.timers.setTime(opening.getTime());
    await run(ctx.db, 'INSERT INTO midi_info(semaine, creneau, ouvert) VALUES (?, 1, 3)', [w]);
    const overview = await request('allHoraireMidi', { w });
    assert.deepEqual(overview.calendar_days[0].availability.map(slot => slot.open), [true, false]);
    assert.match(overview.calendar_days[1].availability[0].reason, /Menu non encore publié/);
    const calendarReply = await request('getMidiCalendar', { w });
    assert.deepEqual(calendarReply.days[0].availability, overview.calendar_days[0].availability);
    assert.equal((await request('setMyDemande', { ...reservation, h: 1 })).ok, false);
    assert.equal(await request('setMyDemande', reservation), 'ok');
    assert.equal((await user.getMidiDemande(w, 0)).menu_option_id, option.id);
  } finally {
    await closeTestDb(ctx);
  }
});

// Menus, import et suppression.

test('Les menus peuvent être importés, copiés et supprimés s’ils ne sont pas réservés', async () => {
  const ctx = await createTestDb();
  try {
    const adapter = menuAdapter.getAdapter();
    const csv = [
      'date;nom;categorie;actif',
      '2027-01-04;Lasagnes maison;PLAT;1',
      '2027-01-04;Jambon beurre;SANDWICH;1',
      '2027-01-06;Interdit mercredi;PLAT;1', // excluded Wednesday
    ].join('\n');

    const imported = await adapter.importFromCsv(csv);
    assert.equal(imported.ok, true);
    assert.equal(imported.inserted, 2);
    assert.equal(imported.errors.length, 1);

    const opts = await adapter.getOptionsForDate('2027-01-04');
    assert.equal(opts.length, 2);
    const plat = opts.find((o) => o.categorie === 'PLAT');
    const sw = opts.find((o) => o.categorie === 'SANDWICH');
    assert.ok(plat && sw);

    // Un plat déjà réservé ne peut pas être supprimé.
    const wInfo = calendar.weekAndJFromDateStr('2027-01-04');
    await run(
      ctx.db,
      `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas)
       VALUES (?, ?, 'u-1', 0, 0, ?, 'EN_ATTENTE', ?, ?)`,
      [wInfo.semaine, wInfo.j * 2, new Date().toISOString(), plat.id, plat.nom]
    );

    const blocked = await adapter.deleteOption(plat.id);
    assert.equal(blocked.deleted, false);
    assert.equal(blocked.reason, 'HAS_RESERVATIONS');
    assert.equal(blocked.impactedReservations, 1);

    // Un plat qui n'a pas été réservé peut être supprimé.
    const deleted = await adapter.deleteOption(sw.id);
    assert.equal(deleted.deleted, true);

    // Copie des menus de la semaine.
    const dup = await adapter.duplicateWeek('2027-01-04', '2027-01-11');
    assert.equal(dup.copied, 1);
  } finally {
    await closeTestDb(ctx);
  }
});

// Fermeture des services et calcul des repas.

test('La fermeture garde le résultat et ignore les demandes annulées', async () => {
  const ctx = await createTestDb();
  try {
    const adapter = menuAdapter.getAdapter();
    const dateStr = '2027-01-05'; // Tuesday
    const { semaine, j } = calendar.weekAndJFromDateStr(dateStr);

    const plat = (await adapter.saveOption({ date: dateStr, nom: 'Poulet curry', categorie: 'PLAT', actif: 1 })).option;
    const sw = (await adapter.saveOption({ date: dateStr, nom: 'Sandwich thon', categorie: 'SANDWICH', actif: 1 })).option;

    // Trois élèves ont des points différents et deux places sont disponibles.
    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('u1','Alice','MARTIN','alice.martin@stemariebeaucamps.fr','TA',0)");
    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('u2','Bob','DUPONT','bob.dupont@stemariebeaucamps.fr','TB',0)");
    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('u3','Chloé','BERNARD','chloe.bernard@stemariebeaucamps.fr','TC',0)");
    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('u4','David','LEROY','david.leroy@stemariebeaucamps.fr','TD',0)");

    await run(ctx.db, "INSERT INTO point_perso(uuid, name, value, date) VALUES ('u1','init',10,'2027-01-01')");
    await run(ctx.db, "INSERT INTO point_perso(uuid, name, value, date) VALUES ('u2','init',8,'2027-01-01')");
    await run(ctx.db, "INSERT INTO point_perso(uuid, name, value, date) VALUES ('u3','init',2,'2027-01-01')");
    await run(ctx.db, "INSERT INTO point_perso(uuid, name, value, date) VALUES ('u4','init',5,'2027-01-01')");

    // Deux places sont disponibles pour le premier service.
    await run(
      ctx.db,
      `INSERT INTO midi_info(semaine, creneau, cout, gratuit_prio, ouvert, perMin, places, prio_mode, bonus_avance, algo_auto, msg)
       VALUES (?, ?, 0, 0, 2, 75, 2, 0, 0, 0, '')`,
      [semaine, j * 2]
    );

    const submittedAt = '2027-01-04T09:00:00.000Z';
    // Les deux élèves avec le plus de points sont choisis.
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,?,'EN_ATTENTE',?,?)`, [semaine, j * 2, 'u1', submittedAt, plat.id, plat.nom]);
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,?,'EN_ATTENTE',?,?)`, [semaine, j * 2, 'u2', submittedAt, sw.id, sw.nom]);
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,?,'EN_ATTENTE',?,?)`, [semaine, j * 2, 'u3', submittedAt, plat.id, plat.nom]);
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,?,'ANNULEE',?,?)`, [semaine, j * 2, 'u4', submittedAt, sw.id, sw.nom]);

    // Ajoute une réservation pour le deuxième service.
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,?,'EN_ATTENTE',?,?)`, [semaine, j * 2 + 1, 'u4', submittedAt, sw.id, sw.nom]);

    // Avant la fermeture, les quatre demandes sont comptées.
    const prov = await closureService.computeTotalsForDate(ctx.db, dateStr);
    assert.equal(prov.state, 'PROVISOIRE');
    assert.equal(prov.totalGeneral, 4);

    // Ferme le premier service.
    const first = await closureService.closeDay(ctx.db, dateStr, { triggerType: 'AUTO', notify: false });
    assert.equal(first.results[0].alreadyClosed, false);
    assert.equal(first.totals.state, 'DEFINITIF');
    assert.equal(first.totals.totalGeneral, 3); // u1 (plat) + u2 (sw) + u4@12h (sw)
    assert.equal(first.totals.sousTotalPlats, 1);
    assert.equal(first.totals.sousTotalSandwichs, 2);
    assert.equal(first.totals.details.s11, 2);
    assert.equal(first.totals.details.s12, 1);

    // Vérifie les résultats enregistrés.
    const statuses = await all(ctx.db, 'SELECT uuid, creneau, statut FROM midi_list WHERE semaine=? ORDER BY creneau, uuid', [semaine]);
    const map = new Map(statuses.map((r) => [`${r.uuid}@${r.creneau}`, r.statut]));
    assert.equal(map.get(`u1@${j * 2}`), 'SELECTIONNEE');
    assert.equal(map.get(`u2@${j * 2}`), 'SELECTIONNEE');
    assert.equal(map.get(`u3@${j * 2}`), 'NON_SELECTIONNEE');
    assert.equal(map.get(`u4@${j * 2}`), 'ANNULEE');
    assert.equal(map.get(`u4@${j * 2 + 1}`), 'SELECTIONNEE');

    // Une deuxième fermeture ne change pas le résultat.
    const second = await closureService.closeDay(ctx.db, dateStr, { triggerType: 'MANUAL', notify: false });
    assert.equal(second.results[0].alreadyClosed, true);
    assert.equal(second.results[1].alreadyClosed, true);
    assert.equal(second.totals.totalGeneral, 3);
  } finally {
    await closeTestDb(ctx);
  }
});

// Accès à la page de restauration.

test('Le lien restauration peut être désactivé et ne montre pas les informations des élèves', async () => {
  const ctx = await createTestDb();
  cateringAccess.requestLimiter.reset();
  cateringAccess.failureLimiter.reset();
  try {
    const adapter = menuAdapter.getAdapter();
    const dateStr = '2027-01-07'; // Thursday
    const { semaine, j } = calendar.weekAndJFromDateStr(dateStr);
    const plat = (await adapter.saveOption({ date: dateStr, nom: 'Hachis parmentier', categorie: 'PLAT', actif: 1 })).option;

    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('secret-uuid-999','Jean','SECRETNAME','jean.secretname@stemariebeaucamps.fr','TA',0)");
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,1,?,'SELECTIONNEE',?,?)`, [semaine, j * 2, 'secret-uuid-999', '2027-01-05T10:00:00Z', plat.id, plat.nom]);
    await closureService.closeDay(ctx.db, dateStr, { triggerType: 'AUTO', notify: false });

    const created = await cateringAccess.createToken(ctx.db, { label: 'Cuisine Test', createdBy: 'admin@stemariebeaucamps.fr' });
    assert.ok(created.token.length >= 32);

    // Le lien complet n'est pas gardé dans la base.
    const stored = await get(ctx.db, 'SELECT * FROM restauration_tokens WHERE id=?', [created.id]);
    assert.notEqual(stored.token_hash, created.token);
    assert.equal(stored.token_hash, cateringAccess.hashToken(created.token));

    // Affiche les totaux.
    const resTotals = makeMockRes();
    const handled1 = await cateringAccess.handleHttpRequest(
      ctx.db,
      { method: 'GET', url: `/api/restauration/${created.token}/totals?date=${dateStr}`, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      resTotals
    );
    assert.equal(handled1, true);
    assert.equal(resTotals.statusCode, 200);
    assert.equal(resTotals.headers['X-Robots-Tag'], 'noindex, nofollow');
    assert.match(resTotals.headers['Cache-Control'], /no-store/);

    // Les informations des élèves ne sont pas affichées.
    const bodyLower = resTotals.body.toLowerCase();
    for (const forbidden of ['secret-uuid-999', 'secretname', 'jean.secretname', '@stemariebeaucamps.fr', 'first_name', 'last_name', 'email', 'userid', 'uuid', 'code_barre']) {
      assert.equal(bodyLower.includes(forbidden), false, `Information privée trouvée dans le JSON : ${forbidden}`);
    }
    const json = JSON.parse(resTotals.body);
    assert.equal(json.state, 'DEFINITIF');
    assert.equal(json.totalGeneral, 1);

    // Télécharge les totaux en fichier CSV.
    const resCsv = makeMockRes();
    await cateringAccess.handleHttpRequest(
      ctx.db,
      { method: 'GET', url: `/api/restauration/${created.token}/export?date=${dateStr}`, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      resCsv
    );
    assert.equal(resCsv.statusCode, 200);
    assert.ok(resCsv.body.startsWith('\uFEFF'), 'Le CSV doit contenir un BOM UTF-8');
    assert.match(resCsv.headers['Content-Disposition'], /totaux_repas_2027-01-07_definitif\.csv/);
    assert.equal(resCsv.body.includes(';'), true);
    for (const forbidden of ['secret-uuid-999', 'secretname', 'jean.secretname', '@stemariebeaucamps.fr']) {
      assert.equal(resCsv.body.toLowerCase().includes(forbidden), false, `Information privée trouvée dans le CSV : ${forbidden}`);
    }

    // Le lien restauration ne donne pas accès aux autres pages.
    const resOther = makeMockRes();
    const handledOther = await cateringAccess.handleHttpRequest(
      ctx.db,
      { method: 'GET', url: `/database.db?token=${created.token}`, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      resOther
    );
    assert.equal(handledOther, true);
    assert.equal(resOther.statusCode, 403);

    const resHeaderOther = makeMockRes();
    const handledHeaderOther = await cateringAccess.handleHttpRequest(
      ctx.db,
      { method: 'GET', url: '/admin/midi', headers: { authorization: `Bearer ${created.token}` }, socket: { remoteAddress: '127.0.0.1' } },
      resHeaderOther
    );
    assert.equal(handledHeaderOther, true);
    assert.equal(resHeaderOther.statusCode, 403);

    // Un lien invalide est refusé.
    const resInvalid = makeMockRes();
    await cateringAccess.handleHttpRequest(
      ctx.db,
      { method: 'GET', url: `/api/restauration/invalid_token_1234567890123456789012/totals`, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      resInvalid
    );
    assert.equal(resInvalid.statusCode, 401);

    // Un lien désactivé est refusé.
    await cateringAccess.revokeToken(ctx.db, { id: created.id, actor: 'admin@stemariebeaucamps.fr' });
    const resRevoked = makeMockRes();
    await cateringAccess.handleHttpRequest(
      ctx.db,
      { method: 'GET', url: `/api/restauration/${created.token}/totals?date=${dateStr}`, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      resRevoked
    );
    assert.equal(resRevoked.statusCode, 403);
  } finally {
    await closeTestDb(ctx);
  }
});

test('Les anciens menus et réservations sont conservés', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smb-mig-test-'));
  const dbPath = path.join(dir, 'legacy.db');
  const db = new sqlite3.Database(dbPath);
  try {
    await run(db, 'CREATE TABLE midi_carte(date text, id text, type text, nom text, ordre int2)');
    await run(db, 'CREATE TABLE midi_repas(date text, type text, nom text)');
    await run(db, 'CREATE TABLE midi_menu(semaine int2, menu text)');
    await run(db, 'CREATE TABLE midi_list(semaine int2, creneau int2, uuid uuid, scan boolean, DorI boolean, sandwich int2, date Date)');
    await run(db, "INSERT INTO midi_carte VALUES ('2026-12-15','abc123','plat','Lasagnes bolognaise',0)");
    await run(db, "INSERT INTO midi_repas VALUES ('2027-01-12','sandwich','Jambon beurre')");
    await run(db, "INSERT INTO midi_list VALUES (15,0,'u1',0,1,0,'2026-12-10')");

    await initDB(db);

    const migrated = await all(db, 'SELECT id, date, nom, categorie FROM menu_options ORDER BY date');
    assert.equal(migrated.length, 2);
    assert.equal(migrated[0].nom, 'Lasagnes bolognaise');
    assert.equal(migrated[0].categorie, 'PLAT');
    assert.equal(migrated[1].nom, 'Jambon beurre');
    assert.equal(migrated[1].categorie, 'SANDWICH');

    const row = await get(db, 'SELECT statut, DorI, sandwich FROM midi_list WHERE uuid=?', ['u1']);
    assert.equal(row.statut, 'SELECTIONNEE');
    assert.equal(row.DorI, 1);
    assert.equal(row.sandwich, 0); // L'ancienne valeur est conservée.
  } finally {
    await new Promise((res) => db.close(res));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Les groupes d’amis sont gardés et les anciens services sont fermés', async () => {
  const ctx = await createTestDb();
  try {
    const adapter = menuAdapter.getAdapter();
    const dateStr = '2027-01-04'; // Le lundi ferme le vendredi précédent à 15 h.
    const { semaine, j } = calendar.weekAndJFromDateStr(dateStr);
    const plat = (await adapter.saveOption({ date: dateStr, nom: 'Couscous', categorie: 'PLAT', actif: 1 })).option;

    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('a1','A','ONE','a1@stemariebeaucamps.fr','TA',0)");
    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('a2','A','TWO','a2@stemariebeaucamps.fr','TA',0)");
    await run(ctx.db, "INSERT INTO users(uuid, first_name, last_name, email, classe, admin) VALUES ('a3','A','THREE','a3@stemariebeaucamps.fr','TA',0)");
    await run(ctx.db, "INSERT INTO point_perso(uuid, name, value, date) VALUES ('a1','init',10,'2027-01-01')");
    await run(ctx.db, "INSERT INTO point_perso(uuid, name, value, date) VALUES ('a2','init',10,'2027-01-01')");
    await run(ctx.db, "INSERT INTO point_perso(uuid, name, value, date) VALUES ('a3','init',5,'2027-01-01')");

    // Deux amis ne peuvent pas être séparés s'il reste une seule place.
    await run(
      ctx.db,
      `INSERT INTO midi_info(semaine, creneau, cout, gratuit_prio, ouvert, perMin, places, prio_mode, bonus_avance, algo_auto, msg)
       VALUES (?, ?, 0, 0, 2, 75, 1, 0, 0, 0, '')`,
      [semaine, j * 2]
    );
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,'2026-12-30T10:00:00Z','EN_ATTENTE',?,?)`, [semaine, j * 2, 'a1', plat.id, plat.nom]);
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,'2026-12-30T10:00:00Z','EN_ATTENTE',?,?)`, [semaine, j * 2, 'a2', plat.id, plat.nom]);
    await run(ctx.db, `INSERT INTO midi_list(semaine, creneau, uuid, scan, DorI, date, statut, menu_option_id, repas) VALUES (?,?,?,0,0,'2026-12-30T10:00:00Z','EN_ATTENTE',?,?)`, [semaine, j * 2, 'a3', plat.id, plat.nom]);
    await run(ctx.db, `INSERT INTO midi_amis(semaine, creneau, uuid, amis) VALUES (?, ?, 'a1', 'a2')`, [semaine, j * 2]);
    await run(ctx.db, `INSERT INTO midi_amis(semaine, creneau, uuid, amis) VALUES (?, ?, 'a2', 'a1')`, [semaine, j * 2]);

    // Vérifie que le service est fermé après 15 h.
    const processed = await closureService.runScheduledClosures(ctx.db, {
      now: new Date(2027, 0, 1, 15, 5),
      triggerType: 'CATCHUP',
      notify: false,
    });
    assert.ok(processed.some((p) => p.date === dateStr && p.creneau === j * 2));

    const rows = await all(ctx.db, 'SELECT uuid, statut FROM midi_list WHERE semaine=? AND creneau=?', [semaine, j * 2]);
    const stMap = new Map(rows.map((r) => [r.uuid, r.statut]));
    assert.equal(stMap.get('a1'), 'NON_SELECTIONNEE');
    assert.equal(stMap.get('a2'), 'NON_SELECTIONNEE');
    assert.equal(stMap.get('a3'), 'SELECTIONNEE');
  } finally {
    await closeTestDb(ctx);
  }
});
