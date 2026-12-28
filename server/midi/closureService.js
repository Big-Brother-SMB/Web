// Ferme les réservations à 15 h et calcule les repas à préparer.
// La page de restauration ne reçoit aucune information sur les élèves.
const { run, get, all, withTransaction } = require('./dbHelpers.js');
const calendar = require('./calendar.js');
const UserSelect = require('../UserSelect.js');
const User = require('../User.js');

function inferCategoryFromLabel(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('sandwich')) return 'SANDWICH';
  return 'PLAT';
}

// Calcule le nombre de repas à préparer, sans afficher le nom des élèves.
async function computeTotalsForDate(db, dateStr) {
  calendar.parseYMD(dateStr);
  const info = calendar.weekAndJFromDateStr(dateStr);
  if (!info) {
    return {
      date: dateStr,
      dateLabel: calendar.formatFrenchDate(dateStr),
      state: 'EXCLU',
      validDay: false,
      closedAt: null,
      updatedAt: new Date().toISOString(),
      plats: [],
      sandwichs: [],
      sousTotalPlats: 0,
      sousTotalSandwichs: 0,
      totalGeneral: 0,
      details: { s11: 0, s12: 0 },
      slots: [],
    };
  }

  const { semaine, j } = info;
  const creneaux = [j * 2, j * 2 + 1];

  const closures = await all(
    db,
    'SELECT * FROM midi_clotures WHERE date=? AND creneau IN (?, ?)',
    [dateStr, creneaux[0], creneaux[1]]
  );
  const closureByCreneau = new Map();
  for (const c of closures) closureByCreneau.set(Number(c.creneau), c);

  const c0Closed = closureByCreneau.get(creneaux[0])?.statut === 'CLOTURE';
  const c1Closed = closureByCreneau.get(creneaux[1])?.statut === 'CLOTURE';
  const allClosed = c0Closed && c1Closed;

  const menuRows = await all(
    db,
    'SELECT id, nom, categorie, actif, ordre FROM menu_options WHERE date=? ORDER BY categorie ASC, ordre ASC, nom ASC',
    [dateStr]
  );
  const menuById = new Map();
  const buckets = new Map();

  for (const opt of menuRows) {
    menuById.set(opt.id, opt);
    // Affiche les choix encore proposés et ceux déjà réservés.
    if (Number(opt.actif) === 1) {
      buckets.set(opt.id, {
        id: opt.id,
        nom: opt.nom,
        categorie: opt.categorie,
        total: 0,
        detail: { s11: 0, s12: 0 },
        actif: true,
      });
    }
  }

  const reservations = await all(
    db,
    `SELECT creneau, DorI, statut, menu_option_id, repas, meal_choice
     FROM midi_list
     WHERE semaine=? AND creneau IN (?, ?)`,
    [semaine, creneaux[0], creneaux[1]]
  );

  let s11Count = 0;
  let s12Count = 0;

  for (const row of reservations) {
    const cr = Number(row.creneau);
    const isClosed = closureByCreneau.get(cr)?.statut === 'CLOTURE';
    const statut = row.statut || (row.DorI == 1 ? 'SELECTIONNEE' : 'EN_ATTENTE');

    if (statut === 'ANNULEE') continue;
    if (isClosed) {
      if (statut !== 'SELECTIONNEE') continue;
    } else {
      if (statut !== 'EN_ATTENTE' && statut !== 'SELECTIONNEE') continue;
    }

    const optId = row.menu_option_id || null;
    const opt = optId ? menuById.get(optId) : null;
    const serviceKey = cr === creneaux[0] ? 's11' : 's12';

    if (opt) {
      if (!buckets.has(opt.id)) {
        buckets.set(opt.id, {
          id: opt.id,
          nom: opt.nom,
          categorie: opt.categorie,
          total: 0,
          detail: { s11: 0, s12: 0 },
          actif: Boolean(Number(opt.actif)),
        });
      }
      const b = buckets.get(opt.id);
      b.total += 1;
      b.detail[serviceKey] += 1;
    } else {
      // Garde aussi les réservations faites avant le nouveau menu.
      const legacyLabel = String(row.repas || row.meal_choice || 'Choix non précisé').trim();
      const cat = inferCategoryFromLabel(legacyLabel);
      const fallbackKey = `legacy:${cat}:${legacyLabel.toLowerCase()}`;
      if (!buckets.has(fallbackKey)) {
        buckets.set(fallbackKey, {
          id: null,
          nom: legacyLabel,
          categorie: cat,
          total: 0,
          detail: { s11: 0, s12: 0 },
          actif: true,
        });
      }
      const b = buckets.get(fallbackKey);
      b.total += 1;
      b.detail[serviceKey] += 1;
    }

    if (serviceKey === 's11') s11Count += 1;
    else s12Count += 1;
  }

  const plats = [];
  const sandwichs = [];
  let sousTotalPlats = 0;
  let sousTotalSandwichs = 0;

  for (const item of buckets.values()) {
    const clean = {
      nom: item.nom,
      categorie: item.categorie,
      total: item.total,
      detail: { s11: item.detail.s11, s12: item.detail.s12 },
    };
    if (item.categorie === 'SANDWICH') {
      sandwichs.push(clean);
      sousTotalSandwichs += item.total;
    } else {
      plats.push(clean);
      sousTotalPlats += item.total;
    }
  }

  let closedAt = null;
  if (allClosed) {
    const t0 = closureByCreneau.get(creneaux[0])?.closed_at || '';
    const t1 = closureByCreneau.get(creneaux[1])?.closed_at || '';
    closedAt = t0 >= t1 ? t0 : t1;
  }

  const closedDates = await calendar.loadClosedDatesSet(db);
  const window = calendar.getSlotWindow(dateStr, closedDates);

  return {
    date: dateStr,
    dateLabel: calendar.formatFrenchDate(dateStr),
    validDay: true,
    fermeExceptionnel: closedDates.has(dateStr),
    state: allClosed ? 'DEFINITIF' : 'PROVISOIRE',
    closedAt,
    cutoffAt: window.closeAt,
    cutoffLabel: window.closeLabel,
    updatedAt: closedAt || new Date().toISOString(),
    plats,
    sandwichs,
    sousTotalPlats,
    sousTotalSandwichs,
    totalGeneral: sousTotalPlats + sousTotalSandwichs,
    details: { s11: s11Count, s12: s12Count },
    slots: [
      { label: '11h (10h55-11h54)', state: c0Closed ? 'DEFINITIF' : 'PROVISOIRE', total: s11Count },
      { label: '12h (11h55-13h07)', state: c1Closed ? 'DEFINITIF' : 'PROVISOIRE', total: s12Count },
    ],
  };
}

// Calcule les repas de la semaine.
async function computeTotalsForWeek(db, refDateStr) {
  const monday = calendar.getMondayOfDateStr(refDateStr);
  const mealDates = calendar.getWeekMealDatesFromMonday(monday);
  const days = [];
  for (const d of mealDates) {
    days.push(await computeTotalsForDate(db, d));
  }
  return {
    monday,
    days,
  };
}

async function computeSingleSlotAnonymousTotals(db, dateStr, semaine, creneau) {
  const menuRows = await all(
    db,
    'SELECT id, nom, categorie FROM menu_options WHERE date=?',
    [dateStr]
  );
  const menuById = new Map(menuRows.map((m) => [m.id, m]));
  const rows = await all(
    db,
    `SELECT menu_option_id, repas, meal_choice FROM midi_list
     WHERE semaine=? AND creneau=? AND statut='SELECTIONNEE'`,
    [semaine, creneau]
  );

  const counts = {};
  for (const r of rows) {
    const opt = r.menu_option_id ? menuById.get(r.menu_option_id) : null;
    const label = opt ? opt.nom : String(r.repas || r.meal_choice || 'Choix non précisé').trim();
    const cat = opt ? opt.categorie : inferCategoryFromLabel(label);
    const key = `${cat}::${label}`;
    if (!counts[key]) counts[key] = { categorie: cat, nom: label, total: 0 };
    counts[key].total += 1;
  }
  return Object.values(counts);
}

// Ferme un service et garde le résultat pour éviter de le recalculer.
async function closeSlot(db, { date, semaine, creneau, triggerType = 'AUTO', now = new Date(), notify = true }) {
  const executedAt = (now instanceof Date ? now : new Date(now)).toISOString();
  let notificationsToSend = [];

  try {
    const result = await withTransaction(db, async () => {
      // Vérifie si ce service est déjà fermé.
      const existing = await get(
        db,
        'SELECT * FROM midi_clotures WHERE date=? AND creneau=?',
        [date, creneau]
      );
      if (existing && existing.statut === 'CLOTURE') {
        return {
          alreadyClosed: true,
          date,
          creneau,
          semaine,
          closedAt: existing.closed_at,
          totalDemandes: existing.total_demandes,
          totalSelectionnes: existing.total_selectionnes,
          totalNonSelectionnes: existing.total_non_selectionnes,
        };
      }

      // Choisit les élèves qui auront une place.
      const selection = await UserSelect.computeSelection(semaine, creneau, {
        ISM: false,
        mealDateStr: date,
      });

      // Enregistre le résultat des demandes.
      for (const uuid of selection.selectedUuids) {
        await run(
          db,
          `UPDATE midi_list
           SET DorI=1, statut='SELECTIONNEE', updated_at=?
           WHERE semaine=? AND creneau=? AND uuid=? AND (statut IS NULL OR statut != 'ANNULEE')`,
          [executedAt, semaine, creneau, uuid]
        );
      }
      for (const uuid of selection.notSelectedUuids) {
        await run(
          db,
          `UPDATE midi_list
           SET DorI=0, statut='NON_SELECTIONNEE', updated_at=?
           WHERE semaine=? AND creneau=? AND uuid=? AND (statut IS NULL OR statut != 'ANNULEE')`,
          [executedAt, semaine, creneau, uuid]
        );
      }

      // Marque le service comme fermé.
      await run(
        db,
        'UPDATE midi_info SET ouvert=4 WHERE semaine=? AND creneau=? AND ouvert=2',
        [semaine, creneau]
      );

      // Garde le nombre de repas à préparer.
      const slotTotals = await computeSingleSlotAnonymousTotals(db, date, semaine, creneau);
      const totalsJson = JSON.stringify(slotTotals);

      await run(
        db,
        `INSERT INTO midi_clotures
         (date, creneau, semaine, statut, closed_at, trigger_type, total_demandes, total_selectionnes, total_non_selectionnes, totals_json, error_msg)
         VALUES (?, ?, ?, 'CLOTURE', ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(date, creneau) DO UPDATE SET
           statut='CLOTURE',
           closed_at=excluded.closed_at,
           trigger_type=excluded.trigger_type,
           total_demandes=excluded.total_demandes,
           total_selectionnes=excluded.total_selectionnes,
           total_non_selectionnes=excluded.total_non_selectionnes,
           totals_json=excluded.totals_json,
           error_msg=NULL`,
        [
          date,
          creneau,
          semaine,
          executedAt,
          triggerType,
          selection.totalDemandes,
          selection.selectedUuids.length,
          selection.notSelectedUuids.length,
          totalsJson,
        ]
      );

      await run(
        db,
        `INSERT INTO midi_cloture_logs
         (date, creneau, trigger_type, status, total_demandes, total_selectionnes, total_non_selectionnes, error_msg, executed_at)
         VALUES (?, ?, ?, 'OK', ?, ?, ?, NULL, ?)`,
        [
          date,
          creneau,
          triggerType,
          selection.totalDemandes,
          selection.selectedUuids.length,
          selection.notSelectedUuids.length,
          executedAt,
        ]
      );

      notificationsToSend = selection.newlySelectedUuids;

      return {
        alreadyClosed: false,
        date,
        creneau,
        semaine,
        closedAt: executedAt,
        totalDemandes: selection.totalDemandes,
        totalSelectionnes: selection.selectedUuids.length,
        totalNonSelectionnes: selection.notSelectedUuids.length,
        totals: slotTotals,
      };
    });

    // Envoie un message aux élèves choisis.
    if (notify && !result.alreadyClosed && notificationsToSend.length > 0) {
      for (const uuid of notificationsToSend) {
        try {
          const u = new User(uuid);
          u.sendNotif('Accepté au foyer', 'Votre réservation repas a été retenue.', '/assets/pass/ok.png', 'pass');
        } catch (_) {
          // Une erreur de notification ne doit pas bloquer la fermeture.
        }
      }
    }

    return result;
  } catch (err) {
    try {
      await run(
        db,
        `INSERT INTO midi_cloture_logs
         (date, creneau, trigger_type, status, total_demandes, total_selectionnes, total_non_selectionnes, error_msg, executed_at)
         VALUES (?, ?, ?, 'ERROR', 0, 0, 0, ?, ?)`,
        [date, creneau, triggerType, String(err.message || err), executedAt]
      );
    } catch (_) {
      // Garde l'erreur principale.
    }
    throw err;
  }
}

async function closeDay(db, dateStr, { triggerType = 'AUTO', now = new Date(), notify = true } = {}) {
  const info = calendar.weekAndJFromDateStr(dateStr);
  if (!info) {
    throw new Error(`Date exclue (mercredi ou week-end) : ${dateStr}`);
  }
  const results = [];
  for (const creneau of [info.j * 2, info.j * 2 + 1]) {
    results.push(await closeSlot(db, {
      date: dateStr,
      semaine: info.semaine,
      creneau,
      triggerType,
      now,
      notify,
    }));
  }
  const totals = await computeTotalsForDate(db, dateStr);
  return { date: dateStr, results, totals };
}

// Ferme les services dont l'heure de fermeture est passée.
async function runScheduledClosures(db, { now = new Date(), triggerType = 'AUTO', notify = true } = {}) {
  const closedDates = await calendar.loadClosedDatesSet(db);
  const due = calendar.getDueMealDates(now, closedDates);
  const processed = [];

  for (const item of due) {
    for (const creneau of [item.j * 2, item.j * 2 + 1]) {
      const existing = await get(
        db,
        "SELECT statut FROM midi_clotures WHERE date=? AND creneau=?",
        [item.date, creneau]
      );
      if (existing && existing.statut === 'CLOTURE') continue;

      const res = await closeSlot(db, {
        date: item.date,
        semaine: item.semaine,
        creneau,
        triggerType,
        now,
        notify,
      });
      processed.push(res);
    }
  }
  return processed;
}

async function getClosureLogs(db, limit = 50) {
  return all(
    db,
    'SELECT * FROM midi_cloture_logs ORDER BY id DESC LIMIT ?',
    [Math.max(1, Math.min(200, Number(limit) || 50))]
  );
}

async function getClosuresForDate(db, dateStr) {
  return all(
    db,
    'SELECT date, creneau, semaine, statut, closed_at, trigger_type, total_demandes, total_selectionnes, total_non_selectionnes FROM midi_clotures WHERE date=? ORDER BY creneau ASC',
    [dateStr]
  );
}

module.exports = {
  computeTotalsForDate,
  computeTotalsForWeek,
  closeSlot,
  closeDay,
  runScheduledClosures,
  getClosureLogs,
  getClosuresForDate,
};
