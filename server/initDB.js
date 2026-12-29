const crypto = require('crypto');
const { run, get, all } = require('./midi/dbHelpers.js');

async function ensureColumn(db, tableName, columnName, definitionSql) {
  const cols = await all(db, `PRAGMA table_info(${tableName})`);
  const exists = cols.some((c) => c.name === columnName);
  if (!exists) {
    await run(db, `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definitionSql}`);
  }
}

async function tableExists(db, tableName) {
  const row = await get(
    db,
    "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
    [tableName]
  );
  return Boolean(row);
}

function normalizeLegacyCategorie(type) {
  const t = String(type || '').trim().toUpperCase();
  return t === 'SANDWICH' ? 'SANDWICH' : 'PLAT';
}

function stableOptionId(date, categorie, nom) {
  return crypto
    .createHash('sha256')
    .update(`${date}|${categorie}|${nom}`)
    .digest('hex')
    .slice(0, 16);
}

async function migrateMidiSchema(db) {
  // Garde les anciennes réservations et ajoute les nouvelles colonnes.
  await ensureColumn(db, 'midi_list', 'statut', 'text');
  await ensureColumn(db, 'midi_list', 'menu_option_id', 'text');
  await ensureColumn(db, 'midi_list', 'meal_choice', 'text');
  await ensureColumn(db, 'midi_list', 'repas', 'text');
  await ensureColumn(db, 'midi_list', 'updated_at', 'text');

  // Liste des plats et sandwichs proposés chaque jour.
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS menu_options (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      nom TEXT NOT NULL,
      categorie TEXT NOT NULL CHECK(categorie IN ('PLAT', 'SANDWICH')),
      actif INTEGER NOT NULL DEFAULT 1,
      ordre INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    )`
  );
  await run(db, 'CREATE INDEX IF NOT EXISTS idx_menu_options_date ON menu_options(date, actif, ordre)');

  // Jours fériés et autres jours fermés.
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS midi_fermetures (
      date TEXT PRIMARY KEY,
      motif TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    )`
  );

  // État des réservations et totaux de chaque service.
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS midi_clotures (
      date TEXT NOT NULL,
      creneau INTEGER NOT NULL,
      semaine INTEGER NOT NULL,
      statut TEXT NOT NULL,
      closed_at TEXT,
      trigger_type TEXT,
      total_demandes INTEGER NOT NULL DEFAULT 0,
      total_selectionnes INTEGER NOT NULL DEFAULT 0,
      total_non_selectionnes INTEGER NOT NULL DEFAULT 0,
      totals_json TEXT,
      error_msg TEXT,
      PRIMARY KEY(date, creneau)
    )`
  );

  // Historique des fermetures.
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS midi_cloture_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      creneau INTEGER NOT NULL,
      trigger_type TEXT NOT NULL,
      status TEXT NOT NULL,
      total_demandes INTEGER NOT NULL DEFAULT 0,
      total_selectionnes INTEGER NOT NULL DEFAULT 0,
      total_non_selectionnes INTEGER NOT NULL DEFAULT 0,
      error_msg TEXT,
      executed_at TEXT NOT NULL
    )`
  );

  // Liens d'accès à la page de restauration.
  await run(
    db,
    `CREATE TABLE IF NOT EXISTS restauration_tokens (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL,
      revoked_at TEXT,
      last_used_at TEXT
    )`
  );

  // Accélère la recherche des menus et des réservations.
  await run(
    db,
    'CREATE INDEX IF NOT EXISTS idx_midi_list_slot ON midi_list(semaine, creneau, statut)'
  );
  await run(
    db,
    'CREATE INDEX IF NOT EXISTS idx_midi_list_option ON midi_list(menu_option_id)'
  );

  // Complète le statut des anciennes réservations sans changer leur contenu.
  await run(
    db,
    `UPDATE midi_list
     SET statut = CASE WHEN DorI = 1 THEN 'SELECTIONNEE' ELSE 'EN_ATTENTE' END
     WHERE statut IS NULL OR statut = ''`
  );

  // Recopie les anciens menus dans la nouvelle liste, sans effacer l'historique.
  const nowIso = new Date().toISOString();
  if (await tableExists(db, 'midi_carte')) {
    const legacyCarte = await all(db, 'SELECT date, id, type, nom, ordre FROM midi_carte');
    for (const row of legacyCarte) {
      if (!row.date || !row.nom) continue;
      const cat = normalizeLegacyCategorie(row.type);
      const id = row.id ? String(row.id) : stableOptionId(row.date, cat, row.nom);
      await run(
        db,
        `INSERT OR IGNORE INTO menu_options(id, date, nom, categorie, actif, ordre, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
        [id, row.date, String(row.nom).trim(), cat, Number(row.ordre) || 0, nowIso]
      );
    }
  }

  if (await tableExists(db, 'midi_repas')) {
    const legacyRepas = await all(db, 'SELECT date, type, nom FROM midi_repas');
    for (let i = 0; i < legacyRepas.length; i++) {
      const row = legacyRepas[i];
      if (!row.date || !row.nom) continue;
      const cat = normalizeLegacyCategorie(row.type);
      const nom = String(row.nom).trim();
      const existing = await get(
        db,
        'SELECT id FROM menu_options WHERE date=? AND UPPER(categorie)=? AND LOWER(nom)=LOWER(?)',
        [row.date, cat, nom]
      );
      if (!existing) {
        const id = stableOptionId(row.date, cat, nom);
        await run(
          db,
          `INSERT OR IGNORE INTO menu_options(id, date, nom, categorie, actif, ordre, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
          [id, row.date, nom, cat, i, nowIso]
        );
      }
    }
  }
}

function initDB(db) {
  const ready = new Promise((resolve, reject) => {
    db.serialize(async () => {
      try {
        // Garde les données en sécurité sans trop ralentir la base.
        await run(db, 'PRAGMA synchronous = NORMAL');

        await run(db, 'CREATE TABLE IF NOT EXISTS var(key text, value text)');

        // Prêts
        await run(db, 'CREATE TABLE IF NOT EXISTS emprunt(objet text,uuid UUID,debut DATE,fin DATE,commentaire text)');
        await run(db, 'CREATE TABLE IF NOT EXISTS catalogue(code CHAR(5) PRIMARY KEY, nom text)');

        // Élèves, amis, groupes et liens
        await run(db, 'CREATE TABLE IF NOT EXISTS users(uuid UUID, first_name text, last_name text, email text, code_barre CHAR[5], classe text, tuto boolean,admin boolean,picture text,birthday int2,birthmonth int2,verify boolean)');
        await run(db, 'CREATE TABLE IF NOT EXISTS achievement(uuid UUID,gold bool,anniversaire bool,troll bool,zelda bool,carnaval bool)');
        await run(db, 'CREATE TABLE IF NOT EXISTS admin_permission(uuid UUID, groupe_permission int2, pass int2, foyer_repas int2, foyer_perm int2, banderole int2, user_editor int2, messagerie int2, cookie int2, admin_only int2, localisation int2, CDI int2, Aumônerie int2, DOC int2, Audio int2, Tutorat int2, City_stade int2, Bien_être int2)');
        await run(db, 'CREATE TABLE IF NOT EXISTS amis(uuid uuid,ami uuid,procuration boolean)');
        await run(db, 'CREATE TABLE IF NOT EXISTS user_groups(uuid uuid,group2 text)');
        await run(db, 'CREATE TABLE IF NOT EXISTS token(token text,uuid UUID,creation text,last_use text)');
        await run(db, 'CREATE TABLE IF NOT EXISTS users_notification_subscription(subscription_id UUID, uuid UUID, endpoint text, p256dh text, auth text, creation text, last_use text)');

        // Permissions
        await run(db, 'CREATE TABLE IF NOT EXISTS perm_info(semaine int2,day int2,creneau int2,ouvert int2)');
        await run(db, 'CREATE TABLE IF NOT EXISTS perm_list(semaine int2,day int2,creneau int2,uuid uuid,group2 text,nb int2,DorI boolean)');

        // Repas
        await run(db, 'CREATE TABLE IF NOT EXISTS midi_info(semaine int2,creneau int2,cout float4,gratuit_prio boolean,ouvert int2,perMin int2,places int2,prio_mode int2,nbSandwich int2,nbSandwich_vege int2,mode_sandwich int2,bonus_avance float4,algo_auto int2,msg text)');
        // Conserve les anciens menus hebdomadaires en base.
        await run(db, 'CREATE TABLE IF NOT EXISTS midi_menu(semaine int2,self text,menu text)');
        await run(db, 'CREATE TABLE IF NOT EXISTS midi_list(semaine int2,creneau int2,uuid uuid,scan boolean,DorI boolean,sandwich int2,date Date,meal_choice text,repas text,statut text,menu_option_id text,updated_at text)');
        await run(db, 'CREATE TABLE IF NOT EXISTS midi_prio(semaine int2,creneau int2,group2 text)');
        await run(db, 'CREATE TABLE IF NOT EXISTS midi_groups(group2 text, creneau int2, date_debut Date, date_fin Date DEFAULT (NULL))');
        await run(db, 'CREATE TABLE IF NOT EXISTS midi_amis(semaine int2,creneau int2,uuid uuid,amis uuid)');

        // Votes sur les menus
        // Conserve la table historique pour la suppression des données utilisateur.
        await run(db, 'CREATE TABLE IF NOT EXISTS sondage_menu(uuid uuid,semaine int2,menu int2,note int2)');

        // Points
        await run(db, 'CREATE TABLE IF NOT EXISTS point_global(name text,value float4,date Date)');
        await run(db, 'CREATE TABLE IF NOT EXISTS point_perso(uuid uuid,name value,value float4,date Date)');

        // Groupes et classes
        await run(db, 'CREATE TABLE IF NOT EXISTS classe_list(classe text,niveau int2)');
        await run(db, 'CREATE TABLE IF NOT EXISTS group_list(group2 text)');

        // Cookies et bannissements
        await run(db, 'CREATE TABLE IF NOT EXISTS ticket_cookie(id uuid,uuid uuid,date Date,justificatif text)');
        await run(db, 'CREATE TABLE IF NOT EXISTS subscription_cookie(id uuid,uuid uuid,debut Date,fin Date,justificatif text,period int2,cumulatif boolean,nbAdd int2,quantity int2,maj Date)');
        await run(db, 'CREATE TABLE IF NOT EXISTS ban(id uuid,uuid uuid,debut Date,fin Date,justificatif text)');

        // Publications
        await run(db, 'CREATE TABLE IF NOT EXISTS post(id uuid,from2 uuid,group2 text,title text,text text,date Date)');
        await run(db, 'CREATE TABLE IF NOT EXISTS post_lu(id uuid,user uuid)');
        await run(db, `
          CREATE TRIGGER IF NOT EXISTS delete_post_receipts AFTER DELETE ON post
          WHEN NOT EXISTS (SELECT 1 FROM post WHERE id = OLD.id)
          BEGIN
            DELETE FROM post_lu WHERE id = OLD.id;
          END
        `);

        // Lieux
        await run(db, 'CREATE TABLE IF NOT EXISTS lieu_info(lieu text,semaine int2,day int2,creneau int2,ouvert int2,msg text,title text,texte text,places int2)');
        await run(db, 'CREATE TABLE IF NOT EXISTS lieu_list(uuid uuid,lieu text,semaine int2,day int2,creneau int2,scan boolean)');

        // Met à jour les tables des repas si besoin.
        await migrateMidiSchema(db);
        resolve();
      } catch (err) {
        console.error('initDB error:', err);
        reject(err);
      }
    });
  });

  return ready;
}

module.exports = initDB;
module.exports.migrateMidiSchema = migrateMidiSchema;
