// Allo Doudou Club : relie un live TikTok à la scène (chat, cadeaux, likes)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { WebcastPushConnection } from 'tiktok-live-connector/legacy';
import { RoomIdRouteConfig } from 'tiktok-live-connector';
RoomIdRouteConfig.skipFetchRoomIdFromEulerRoute = true;

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(DIR, 'public');
const PORT = process.env.PORT || 3000;
const USER = (process.env.TIKTOK_USERNAME || '').replace(/^@/, '');
const KEY = process.env.CONTROL_KEY || '';          // mot de passe de la télécommande
const PARTY = '/tmp/party-track';
const VERSION = process.env.RENDER_GIT_COMMIT || String(Date.now());                    // titre chargé depuis la télécommande
const TYPES = { '.html':'text/html; charset=utf-8', '.mp3':'audio/mpeg', '.png':'image/png', '.jpg':'image/jpeg', '.js':'text/javascript', '.json':'application/json' };

/* ---------- serveur web ---------- */
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/health') { res.end(JSON.stringify({ ok: true, user: USER, live: state.live, room: state.room })); return; }
  if (u.pathname === '/party-track') {
    if (req.method === 'POST') {
      if (KEY && u.searchParams.get('key') !== KEY) { res.writeHead(403); res.end(); return; }
      const out = fs.createWriteStream(PARTY); req.pipe(out);
      out.on('finish', () => { res.end('ok'); broadcast({ t: 'partyTrack', url: '/party-track?v=' + Date.now() }); });
      return;
    }
    if (!fs.existsSync(PARTY)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); fs.createReadStream(PARTY).pipe(res); return;
  }
  if (u.pathname === '/test' && req.method === 'POST') {   // essai sans live, protégé par la clé
    if (!KEY || u.searchParams.get('key') !== KEY) { res.writeHead(403); res.end(); return; }
    let b = ''; req.on('data', c => b += c); req.on('end', () => { try { broadcast(JSON.parse(b)); res.end('ok'); } catch { res.writeHead(400); res.end(); } });
    return;
  }
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  p = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  const f = path.join(PUB, p);
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('Introuvable'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
});

/* ---------- WebSocket vers la scène et la télécommande ---------- */
const wss = new WebSocketServer({ server, path: '/ws' });
const state = { live: false, room: null };
function audioCount() { setTimeout(() => { const n = [...wss.clients].filter(c => c.isAudio && c.readyState === 1).length; console.log('Pages son connectées :', n); broadcast({ t: 'audioPage', n }); }, 50); }
function broadcast(m) { const s = JSON.stringify(m); wss.clients.forEach(c => c.readyState === 1 && c.send(s)); }
wss.on('connection', (ws, req) => {
  const u = new URL(req.url, 'http://x');
  ws.isControl = !KEY || u.searchParams.get('key') === KEY;
  ws.isAudio = u.searchParams.get('role') === 'audio';
  if (ws.isAudio) { audioCount(); ws.on('close', audioCount); }
  ws.send(JSON.stringify({ t: 'status', live: state.live, user: USER }));
  ws.send(JSON.stringify({ t: 'version', v: VERSION }));
  ws.send(JSON.stringify({ t: 'audioPage', n: [...wss.clients].filter(c => c.isAudio && c.readyState === 1).length }));
  ws.on('message', buf => {
    let m; try { m = JSON.parse(buf); } catch { return; }
    if (m.t === 'cmd' && ws.isControl) broadcast(m);            // télécommande -> scène
    if (m.t === 'sceneState') broadcast(m);                      // scène -> télécommande
    if (m.t === 'snd') { if (process.env.DBG) console.log('snd', m.k, m.n || ''); const s = JSON.stringify(m); wss.clients.forEach(c => c.isAudio && c.readyState === 1 && c.send(s)); }   // scène -> page son
    if (m.t === 'diag') { if ((ws.nd = (ws.nd || 0) + 1) < 200) console.log('[scène]', m.m); }
  });
});

/* ---------- cadeaux TikTok -> actions du jeu ---------- */
const GIFTS = [
  [/^rose$/i, 'rose'],
  [/doughnut|donut/i, 'donut'],
  [/perfume|parfum|hand ?hearts|c(œ|oe)urs/i, 'parfum'],
  [/galaxy|galaxie/i, 'galaxie'],
  [/^lion$/i, 'lion'],
];
const kindOf = name => (GIFTS.find(([re]) => re.test(name || '')) || [])[1] || null;
const pendingSong = new Map();          // pseudo -> moment où le cadeau a été envoyé

// recherche tolérante : les champs changent selon les versions de TikTok et de la bibliothèque
function dig(o, test, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 5) return undefined;
  for (const [k, v] of Object.entries(o)) { const r = test(k, v); if (r !== undefined) return r; }
  for (const v of Object.values(o)) { const r = dig(v, test, depth + 1); if (r !== undefined) return r; }
}
const str = v => typeof v === 'string' && v.trim() ? v.trim() : undefined;
const who = d => str(d.uniqueId) || str(d.user?.uniqueId) || dig(d.user || d, (k, v) => /^(uniqueId|displayId|unique_id)$/.test(k) ? str(v) : undefined) || str(d.user?.nickname) || str(d.nickname) || 'invite';
const pic = d => str(d.profilePictureUrl) || dig(d.user || d, (k, v) => {
  if (/^(profilePictureUrl)$/.test(k)) return str(v);
  if (/^(url|urlList|urls)$/i.test(k) && Array.isArray(v)) return v.find(u => typeof u === 'string' && /^https?:/.test(u) && /avatar|tos|p16|p19|p77/.test(u)) || undefined;
}) || null;
const text = d => str(d.comment) || str(d.content) || str(d.common?.describe) || '';
const giftName = d => str(d.giftName) || str(d.giftDetails?.giftName) || str(d.extendedGiftInfo?.name) || dig(d, (k, v) => /^(giftName|name)$/.test(k) && typeof v === 'string' && v.length < 40 ? str(v) : undefined);

/* ---------- connexion au live ---------- */
let conn = null, retry = null, logged = { chat: 0, gift: 0, like: 0 };
function connect() {
  clearTimeout(retry);
  if (!USER) { console.log('TIKTOK_USERNAME manquant'); return; }
  conn = new WebcastPushConnection(USER, { processInitialData: false, enableExtendedGiftInfo: true });
  conn.connect().then(s => {
    state.live = true; state.room = s.roomId; console.log('Connecté au live de @' + USER, s.roomId);
    broadcast({ t: 'status', live: true, user: USER });
  }).catch(e => {
    state.live = false; console.log('Pas encore en live (' + String(e?.message || e).split('\n')[0] + '), nouvel essai dans 20 s');
    retry = setTimeout(connect, 20000);
  });
  conn.on('chat', d => {
    if (logged.chat++ < 3) console.log('chat', who(d), '|', text(d), '|', pic(d) ? 'photo ok' : 'pas de photo', '| clés:', Object.keys(d).join(','), '| user:', Object.keys(d.user || {}).join(','));
    const name = who(d), msg = text(d); if (!msg) return;
    const t = pendingSong.get(name);
    if (t && Date.now() - t < 120000) { pendingSong.delete(name); broadcast({ t: 'gift', name, kind: 'parfum', title: msg, pic: pic(d) }); return; }
    broadcast({ t: 'chat', name, msg, pic: pic(d) });
  });
  conn.on('gift', d => {
    if (logged.gift++ < 5) console.log('gift', who(d), '|', giftName(d), '| type', d.giftType, '| fin', d.repeatEnd, '| x', d.repeatCount, '| clés:', Object.keys(d).join(','));
    const gname = giftName(d);
    if (d.giftType === 1 && !d.repeatEnd) return;               // série en cours : on attend la fin
    const kind = kindOf(gname); if (!kind) return;
    const name = who(d), n = Math.max(1, d.repeatCount || d.comboCount || 1);
    if (kind === 'parfum') { pendingSong.set(name, Date.now()); broadcast({ t: 'songAsk', name, pic: pic(d) }); return; }
    broadcast({ t: 'gift', name, kind, count: n, pic: pic(d) });
  });
  conn.on('like', d => {
    if (logged.like++ < 2) console.log('like', JSON.stringify(d).slice(0, 300));
    broadcast({ t: 'likes', n: d.likeCount || d.count || 1 });
  });
  const down = () => { state.live = false; broadcast({ t: 'status', live: false, user: USER }); retry = setTimeout(connect, 20000); };
  conn.on('streamEnd', () => { console.log('Live terminé'); down(); });
  conn.on('disconnected', () => { console.log('Déconnecté'); if (state.live) down(); });
  conn.on('error', e => console.log('Erreur', e?.info || e?.message || String(e)));
}
server.listen(PORT, () => { console.log('Allo Doudou Club sur le port ' + PORT + ', compte @' + USER); connect(); });
