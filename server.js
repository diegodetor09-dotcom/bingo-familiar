// Servidor web + WebSocket. Las salas viven en memoria (ver README: copia de seguridad en la tele).
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { Room, cleanName } from './room.js';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // sin I ni O, que se confunden con 1 y 0
const CODE_RE = /^[A-HJ-NP-Z]{4}$/;
const MAX_ROOMS = 200;
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000;
const SILENCE_MS = 60_000; // los clientes mandan un ping cada 20 s
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml' };

// Los archivos se leen una vez al arrancar: solo existe lo que hay en public/, sin rutas que escapar.
const dir = new URL('./public/', import.meta.url);
const files = new Map(readdirSync(dir).map((f) => [`/${f}`, loadFile(new URL(f, dir), f)]));
// Motor 3D del bombo: se sirve tal cual viene en el paquete, para no copiarlo en el repositorio.
for (const f of ['three.module.js', 'three.core.js']) files.set(`/${f}`, loadFile(new URL(`./node_modules/three/build/${f}`, import.meta.url), f));

function loadFile(url, name) {
  const body = readFileSync(url), type = TYPES[extname(name)] ?? 'application/octet-stream';
  return { type, body, gzip: /\.(woff2)$/.test(name) ? null : gzipSync(body), etag: `"${createHash('sha1').update(body).digest('base64url')}"` };
}
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
  // ws: y wss: explícitos porque Safari antiguo no los incluye en 'self'.
  'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'",
};

export function createBingoServer({ times } = {}) {
  const rooms = new Map();
  const sameToken = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  const http = createServer(async (req, res) => {
    const send = (status, type, body, extra) => { res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra }); res.end(req.method === 'HEAD' ? undefined : body); };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, TYPES['.txt'], 'Método no permitido');
      const path = req.url.split('?')[0];
      if (path === '/salud') return send(200, TYPES['.txt'], 'ok');
      const qr = path.match(/^\/qr\/([A-Z]{4})\.svg$/);
      if (qr && CODE_RE.test(qr[1])) {
        const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim();
        const svg = await QRCode.toString(`${proto}://${req.headers.host}/j/${qr[1]}`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
        return send(200, TYPES['.svg'], svg);
      }
      const page = path === '/' ? '/index.html' : path === '/tele' ? '/tele.html' : /^\/j\/[A-Za-z]{4}$/.test(path) ? '/jugar.html' : path;
      const file = files.get(page);
      if (!file) return send(404, TYPES['.txt'], 'No encontrado');
      const headers = { ETag: file.etag, Vary: 'Accept-Encoding' };
      if (req.headers['if-none-match']?.replaceAll('W/', '').includes(file.etag)) { res.writeHead(304, { ...HEADERS, ...headers }); return res.end(); }
      const zip = file.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
      if (zip) headers['Content-Encoding'] = 'gzip';
      return send(200, file.type, zip ? file.gzip : file.body, headers);
    } catch (err) {
      console.error('Error HTTP', err);
      if (!res.headersSent) send(500, TYPES['.txt'], 'Error del servidor'); else res.end();
    }
  });

  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 128 * 1024 });
  const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const privateState = (p) => ({ id: p.id, token: p.token, name: p.name, want: p.want, cards: p.cards, marks: p.marks });

  function broadcast(room) {
    const state = room.publicState();
    for (const ws of wss.clients) {
      if (ws.room !== room) continue;
      if (ws.isHost) send(ws, { t: 'state', state, snapshot: room.snapshot() });
      else send(ws, { t: 'state', state, me: privateState(ws.player) });
    }
  }
  const options = { onChange: broadcast, ...(times && { times }) };

  function dropRoom(room) {
    room.destroy();
    rooms.delete(room.code);
    for (const ws of wss.clients) if (ws.room === room) { ws.room = null; ws.close(4004, 'sala cerrada'); }
  }

  function addRoom(room) {
    if (rooms.size >= MAX_ROOMS) {
      const idle = [...rooms.values()].filter((r) => !r.hostOnline).sort((a, b) => a.touchedAt - b.touchedAt)[0];
      if (!idle) return false;
      dropRoom(idle);
    }
    rooms.set(room.code, room);
    return true;
  }

  function attachHost(ws, room) {
    // Una sola tele por sala: si hubiera dos, sonarían dos voces a la vez.
    for (const other of wss.clients) if (other !== ws && other.room === room && other.isHost) { other.room = null; other.close(4001, 'abierta en otra pantalla'); }
    ws.room = room;
    ws.isHost = true;
    if (room.hostOnline) broadcast(room); else room.setHostOnline(true);
  }

  const entry = {
    create(ws) {
      let code;
      do code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join(''); while (rooms.has(code));
      const room = new Room(code, options);
      if (!addRoom(room)) return send(ws, { t: 'error', reason: 'full' });
      attachHost(ws, room);
    },
    host(ws, m) {
      let room = rooms.get(m.code);
      if (!room && CODE_RE.test(m.code) && m.snapshot?.code === m.code) {
        room = Room.restore(m.snapshot, options);
        if (room && (!sameToken(m.token, room.hostToken) || !addRoom(room))) room = null;
      }
      if (!room || !sameToken(m.token, room.hostToken)) return send(ws, { t: 'error', reason: 'noroom' });
      attachHost(ws, room);
    },
    join(ws, m) {
      const room = rooms.get(String(m.code).toUpperCase());
      if (!room) return send(ws, { t: 'error', reason: 'noroom' });
      const known = [...room.players.values()].some((p) => p.token === m.token);
      if (!known && !cleanName(m.name)) return send(ws, { t: 'error', reason: 'name' });
      const player = room.join(m.name, m.token);
      if (!player) return send(ws, { t: 'error', reason: 'full' });
      ws.room = room;
      ws.player = player;
      player.sockets++;
      room.changed();
    },
  };
  const hostActions = {
    start: (r) => r.start(),
    pause: (r) => r.setPaused(true),
    resume: (r) => r.setPaused(false),
    settings: (r, m) => r.setSettings(m.patch),
    newRound: (r) => { if (r.phase !== 'lobby') r.newRound(); },
    remove: (r, m) => {
      r.removePlayer(m.id);
      for (const ws of wss.clients) if (ws.room === r && ws.player && !r.players.has(ws.player.id)) { ws.room = null; ws.close(4003, 'fuera de la sala'); }
    },
    close: (r) => dropRoom(r),
  };
  const playerActions = {
    cards(ws, m) { ws.room.setCardCount(ws.player, m.n); },
    react(ws, m) {
      if (!Number.isInteger(m.i) || m.i < 0 || m.i > 5 || !ws.room.canReact(ws.player)) return;
      for (const tv of wss.clients) if (tv.room === ws.room && tv.isHost) send(tv, { t: 'react', i: m.i, name: ws.player.name });
    },
    marks(ws, m) { if (m.round === ws.room.round) ws.room.setMarks(ws.player, m.marks); },
    claim(ws, m) {
      if (m.kind !== 'line' && m.kind !== 'bingo') return;
      if (m.round !== ws.room.round) return;
      ws.room.setMarks(ws.player, m.marks);
      send(ws, { t: 'claim', kind: m.kind, ...ws.room.claim(ws.player, m.kind) });
    },
  };

  wss.on('connection', (ws) => {
    ws.lastSeen = Date.now();
    ws.on('error', (err) => console.warn('Error de conexión:', err.message));
    ws.on('message', (data) => {
      ws.lastSeen = Date.now();
      let m;
      try { m = JSON.parse(data); } catch { return ws.close(1007, 'mensaje no válido'); }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'ping') return send(ws, { t: 'pong' });
      const has = (o) => Object.hasOwn(o, m.t);
      if (!ws.room) { if (has(entry)) entry[m.t](ws, m); }
      else if (ws.isHost) { if (has(hostActions)) hostActions[m.t](ws.room, m); }
      else if (has(playerActions)) playerActions[m.t](ws, m);
    });
    ws.on('close', () => {
      const room = ws.room;
      if (!room) return;
      ws.room = null;
      if (ws.isHost) room.setHostOnline(false);
      else { ws.player.sockets--; room.changed(); }
    });
  });

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) if (now - ws.lastSeen > SILENCE_MS) ws.terminate();
    for (const room of rooms.values()) if (now - room.touchedAt > ROOM_IDLE_MS) dropRoom(room);
  }, 15_000);

  return {
    http, rooms,
    listen: (port) => new Promise((ok, fail) => { http.once('error', fail); http.listen(port, '0.0.0.0', () => ok(http.address().port)); }),
    close: () => new Promise((ok) => {
      clearInterval(sweep);
      for (const r of rooms.values()) r.destroy();
      for (const ws of wss.clients) ws.terminate();
      wss.close(); http.close(ok); http.closeAllConnections();
    }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = await createBingoServer().listen(Number(process.env.PORT) || 3000);
  console.log(`Bingo en http://localhost:${port}`);
}
