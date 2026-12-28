// Gère les liens qui donnent accès aux repas à préparer.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const url = require('url');
const { v4: uuidv4 } = require('uuid');
const { run, get, all } = require('./dbHelpers.js');
const calendar = require('./calendar.js');
const closureService = require('./closureService.js');

const TEMPLATE_PATH = path.join(__dirname, '..', '..', 'sources', 'restauration', 'index.html');

const SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  'Pragma': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

// Limite le nombre de demandes envoyées au site.
class RateLimiter {
  constructor({ maxRequests = 60, windowMs = 60_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  allow(key, nowMs = Date.now()) {
    const k = String(key || 'unknown');
    const cutoff = nowMs - this.windowMs;
    const arr = (this.hits.get(k) || []).filter((ts) => ts > cutoff);
    if (arr.length >= this.maxRequests) {
      this.hits.set(k, arr);
      return false;
    }
    arr.push(nowMs);
    this.hits.set(k, arr);
    return true;
  }

  reset() {
    this.hits.clear();
  }
}

const requestLimiter = new RateLimiter({ maxRequests: 120, windowMs: 60_000 });
const failureLimiter = new RateLimiter({ maxRequests: 20, windowMs: 60_000 });

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function generateRawToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function getClientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

async function createToken(db, { label, createdBy }) {
  const cleanLabel = String(label || 'Accès restauration').trim().slice(0, 120);
  const id = uuidv4();
  const rawToken = generateRawToken();
  const tokenHash = hashToken(rawToken);
  const nowIso = new Date().toISOString();

  await run(
    db,
    `INSERT INTO restauration_tokens(id, label, token_hash, created_by, created_at, revoked_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, NULL, NULL)`,
    [id, cleanLabel, tokenHash, createdBy || null, nowIso]
  );

  return {
    id,
    label: cleanLabel,
    token: rawToken, // Returned ONLY once at creation
    createdAt: nowIso,
    path: `/restauration/${rawToken}`,
  };
}

async function revokeToken(db, { id }) {
  const existing = await get(db, 'SELECT id, label, revoked_at FROM restauration_tokens WHERE id=?', [id]);
  if (!existing) return { ok: false, reason: 'NOT_FOUND' };
  const nowIso = new Date().toISOString();
  await run(db, 'UPDATE restauration_tokens SET revoked_at=? WHERE id=?', [nowIso, id]);
  return { ok: true, id, revokedAt: nowIso };
}

async function rotateToken(db, { id, actor }) {
  const existing = await get(db, 'SELECT id, label FROM restauration_tokens WHERE id=?', [id]);
  if (!existing) return { ok: false, reason: 'NOT_FOUND' };
  await revokeToken(db, { id });
  const fresh = await createToken(db, { label: existing.label, createdBy: actor });
  return { ok: true, ...fresh };
}

async function listTokens(db) {
  return all(
    db,
    `SELECT id, label, created_by, created_at, revoked_at, last_used_at
     FROM restauration_tokens
     ORDER BY (revoked_at IS NOT NULL) ASC, created_at DESC`
  );
}

async function verifyToken(db, rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 24 || rawToken.length > 128) {
    return { valid: false, status: 401, reason: 'INVALID_TOKEN' };
  }
  const tokenHash = hashToken(rawToken);
  const row = await get(db, 'SELECT * FROM restauration_tokens WHERE token_hash=?', [tokenHash]);
  if (!row) {
    return { valid: false, status: 401, reason: 'INVALID_TOKEN' };
  }
  if (row.revoked_at) {
    return { valid: false, status: 403, reason: 'REVOKED_TOKEN' };
  }
  await run(db, 'UPDATE restauration_tokens SET last_used_at=? WHERE id=?', [new Date().toISOString(), row.id]);
  return { valid: true, tokenRow: { id: row.id, label: row.label } };
}

// Vérifie si le lien est connu, même s'il a été désactivé.
async function isCateringToken(db, rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 24 || rawToken.length > 128) {
    return false;
  }
  const row = await get(db, 'SELECT id FROM restauration_tokens WHERE token_hash=?', [hashToken(rawToken)]);
  return Boolean(row);
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (s.includes(';') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// Prépare un fichier CSV qui s'ouvre dans un tableur.
function buildTotalsCsv(totals) {
  const bom = '\uFEFF';
  const statusLabel = totals.state === 'DEFINITIF' ? 'DEFINITIF' : 'PROVISOIRE';
  const lines = [
    ['Date', 'Etat', 'Derniere_maj', 'Categorie', 'Choix', 'Total', 'Service_11h', 'Service_12h'].join(';'),
  ];

  const pushRow = (catLabel, item) => {
    lines.push([
      csvEscape(totals.date),
      csvEscape(statusLabel),
      csvEscape(totals.updatedAt || ''),
      csvEscape(catLabel),
      csvEscape(item.nom),
      String(item.total),
      String(item.detail ? item.detail.s11 : 0),
      String(item.detail ? item.detail.s12 : 0),
    ].join(';'));
  };

  for (const p of totals.plats) pushRow('PLAT', p);
  lines.push([
    csvEscape(totals.date),
    csvEscape(statusLabel),
    csvEscape(totals.updatedAt || ''),
    'SOUS_TOTAL',
    'Sous-total Plats',
    String(totals.sousTotalPlats),
    String(totals.plats.reduce((s, p) => s + (p.detail ? p.detail.s11 : 0), 0)),
    String(totals.plats.reduce((s, p) => s + (p.detail ? p.detail.s12 : 0), 0)),
  ].join(';'));

  for (const sw of totals.sandwichs) pushRow('SANDWICH', sw);
  lines.push([
    csvEscape(totals.date),
    csvEscape(statusLabel),
    csvEscape(totals.updatedAt || ''),
    'SOUS_TOTAL',
    'Sous-total Sandwichs',
    String(totals.sousTotalSandwichs),
    String(totals.sandwichs.reduce((s, p) => s + (p.detail ? p.detail.s11 : 0), 0)),
    String(totals.sandwichs.reduce((s, p) => s + (p.detail ? p.detail.s12 : 0), 0)),
  ].join(';'));

  lines.push([
    csvEscape(totals.date),
    csvEscape(statusLabel),
    csvEscape(totals.updatedAt || ''),
    'TOTAL_GENERAL',
    'Total général',
    String(totals.totalGeneral),
    String(totals.details ? totals.details.s11 : 0),
    String(totals.details ? totals.details.s12 : 0),
  ].join(';'));

  const suffix = totals.state === 'DEFINITIF' ? 'definitif' : 'provisoire';
  return {
    filename: `totaux_repas_${totals.date}_${suffix}.csv`,
    content: bom + lines.join('\r\n') + '\r\n',
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(html);
}

function renderDeniedPage(status, message) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Accès refusé</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#f4f6f9;color:#1f2937;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:1rem}.card{background:#fff;border-radius:12px;padding:2rem;max-width:460px;box-shadow:0 8px 24px rgba(0,0,0,.08);text-align:center}h1{margin-top:0;color:#b91c1c;font-size:1.5rem}p{color:#4b5563;line-height:1.5}</style></head><body><div class="card"><h1>Accès non autorisé (${status})</h1><p>${message}</p></div></body></html>`;
}

function extractPresentedHeaderToken(req) {
  const auth = req.headers && req.headers.authorization;
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  if (req.headers && req.headers['x-restauration-token']) {
    return String(req.headers['x-restauration-token']).trim();
  }
  return null;
}

// Gère les pages et les données de restauration.
async function handleHttpRequest(db, req, res) {
  const parsed = url.parse(req.url, true);
  const pathName = parsed.pathname || '/';
  const ip = getClientIp(req);

  const isHtmlRoute = pathName === '/restauration' || pathName.startsWith('/restauration/');
  const isApiRoute = pathName === '/api/restauration' || pathName.startsWith('/api/restauration/');

  // Le lien de restauration ne donne pas accès aux autres pages.
  if (!isHtmlRoute && !isApiRoute) {
    const headerTok = extractPresentedHeaderToken(req);
    const queryTok = parsed.query && typeof parsed.query.token === 'string' ? parsed.query.token : null;
    if ((headerTok && (await isCateringToken(db, headerTok))) || (queryTok && (await isCateringToken(db, queryTok)))) {
      sendJson(res, 403, { error: 'Accès interdit : ce lien externe est strictement limité aux totaux de restauration.' });
      return true;
    }
    return false;
  }

  // Cette page permet seulement de consulter les informations.
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Méthode non autorisée (lecture seule).' });
    return true;
  }

  // Limite le nombre de demandes envoyées au site.
  if (!requestLimiter.allow(ip)) {
    sendJson(res, 429, { error: 'Trop de requêtes. Veuillez patienter une minute.' });
    return true;
  }

  // Lit le lien et la page demandée.
  let rawToken = null;
  let action = 'page';

  if (isHtmlRoute) {
    const rest = pathName.replace(/^\/restauration\/?/, '');
    const parts = rest.split('/').filter(Boolean);
    rawToken = parts[0] || null;
    // N'envoie que les fichiers prévus pour cette page.
    if (parts.length > 1) {
      sendHtml(res, 403, renderDeniedPage(403, 'Ressource non autorisée sur cet espace externe.'));
      return true;
    }
    action = 'page';
  } else {
    const rest = pathName.replace(/^\/api\/restauration\/?/, '');
    const parts = rest.split('/').filter(Boolean);
    rawToken = parts[0] || null;
    action = parts[1] || 'totals';
    if (parts.length > 2) {
      sendJson(res, 404, { error: 'Endpoint introuvable.' });
      return true;
    }
  }

  const check = await verifyToken(db, rawToken);
  if (!check.valid) {
    if (!failureLimiter.allow(ip)) {
      if (isApiRoute) sendJson(res, 429, { error: 'Trop de tentatives invalides. Réessayez plus tard.' });
      else sendHtml(res, 429, renderDeniedPage(429, 'Trop de tentatives invalides. Réessayez dans une minute.'));
      return true;
    }
    const msg =
      check.reason === 'REVOKED_TOKEN'
        ? 'Ce lien d’accès a été révoqué par l’établissement. Veuillez demander un nouveau lien.'
        : 'Lien d’accès invalide ou expiré.';
    if (isApiRoute) sendJson(res, check.status, { error: msg });
    else sendHtml(res, check.status, renderDeniedPage(check.status, msg));
    return true;
  }

  // Affiche la page de restauration.
  if (action === 'page') {
    let html = fs.readFileSync(TEMPLATE_PATH, 'utf8');
    // La page peut seulement lire les informations avec ce lien.
    const apiBase = `/api/restauration/${encodeURIComponent(rawToken)}`;
    html = html.replace('__API_BASE__', apiBase);
    sendHtml(res, 200, html);
    return true;
  }

  // Utilise la date demandée ou le prochain jour de repas.
  const closedDates = await calendar.loadClosedDatesSet(db);
  let targetDate = typeof parsed.query.date === 'string' && parsed.query.date ? parsed.query.date : null;
  if (targetDate) {
    try {
      calendar.parseYMD(targetDate);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return true;
    }
  } else {
    targetDate = calendar.getNextMealDate(new Date(), closedDates);
  }

  if (action === 'next') {
    sendJson(res, 200, {
      defaultDate: calendar.getNextMealDate(new Date(), closedDates),
      serverTime: new Date().toISOString(),
    });
    return true;
  }

  if (action === 'totals') {
    const totals = await closureService.computeTotalsForDate(db, targetDate);
    sendJson(res, 200, totals);
    return true;
  }

  if (action === 'week') {
    const week = await closureService.computeTotalsForWeek(db, targetDate);
    sendJson(res, 200, week);
    return true;
  }

  if (action === 'export') {
    const totals = await closureService.computeTotalsForDate(db, targetDate);
    const { filename, content } = buildTotalsCsv(totals);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      ...SECURITY_HEADERS,
    });
    res.end(content);
    return true;
  }

  sendJson(res, 404, { error: 'Action inconnue.' });
  return true;
}

module.exports = {
  SECURITY_HEADERS,
  RateLimiter,
  requestLimiter,
  failureLimiter,
  hashToken,
  generateRawToken,
  createToken,
  revokeToken,
  rotateToken,
  listTokens,
  verifyToken,
  isCateringToken,
  buildTotalsCsv,
  handleHttpRequest,
};
