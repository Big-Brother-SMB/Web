// Gère les plats et sandwichs proposés chaque jour.
const crypto = require('crypto');
const { run, get, all, withTransaction } = require('./dbHelpers.js');
const calendar = require('./calendar.js');

const VALID_CATEGORIES = new Set(['PLAT', 'SANDWICH']);

function normalizeCategory(raw) {
  const val = String(raw || '').trim().toUpperCase();
  if (val === 'PLAT' || val === 'PLATS') return 'PLAT';
  if (val === 'SANDWICH' || val === 'SANDWICHS' || val === 'SANDWICHES') return 'SANDWICH';
  throw new Error(`Catégorie invalide : "${raw}" (attendu PLAT ou SANDWICH)`);
}

function normalizeActive(raw) {
  if (raw === undefined || raw === null || raw === '') return true;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const s = String(raw).trim().toLowerCase();
  if (['1', 'true', 'oui', 'yes', 'actif', 'active'].includes(s)) return true;
  if (['0', 'false', 'non', 'no', 'inactif', 'inactive'].includes(s)) return false;
  throw new Error(`Valeur "actif" invalide : "${raw}"`);
}

function normalizeOption(row) {
  return {
    id: String(row.id),
    date: String(row.date),
    nom: String(row.nom).trim(),
    categorie: normalizeCategory(row.categorie),
    actif: Boolean(Number(row.actif)),
    ordre: Number(row.ordre) || 0,
  };
}

function newOptionId() {
  return crypto.randomBytes(8).toString('hex');
}

function parseCsvLine(line, delimiter = ';') {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

// Lit un fichier CSV avec les colonnes date, nom, catégorie et actif.
function parseMenuCsv(csvText) {
  const clean = String(csvText || '').replace(/^\uFEFF/, '').trim();
  if (!clean) {
    return { options: [], errors: ['Le fichier CSV est vide.'] };
  }
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { options: [], errors: ['Le CSV doit contenir un en-tête et au moins une ligne de données.'] };
  }

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headers = parseCsvLine(lines[0], delimiter).map((h) => h.toLowerCase());
  const idxDate = headers.indexOf('date');
  const idxNom = headers.indexOf('nom');
  const idxCat = headers.findIndex((h) => h === 'categorie' || h === 'catégorie' || h === 'type');
  const idxActif = headers.indexOf('actif');
  const idxOrdre = headers.indexOf('ordre');
  const idxId = headers.indexOf('id');

  if (idxDate === -1 || idxNom === -1 || idxCat === -1) {
    return {
      options: [],
      errors: ['Colonnes obligatoires manquantes : date;nom;categorie (optionnelles : actif;ordre;id).'],
    };
  }

  const options = [];
  const errors = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    const lineNum = i + 1;
    try {
      const date = cols[idxDate];
      calendar.parseYMD(date);
      if (!calendar.isValidMealDay(date)) {
        errors.push(`Ligne ${lineNum} : ${date} n'est pas un jour de repas (lundi, mardi, jeudi ou vendredi uniquement).`);
        continue;
      }
      const nom = (cols[idxNom] || '').trim();
      if (!nom) {
        errors.push(`Ligne ${lineNum} : nom vide.`);
        continue;
      }
      const categorie = normalizeCategory(cols[idxCat]);
      const actif = idxActif === -1 ? true : normalizeActive(cols[idxActif]);
      const ordre = idxOrdre === -1 || cols[idxOrdre] === '' ? options.length : parseInt(cols[idxOrdre], 10) || 0;
      const id = idxId !== -1 && cols[idxId] ? cols[idxId] : null;
      options.push({ id, date, nom, categorie, actif, ordre });
    } catch (err) {
      errors.push(`Ligne ${lineNum} : ${err.message}`);
    }
  }

  return { options, errors };
}

function getCsvTemplate() {
  const bom = '\uFEFF';
  const rows = [
    ['date', 'nom', 'categorie', 'actif'],
    ['2027-01-04', 'Poulet rôti purée', 'PLAT', '1'],
    ['2027-01-04', 'Jambon beurre', 'SANDWICH', '1'],
    ['2027-01-04', 'Poulet crudités', 'SANDWICH', '1'],
    ['2027-01-04', 'Végétarien', 'SANDWICH', '1'],
  ];
  return bom + rows.map((r) => r.join(';')).join('\r\n') + '\r\n';
}

class SqliteMenuAdapter {
  constructor(db) {
    this.db = db;
  }

  async getOptionsForDate(date, { activeOnly = false } = {}) {
    const sql = activeOnly
      ? 'SELECT * FROM menu_options WHERE date=? AND actif=1 ORDER BY categorie ASC, ordre ASC, nom ASC'
      : 'SELECT * FROM menu_options WHERE date=? ORDER BY categorie ASC, ordre ASC, nom ASC';
    const rows = await all(this.db, sql, [date]);
    return rows.map(normalizeOption);
  }

  async getOptionsForRange(startDate, endDate, { activeOnly = false } = {}) {
    const sql = activeOnly
      ? 'SELECT * FROM menu_options WHERE date >= ? AND date <= ? AND actif=1 ORDER BY date ASC, categorie ASC, ordre ASC, nom ASC'
      : 'SELECT * FROM menu_options WHERE date >= ? AND date <= ? ORDER BY date ASC, categorie ASC, ordre ASC, nom ASC';
    const rows = await all(this.db, sql, [startDate, endDate]);
    return rows.map(normalizeOption);
  }

  async getOptionById(id) {
    const row = await get(this.db, 'SELECT * FROM menu_options WHERE id=?', [id]);
    return row ? normalizeOption(row) : null;
  }

  async countActiveReservationsForOption(optionId) {
    const row = await get(
      this.db,
      `SELECT COUNT(*) AS cnt FROM midi_list
       WHERE menu_option_id=? AND (statut IS NULL OR statut IN ('EN_ATTENTE', 'SELECTIONNEE'))`,
      [optionId]
    );
    return row ? Number(row.cnt) : 0;
  }

  async saveOption(input) {
    calendar.parseYMD(input.date);
    if (!calendar.isValidMealDay(input.date)) {
      throw new Error(`Jour non ouvré pour les repas : ${input.date} (mercredi et week-end exclus).`);
    }
    const nom = String(input.nom || '').trim();
    if (!nom) throw new Error('Le nom du plat/sandwich est obligatoire.');
    const categorie = normalizeCategory(input.categorie);
    const actif = input.actif === undefined ? 1 : normalizeActive(input.actif) ? 1 : 0;
    const ordre = Number.isFinite(Number(input.ordre)) ? Number(input.ordre) : 0;
    const id = input.id ? String(input.id).trim() : newOptionId();
    const nowIso = new Date().toISOString();

    const existing = await get(this.db, 'SELECT * FROM menu_options WHERE id=?', [id]);
    let impactedCount = 0;
    if (existing) {
      if (existing.nom !== nom || existing.categorie !== categorie || Number(existing.actif) !== actif) {
        impactedCount = await this.countActiveReservationsForOption(id);
      }
      await run(
        this.db,
        `UPDATE menu_options
         SET date=?, nom=?, categorie=?, actif=?, ordre=?, updated_at=?
         WHERE id=?`,
        [input.date, nom, categorie, actif, ordre, nowIso, id]
      );
      // Met aussi à jour le nom affiché aux élèves.
      if (existing.nom !== nom) {
        await run(
          this.db,
          `UPDATE midi_list SET repas=? WHERE menu_option_id=? AND statut='EN_ATTENTE'`,
          [nom, id]
        );
      }
    } else {
      await run(
        this.db,
        `INSERT INTO menu_options(id, date, nom, categorie, actif, ordre, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, input.date, nom, categorie, actif, ordre, nowIso]
      );
    }

    return {
      option: normalizeOption({ id, date: input.date, nom, categorie, actif, ordre }),
      impactedReservations: impactedCount,
    };
  }

  // Empêche de supprimer un choix déjà réservé.
  async deleteOption(optionId) {
    const existing = await get(this.db, 'SELECT * FROM menu_options WHERE id=?', [optionId]);
    if (!existing) {
      return { deleted: false, reason: 'NOT_FOUND', impactedReservations: 0 };
    }
    const impacted = await this.countActiveReservationsForOption(optionId);
    if (impacted > 0) {
      return {
        deleted: false,
        reason: 'HAS_RESERVATIONS',
        impactedReservations: impacted,
        message: `Suppression bloquée : ${impacted} réservation(s) active(s) utilisent cette option. Désactivez-la plutôt.`,
      };
    }
    await run(this.db, 'DELETE FROM menu_options WHERE id=?', [optionId]);
    return { deleted: true, impactedReservations: 0 };
  }

  async duplicateDay(sourceDate, targetDate, { replaceInactive = false } = {}) {
    calendar.parseYMD(sourceDate);
    calendar.parseYMD(targetDate);
    if (!calendar.isValidMealDay(targetDate)) {
      throw new Error(`La date cible ${targetDate} n'est pas un jour de repas valide.`);
    }
    const sourceOpts = await this.getOptionsForDate(sourceDate, { activeOnly: !replaceInactive });
    if (sourceOpts.length === 0) {
      return { copied: 0 };
    }
    let copied = 0;
    await withTransaction(this.db, async () => {
      const nowIso = new Date().toISOString();
      for (const opt of sourceOpts) {
        const dup = await get(
          this.db,
          'SELECT id FROM menu_options WHERE date=? AND categorie=? AND LOWER(nom)=LOWER(?)',
          [targetDate, opt.categorie, opt.nom]
        );
        if (!dup) {
          await run(
            this.db,
            `INSERT INTO menu_options(id, date, nom, categorie, actif, ordre, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [newOptionId(), targetDate, opt.nom, opt.categorie, opt.actif ? 1 : 0, opt.ordre, nowIso]
          );
          copied++;
        }
      }
    });
    return { copied };
  }

  async duplicateWeek(sourceMonday, targetMonday) {
    const srcDays = calendar.getWeekMealDatesFromMonday(sourceMonday);
    const dstDays = calendar.getWeekMealDatesFromMonday(targetMonday);
    let totalCopied = 0;
    for (let i = 0; i < 4; i++) {
      const res = await this.duplicateDay(srcDays[i], dstDays[i]);
      totalCopied += res.copied;
    }
    return { copied: totalCopied };
  }

  async importOptions(options) {
    let inserted = 0;
    let updated = 0;
    const warnings = [];
    const nowIso = new Date().toISOString();

    await withTransaction(this.db, async () => {
      for (const raw of options) {
        if (!VALID_CATEGORIES.has(raw.categorie) || !calendar.isValidMealDay(raw.date)) continue;
        const existing = raw.id
          ? await get(this.db, 'SELECT * FROM menu_options WHERE id=?', [raw.id])
          : await get(
              this.db,
              'SELECT * FROM menu_options WHERE date=? AND categorie=? AND LOWER(nom)=LOWER(?)',
              [raw.date, raw.categorie, raw.nom]
            );

        if (existing) {
          const impacted = await this.countActiveReservationsForOption(existing.id);
          await run(
            this.db,
            'UPDATE menu_options SET nom=?, categorie=?, actif=?, ordre=?, updated_at=? WHERE id=?',
            [raw.nom, raw.categorie, raw.actif ? 1 : 0, raw.ordre || 0, nowIso, existing.id]
          );
          if (impacted > 0) {
            warnings.push(`${raw.date} - ${raw.nom} : ${impacted} réservation(s) existante(s) impactée(s).`);
          }
          updated++;
        } else {
          await run(
            this.db,
            `INSERT INTO menu_options(id, date, nom, categorie, actif, ordre, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [raw.id || newOptionId(), raw.date, raw.nom, raw.categorie, raw.actif ? 1 : 0, raw.ordre || 0, nowIso]
          );
          inserted++;
        }
      }
    });

    return { inserted, updated, warnings };
  }

  async importFromCsv(csvText) {
    const parsed = parseMenuCsv(csvText);
    if (parsed.errors.length > 0 && parsed.options.length === 0) {
      return { ok: false, inserted: 0, updated: 0, errors: parsed.errors, warnings: [] };
    }
    const result = await this.importOptions(parsed.options);
    return { ok: true, ...result, errors: parsed.errors };
  }
}

let activeAdapter = null;

function setDB(db) {
  activeAdapter = new SqliteMenuAdapter(db);
  return activeAdapter;
}

function setAdapter(adapter) {
  activeAdapter = adapter;
}

function getAdapter() {
  if (!activeAdapter) {
    throw new Error('MenuAdapter non initialisé : appelez setDB(db) ou setAdapter(adapter).');
  }
  return activeAdapter;
}

module.exports = {
  SqliteMenuAdapter,
  setDB,
  setAdapter,
  getAdapter,
  normalizeCategory,
  normalizeActive,
  normalizeOption,
  parseMenuCsv,
  getCsvTemplate,
};
