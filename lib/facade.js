// Statistiques de facadestudio.store (site vitrine statique de Facade Studio).
// Le site envoie des événements anonymes : aucun cookie, aucune adresse IP ni donnée personnelle enregistrée.
// Un visiteur = un identifiant aléatoire gardé le temps de l'onglet (sessionStorage).
const { db, q } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS fs_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  sid TEXT NOT NULL,
  type TEXT NOT NULL,
  path TEXT, ref TEXT, src TEXT, lang TEXT, tz TEXT, dev TEXT,
  val INTEGER, label TEXT
);
CREATE INDEX IF NOT EXISTS fs_events_at ON fs_events(at);
CREATE INDEX IF NOT EXISTS fs_events_sid ON fs_events(sid);
`);

const ORIGINS = ['https://facadestudio.store', 'https://www.facadestudio.store', 'https://facade-boutiques.onrender.com'];
const TYPES = new Set(['view', 'leave', 'cta', 'brief', 'sent', 'lang']);
const s = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, '').slice(0, n) || null);
const int = (v, lo, hi) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : null; };

function refHost(r) {
  if (!r) return null;
  try { const h = new URL(r).hostname.replace(/^www\./, ''); return /facadestudio\.store$|facade-boutiques\.onrender\.com$/.test(h) ? null : h; } catch { return null; }
}

function track(b) {
  const type = String(b?.t || '');
  const sid = s(b?.sid, 40);
  if (!TYPES.has(type) || !sid || !/^[\w-]{8,40}$/.test(sid)) return false;
  q.run('INSERT INTO fs_events(sid, type, path, ref, src, lang, tz, dev, val, label) VALUES(?,?,?,?,?,?,?,?,?,?)',
    sid, type, s(b.p, 120), refHost(b.r), s(b.u, 60), s(b.l, 8), s(b.z, 48), ['mobile', 'tablet', 'desktop'].includes(b.d) ? b.d : null,
    int(b.v, 0, 86400), s(b.k, 60));
  return true;
}

// fuseau horaire du navigateur → pays approximatif (sans adresse IP)
const TZ = {
  'Europe/Paris': 'France', 'Europe/London': 'Royaume-Uni', 'Europe/Dublin': 'Irlande', 'Europe/Brussels': 'Belgique', 'Europe/Zurich': 'Suisse',
  'Europe/Luxembourg': 'Luxembourg', 'Europe/Monaco': 'Monaco', 'Europe/Madrid': 'Espagne', 'Europe/Lisbon': 'Portugal', 'Europe/Rome': 'Italie',
  'Europe/Berlin': 'Allemagne', 'Europe/Amsterdam': 'Pays-Bas', 'Europe/Vienna': 'Autriche', 'Europe/Stockholm': 'Suède', 'Europe/Oslo': 'Norvège',
  'Europe/Copenhagen': 'Danemark', 'Europe/Helsinki': 'Finlande', 'Europe/Warsaw': 'Pologne', 'Europe/Prague': 'Tchéquie', 'Europe/Athens': 'Grèce',
  'Europe/Bucharest': 'Roumanie', 'Europe/Istanbul': 'Turquie', 'Africa/Casablanca': 'Maroc', 'Africa/Algiers': 'Algérie', 'Africa/Tunis': 'Tunisie',
  'Africa/Abidjan': 'Côte d’Ivoire', 'Africa/Dakar': 'Sénégal', 'Africa/Lagos': 'Nigeria', 'Africa/Johannesburg': 'Afrique du Sud', 'Asia/Dubai': 'Émirats arabes unis',
  'Asia/Riyadh': 'Arabie saoudite', 'Asia/Kolkata': 'Inde', 'Asia/Singapore': 'Singapour', 'Asia/Tokyo': 'Japon', 'Asia/Shanghai': 'Chine', 'Asia/Hong_Kong': 'Hong Kong',
  'Australia/Sydney': 'Australie', 'Australia/Melbourne': 'Australie', 'Australia/Brisbane': 'Australie', 'Australia/Perth': 'Australie', 'Pacific/Auckland': 'Nouvelle-Zélande',
  'America/Toronto': 'Canada', 'America/Vancouver': 'Canada', 'America/Montreal': 'Canada', 'America/Edmonton': 'Canada', 'America/Halifax': 'Canada',
  'America/New_York': 'États-Unis', 'America/Chicago': 'États-Unis', 'America/Denver': 'États-Unis', 'America/Los_Angeles': 'États-Unis', 'America/Phoenix': 'États-Unis',
  'America/Detroit': 'États-Unis', 'America/Anchorage': 'États-Unis', 'Pacific/Honolulu': 'États-Unis', 'America/Mexico_City': 'Mexique', 'America/Sao_Paulo': 'Brésil',
  'America/Argentina/Buenos_Aires': 'Argentine', 'America/Bogota': 'Colombie', 'America/Lima': 'Pérou', 'America/Santiago': 'Chili',
  'America/Martinique': 'Martinique', 'America/Guadeloupe': 'Guadeloupe', 'Indian/Reunion': 'La Réunion',
};
const country = (tz) => TZ[tz] || (tz ? tz.split('/').pop().replace(/_/g, ' ') : 'Inconnu');

function days(n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10));
  return out;
}

function stats(nDays = 30) {
  const D = Math.max(1, Math.min(365, Math.round(nDays) || 30));
  const since = `-${D} days`;
  const one = (sql, ...a) => q.get(sql, ...a)?.n || 0;
  const visits = (cond, ...a) => one(`SELECT COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'view' AND ${cond}`, ...a);
  const W = "at >= datetime('now', ?)";

  const perDayRows = q.all(`SELECT date(at) AS d, COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'view' AND at >= datetime('now', '-14 days') GROUP BY d`);
  const pd = Object.fromEntries(perDayRows.map((r) => [r.d, r.n]));
  const sentDayRows = q.all(`SELECT date(at) AS d, COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'sent' AND at >= datetime('now', '-14 days') GROUP BY d`);
  const sd = Object.fromEntries(sentDayRows.map((r) => [r.d, r.n]));

  // par visite : temps passé et défilement max
  const leave = q.get(`SELECT AVG(t) AS time, AVG(dp) AS depth, SUM(dp >= 90) AS bottom, COUNT(*) AS n FROM (
    SELECT sid, MAX(val) AS t, MAX(CAST(label AS INTEGER)) AS dp FROM fs_events WHERE type = 'leave' AND ${W} GROUP BY sid)`, since);

  const funnel = {
    visits: visits(W, since),
    cta: one(`SELECT COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'cta' AND ${W}`, since),
    started: one(`SELECT COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'brief' AND ${W}`, since),
    sent: one(`SELECT COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'sent' AND ${W}`, since),
  };

  const firstOf = (col) => q.all(`SELECT ${col} AS k, COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'view' AND ${W} GROUP BY k ORDER BY n DESC LIMIT 12`, since);
  const regions = {};
  for (const r of firstOf('tz')) { const c = country(r.k); regions[c] = (regions[c] || 0) + r.n; }

  return {
    days: D,
    visits: {
      today: visits("at >= date('now')"),
      week: visits("at >= datetime('now', '-7 days')"),
      period: funnel.visits,
      all: visits('1'),
      perDay: days(14).map((d) => ({ day: d, n: pd[d] || 0 })),
      sentPerDay: days(14).map((d) => ({ day: d, n: sd[d] || 0 })),
    },
    engagement: {
      avgTimeS: Math.round(leave?.time || 0),
      avgDepth: Math.round(leave?.depth || 0),
      bottomPct: leave?.n ? Math.round((100 * (leave.bottom || 0)) / leave.n) : 0,
    },
    funnel,
    sources: q.all(`SELECT COALESCE(src, ref, 'Accès direct') AS k, COUNT(DISTINCT sid) AS n FROM fs_events WHERE type = 'view' AND ${W} GROUP BY k ORDER BY n DESC LIMIT 10`, since),
    regions: Object.entries(regions).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n).slice(0, 10),
    langs: firstOf("COALESCE(lang, '?')"),
    devices: firstOf("COALESCE(dev, '?')"),
    ctas: q.all(`SELECT label AS k, COUNT(*) AS n FROM fs_events WHERE type = 'cta' AND ${W} GROUP BY k ORDER BY n DESC LIMIT 8`, since),
    recentSent: q.all(`SELECT s.at AS at, COALESCE(v.lang, s.lang) AS lang, COALESCE(v.tz, s.tz) AS tz, COALESCE(v.dev, s.dev) AS dev, COALESCE(v.src, v.ref) AS src
      FROM fs_events s LEFT JOIN (SELECT sid, MIN(id), lang, tz, dev, src, ref FROM fs_events WHERE type = 'view' GROUP BY sid) v ON v.sid = s.sid
      WHERE s.type = 'sent' ORDER BY s.at DESC LIMIT 10`)
      .map((r) => ({ at: r.at, lang: r.lang, country: country(r.tz), dev: r.dev, src: r.src })),
  };
}

// 13 mois max : on ne garde pas les événements plus longtemps
setInterval(() => { try { q.run("DELETE FROM fs_events WHERE at < datetime('now', '-395 days')"); } catch {} }, 86400e3).unref();

module.exports = { track, stats, ORIGINS };
