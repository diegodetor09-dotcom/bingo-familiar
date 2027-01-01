import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createBingoServer } from '../server.js';

const times = { firstBall: 5, lineHold: 300, nextRound: 400, claimCooldown: 0, reactCooldown: 100 };

function client(port) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const c = { ws, log: [], waiters: [], last: null };
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    c.log.push(m);
    if (m.t === 'state') c.last = m;
    c.waiters = c.waiters.filter((w) => !w(m));
  });
  c.send = (m) => ws.send(JSON.stringify(m));
  c.until = (pred, what) => new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`No llegó: ${what}`)), 4000);
    c.waiters.push((m) => pred(m) && (clearTimeout(timer), ok(m), true));
  });
  c.open = new Promise((ok) => ws.on('open', ok)).then(() => c);
  return c.open;
}
const state = (fn) => (m) => m.t === 'state' && fn(m.state);
async function ask(c, msg, pred, what) { const p = c.until(pred, what); c.send(msg); return p; }

async function setup(port, names) {
  const host = await client(port);
  const { state: s } = await ask(host, { t: 'create' }, state(() => true), 'sala');
  const players = [];
  for (const name of names) {
    const p = await client(port);
    await ask(p, { t: 'join', code: s.code, name }, state(() => true), 'cartón');
    players.push(p);
  }
  return { host, players, code: s.code };
}
/** Saca las bolas de golpe para no esperar al reloj. */
function drawAll(room) { while (room.drawnCount < 90) room.draw(); }
const numbers = (p) => p.last.me.cards[0].flat().filter(Boolean);

test('partida completa: línea, empate, bingo y cartones nuevos', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const port = await srv.listen(0);
  const { host, players: [ana, leo], code } = await setup(port, ['Ana', 'Ana']);
  assert.equal(leo.last.me.name, 'Ana 2');
  const room = srv.rooms.get(code);
  const before = [ana, leo].map((p) => String(p.last.me.cards));
  assert.notEqual(before[0], before[1]);

  await ask(host, { t: 'start' }, state((s) => s.drawn.length >= 1), 'primera bola');
  const bad = await ask(ana, { t: 'claim', kind: 'line', round: 1, marks: [] }, (m) => m.t === 'claim', 'rechazo');
  assert.equal(bad.ok, false);

  drawAll(room);
  const marks = (p) => ({ round: 1, marks: numbers(p) });
  assert.equal((await ask(ana, { t: 'claim', kind: 'line', ...marks(ana) }, (m) => m.t === 'claim', 'línea')).ok, true);
  assert.equal((await ask(leo, { t: 'claim', kind: 'line', ...marks(leo) }, (m) => m.t === 'claim', 'empate')).ok, true);
  const fresh = Promise.all([ana, leo].map((p) => p.until(state((s) => s.round === 2), 'ronda 2')));
  assert.equal((await ask(ana, { t: 'claim', kind: 'bingo', ...marks(ana) }, (m) => m.t === 'claim', 'bingo')).ok, true);
  assert.equal(host.last.state.phase, 'ended');
  await fresh; // llega sola, sin pulsar nada
  assert.equal(ana.last.state.phase, 'lobby');
  [ana, leo].forEach((p, i) => { assert.notEqual(String(p.last.me.cards), before[i]); assert.deepEqual(p.last.me.marks, []); });
});

test('línea cantada tras la bola siguiente llega tarde', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const { host, players: [a, b], code } = await setup(await srv.listen(0), ['A', 'B']);
  const room = srv.rooms.get(code);
  await ask(host, { t: 'start' }, state((s) => s.phase === 'playing'), 'inicio');
  while (room.drawnCount < 89) room.draw();
  const row = a.last.me.cards[0].find((r) => r.filter(Boolean).every((n) => room.drawn.includes(n))).filter(Boolean);
  assert.equal((await ask(a, { t: 'claim', kind: 'line', round: 1, marks: row }, (m) => m.t === 'claim', 'línea')).ok, true);
  room.draw();
  assert.equal((await ask(b, { t: 'claim', kind: 'line', round: 1, marks: numbers(b) }, (m) => m.t === 'claim', 'tarde')).reason, 'late');
});

test('si el servidor se reinicia, la tele recupera la partida y los cartones', async (t) => {
  const one = createBingoServer({ times });
  const { host, players: [ana], code } = await setup(await one.listen(0), ['Ana']);
  await ask(host, { t: 'start' }, state((s) => s.drawn.length >= 1), 'bola');
  const saved = host.last.snapshot, me = ana.last.me;
  await one.close();

  const two = createBingoServer({ times });
  t.after(() => two.close());
  const port = await two.listen(0);
  const ana2 = await client(port);
  assert.equal((await ask(ana2, { t: 'join', code, token: me.token }, () => true, 'sin sala')).reason, 'noroom');
  const thief = await client(port);
  assert.equal((await ask(thief, { t: 'host', code, token: 'x', snapshot: saved }, () => true, 'intruso')).reason, 'noroom');
  const broken = { ...saved, bag: [1, 2] };
  assert.equal((await ask(thief, { t: 'host', code, token: saved.hostToken, snapshot: broken }, () => true, 'copia rota')).reason, 'noroom');
  const host2 = await client(port);
  const back = await ask(host2, { t: 'host', code, token: saved.hostToken, snapshot: saved }, state(() => true), 'recuperada');
  assert.deepEqual(back.state.drawn, saved.bag.slice(0, saved.drawnCount));
  await ask(ana2, { t: 'join', code, token: me.token }, state(() => true), 'vuelta');
  assert.deepEqual(ana2.last.me.cards, me.cards);
});

test('el bombo espera si se cae la tele y sigue cuando vuelve', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const port = await srv.listen(0);
  const { host, players: [ana], code } = await setup(port, ['Ana']);
  await ask(host, { t: 'start' }, state((s) => s.drawn.length === 1), 'bola');
  const { hostToken } = host.last.snapshot;
  const gone = ana.until(state((s) => !s.hostOnline), 'tele caída');
  host.ws.close();
  await gone;
  assert.equal(srv.rooms.get(code).nextAt, 0);
  const host2 = await client(port);
  await ask(host2, { t: 'host', code, token: hostToken }, state((s) => s.hostOnline && s.nextIn !== null), 'reanudada');
});

test('un jugador no puede usar los controles de la tele y los mensajes raros no tumban nada', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const { host, players: [ana], code } = await setup(await srv.listen(0), ['Ana']);
  for (const m of [{ t: 'start' }, { t: 'close' }, { t: 'constructor' }, { t: 'marks', round: 1, marks: 'x' }, { t: 'claim' }, null, 7]) ana.send(m);
  await ask(ana, { t: 'ping' }, (m) => m.t === 'pong', 'pong');
  assert.equal(srv.rooms.get(code).phase, 'lobby');
  assert.equal(ana.last.me.token.length, 32);
  assert.ok(!JSON.stringify(ana.last).includes(host.last.snapshot.hostToken), 'el jugador no recibe la clave de la tele');
  assert.ok(!('bag' in ana.last.state), 'ni el orden de las bolas que faltan');
});

test('cada jugador elige de 1 a 4 cartones y la tele pone el máximo', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const { host, players: [ana, leo] } = await setup(await srv.listen(0), ['Ana', 'Leo']);
  const has = (n) => (m) => m.t === 'state' && m.me.cards.length === n;
  const first = ana.last.me.cards[0];
  await ask(ana, { t: 'cards', n: 4 }, has(4), 'cuatro cartones');
  assert.deepEqual(ana.last.me.cards[0], first, 'conserva el que ya tenía');
  assert.equal(new Set(ana.last.me.cards.map(String)).size, 4);
  assert.equal(leo.last.me.cards.length, 1, 'a los demás no les cambia');
  for (const n of [0, 5, 2.5, '3']) ana.send({ t: 'cards', n });
  await ask(ana, { t: 'ping' }, (m) => m.t === 'pong', 'pong');
  assert.equal(ana.last.me.cards.length, 4);

  const limited = ana.until(has(2), 'máximo 2');
  const { state: s } = await ask(host, { t: 'settings', patch: { maxCards: 2, interval: 1, prizeBingo: '  Una   cena ', raro: 1 } }, state((x) => x.settings.maxCards === 2), 'ajustes');
  await limited;
  assert.deepEqual(s.settings, { interval: 7000, maxCards: 2, nicknames: true, tension: true, prizeLine: '', prizeBingo: 'Una cena' });

  await ask(host, { t: 'start' }, state((x) => x.phase === 'playing'), 'inicio');
  await ask(ana, { t: 'cards', n: 1 }, (m) => m.t === 'state' && m.me.want === 1, 'para la siguiente');
  assert.equal(ana.last.me.cards.length, 2, 'a media partida no cambian');
  await ask(host, { t: 'newRound' }, state((x) => x.round === 2), 'ronda 2');
  await ask(ana, { t: 'ping' }, (m) => m.t === 'pong', 'pong');
  assert.equal(ana.last.me.cards.length, 1);
});

test('reacciones: llegan a la tele con límite de frecuencia', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const { host, players: [ana] } = await setup(await srv.listen(0), ['Ana']);
  ana.send({ t: 'react', i: 99 });
  for (let i = 0; i < 5; i++) ana.send({ t: 'react', i: 2 });
  await ask(ana, { t: 'ping' }, (m) => m.t === 'pong', 'pong');
  await ask(host, { t: 'ping' }, (m) => m.t === 'pong', 'pong');
  assert.deepEqual(host.log.filter((m) => m.t === 'react'), [{ t: 'react', i: 2, name: 'Ana' }]);
});

test('marcador y emoción: suma victorias y avisa de a quién le falta una', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const { host, players: [ana], code } = await setup(await srv.listen(0), ['Ana']);
  const room = srv.rooms.get(code), mine = numbers(ana);
  await ask(host, { t: 'start' }, state((s) => s.phase === 'playing'), 'inicio');
  room.setPaused(true);
  const others = room.bag.filter((n) => !mine.includes(n));
  room.bag = [...mine, ...others];
  room.drawnCount = 13;
  const p = host.until(state((s) => s.drawn.length === 14), '14');
  room.draw();
  assert.deepEqual((await p).state.near, { kind: 'bingo', ids: [1] });
  room.draw();
  await ask(ana, { t: 'claim', kind: 'bingo', round: 1, marks: mine }, (m) => m.t === 'claim', 'bingo');
  assert.deepEqual(room.publicState().players[0].wins, { line: 0, bingo: 1 });
});
