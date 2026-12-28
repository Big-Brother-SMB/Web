// Les repas sont prévus le lundi, mardi, jeudi et vendredi.
const { all } = require('./dbHelpers.js');

const VALID_DOW = [1, 2, 4, 5]; // lundi, mardi, jeudi, vendredi
const DOW_TO_J = { 1: 0, 2: 1, 4: 2, 5: 3 };
const J_TO_DOW = [1, 2, 4, 5];
const J_LABELS = ['Lundi', 'Mardi', 'Jeudi', 'Vendredi'];
const DOW_LABELS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const MONTH_LABELS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

function getDateParts(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    hour: d.getHours(),
    minute: d.getMinutes(),
    second: d.getSeconds(),
    dow: d.getDay(),
    dateStr: formatYMD(d.getFullYear(), d.getMonth() + 1, d.getDate()),
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatYMD(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseYMD(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error(`Format de date invalide : ${dateStr} (attendu YYYY-MM-DD)`);
  }
  const [year, month, day] = dateStr.split('-').map((n) => parseInt(n, 10));
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    throw new Error(`Date calendaire invalide : ${dateStr}`);
  }
  return { year, month, day, dow: check.getDay() };
}

function addCalendarDays(dateStr, deltaDays) {
  const { year, month, day } = parseYMD(dateStr);
  const date = new Date(year, month - 1, day + deltaDays);
  return formatYMD(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function dateTimeFromStr(dateStr, hour = 0, minute = 0, second = 0) {
  const { year, month, day } = parseYMD(dateStr);
  return new Date(year, month - 1, day, hour, minute, second);
}

function getMondayOfDateStr(dateStr) {
  const { dow } = parseYMD(dateStr);
  const offset = dow === 0 ? -6 : 1 - dow;
  return addCalendarDays(dateStr, offset);
}

// La semaine scolaire commence autour du 4 septembre, comme avant.
function getSchoolWeekForDateStr(dateStr) {
  const { year, month, day } = parseYMD(dateStr);
  const now = new Date(year, month - 1, day);
  let firstSept = new Date(year, 8, 4);
  const nextWeek = new Date(year, month - 1, day + 7);
  if (nextWeek < firstSept) {
    firstSept = new Date(year - 1, 8, 4);
  }
  now.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  firstSept.setDate(firstSept.getDate() - ((firstSept.getDay() + 6) % 7));

  let week = 1;
  while (firstSept < now) {
    firstSept.setDate(firstSept.getDate() + 7);
    week++;
  }
  return week;
}

function getSchoolWeekFromNow(now = new Date()) {
  return getSchoolWeekForDateStr(getDateParts(now).dateStr);
}

// Renvoie le lundi de la semaine demandée.
function getMondayForSchoolWeek(week, refDate = new Date()) {
  const refDateStr = getDateParts(refDate).dateStr;
  const currentWeek = getSchoolWeekForDateStr(refDateStr);
  const currentMonday = getMondayOfDateStr(refDateStr);
  return addCalendarDays(currentMonday, (Number(week) - currentWeek) * 7);
}

function dateStrFromWeekAndJ(week, j, refDate = new Date()) {
  if (!Number.isInteger(j) || j < 0 || j > 3) {
    throw new Error(`Numéro de jour invalide : ${j} (0=lundi, 1=mardi, 2=jeudi, 3=vendredi)`);
  }
  const monday = getMondayForSchoolWeek(week, refDate);
  const dow = J_TO_DOW[j];
  return addCalendarDays(monday, dow - 1);
}

function weekAndJFromDateStr(dateStr) {
  const { dow } = parseYMD(dateStr);
  if (!VALID_DOW.includes(dow)) return null;
  return {
    semaine: getSchoolWeekForDateStr(dateStr),
    j: DOW_TO_J[dow],
    dow,
  };
}

function isValidMealDay(dateStr) {
  try {
    const { dow } = parseYMD(dateStr);
    return VALID_DOW.includes(dow);
  } catch {
    return false;
  }
}

function getWeekMealDatesFromMonday(mondayStr) {
  return [
    mondayStr,
    addCalendarDays(mondayStr, 1),
    addCalendarDays(mondayStr, 3),
    addCalendarDays(mondayStr, 4),
  ];
}

function getWeekMealDates(week, refDate = new Date()) {
  return getWeekMealDatesFromMonday(getMondayForSchoolWeek(week, refDate));
}

function normalizeClosedSet(closedDates) {
  if (!closedDates) return new Set();
  if (closedDates instanceof Set) return closedDates;
  return new Set(closedDates);
}

// Les réservations ouvrent le lundi de la semaine précédente.
function getOpeningAt(mealDateStr) {
  if (!isValidMealDay(mealDateStr)) {
    throw new Error(`Jour non ouvré pour les repas (mercredi/week-end exclu) : ${mealDateStr}`);
  }
  const mondayS = getMondayOfDateStr(mealDateStr);
  const mondayPrev = addCalendarDays(mondayS, -7);
  return dateTimeFromStr(mondayPrev, 0, 0, 0);
}

// Cherche le jour de repas ouvert juste avant cette date.
function getPreviousValidBusinessDay(mealDateStr, closedDates) {
  const closed = normalizeClosedSet(closedDates);
  let cursor = addCalendarDays(mealDateStr, -1);
  // On arrête la recherche après un an.
  for (let i = 0; i < 365; i++) {
    if (isValidMealDay(cursor) && !closed.has(cursor)) {
      return cursor;
    }
    cursor = addCalendarDays(cursor, -1);
  }
  throw new Error(`Impossible de trouver un jour ouvré précédent pour ${mealDateStr}`);
}

// Les réservations ferment à 15 h le dernier jour de repas ouvert.
function getClosingAt(mealDateStr, closedDates) {
  if (!isValidMealDay(mealDateStr)) {
    throw new Error(`Jour non ouvré pour les repas (mercredi/week-end exclu) : ${mealDateStr}`);
  }
  const prevDay = getPreviousValidBusinessDay(mealDateStr, closedDates);
  return dateTimeFromStr(prevDay, 15, 0, 0);
}

function formatDateTime(date) {
  const p = getDateParts(date);
  return `${DOW_LABELS[p.dow]} ${pad2(p.day)}/${pad2(p.month)}/${p.year} à ${pad2(p.hour)}h${pad2(p.minute)}`;
}

function formatFrenchDate(dateStr) {
  const { year, month, day, dow } = parseYMD(dateStr);
  return `${DOW_LABELS[dow]} ${day} ${MONTH_LABELS[month - 1]} ${year}`;
}

// Donne les horaires et le statut des réservations pour cette date.
function getSlotWindow(mealDateStr, closedDates = new Set(), now = new Date()) {
  const closed = normalizeClosedSet(closedDates);
  if (!isValidMealDay(mealDateStr)) {
    return {
      date: mealDateStr,
      validDay: false,
      closedException: false,
      open: false,
      state: 'EXCLU',
      reason: 'Jour fermé : les repas ont lieu lundi, mardi, jeudi et vendredi.',
      openAt: null,
      closeAt: null,
      closeDateStr: null,
      closeLabel: null,
      openLabel: null,
    };
  }

  const openAt = getOpeningAt(mealDateStr);
  const closeDateStr = getPreviousValidBusinessDay(mealDateStr, closed);
  const closeAt = dateTimeFromStr(closeDateStr, 15, 0, 0);
  const closedException = closed.has(mealDateStr);
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();

  let state = 'OUVERT';
  let open = false;
  let reason = null;

  if (closedException) {
    state = 'FERME_EXCEPTIONNEL';
    reason = 'Journée fermée (jour férié ou fermeture exceptionnelle).';
  } else if (nowMs < openAt.getTime()) {
    state = 'PAS_ENCORE_OUVERT';
    reason = `Ouverture le ${formatDateTime(openAt)}.`;
  } else if (nowMs >= closeAt.getTime()) {
    state = 'CLOTURE';
    reason = `Réservations fermées depuis le ${formatDateTime(closeAt)}.`;
  } else {
    state = 'OUVERT';
    open = true;
  }

  return {
    date: mealDateStr,
    validDay: true,
    closedException,
    open,
    state,
    reason,
    openAt: openAt.toISOString(),
    closeAt: closeAt.toISOString(),
    closeDateStr,
    openLabel: formatDateTime(openAt),
    closeLabel: formatDateTime(closeAt),
    dateLabel: formatFrenchDate(mealDateStr),
  };
}

// Dit si une réservation peut encore être modifiée.
function canModifyReservation(mealDateStr, closedDates = new Set(), now = new Date()) {
  const w = getSlotWindow(mealDateStr, closedDates, now);
  return { allowed: w.open, window: w };
}

/**
 * Renvoie le prochain jour de repas à préparer.
 */
function getNextMealDate(now = new Date(), closedDates = new Set()) {
  const closed = normalizeClosedSet(closedDates);
  const p = getDateParts(now);
  let cursor = p.dateStr;
  if (!(isValidMealDay(cursor) && !closed.has(cursor) && p.hour < 14)) {
    cursor = addCalendarDays(cursor, 1);
  }
  for (let i = 0; i < 365; i++) {
    if (isValidMealDay(cursor) && !closed.has(cursor)) {
      return cursor;
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return p.dateStr;
}

/**
 * Renvoie les jours de repas dont l'heure de fermeture est passée.
 */
function getDueMealDates(now = new Date(), closedDates = new Set(), lookbackDays = 21, lookaheadDays = 10) {
  const closed = normalizeClosedSet(closedDates);
  const today = getDateParts(now).dateStr;
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const due = [];

  for (let delta = -lookbackDays; delta <= lookaheadDays; delta++) {
    const dateStr = addCalendarDays(today, delta);
    if (!isValidMealDay(dateStr) || closed.has(dateStr)) continue;
    const closeAt = getClosingAt(dateStr, closed);
    if (nowMs >= closeAt.getTime()) {
      due.push({
        date: dateStr,
        closeAt: closeAt.toISOString(),
        ...weekAndJFromDateStr(dateStr),
      });
    }
  }
  return due;
}

async function loadClosedDatesSet(db) {
  const rows = await all(db, 'SELECT date FROM midi_fermetures');
  return new Set(rows.map((r) => r.date));
}

module.exports = {
  VALID_DOW,
  J_TO_DOW,
  DOW_TO_J,
  J_LABELS,
  DOW_LABELS,
  getDateParts,
  formatYMD,
  parseYMD,
  addCalendarDays,
  dateTimeFromStr,
  getMondayOfDateStr,
  getSchoolWeekForDateStr,
  getSchoolWeekFromNow,
  getMondayForSchoolWeek,
  dateStrFromWeekAndJ,
  weekAndJFromDateStr,
  isValidMealDay,
  getWeekMealDatesFromMonday,
  getWeekMealDates,
  getOpeningAt,
  getPreviousValidBusinessDay,
  getClosingAt,
  formatDateTime,
  formatFrenchDate,
  getSlotWindow,
  canModifyReservation,
  getNextMealDate,
  getDueMealDates,
  loadClosedDatesSet,
};
