import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createBingoServer } from '../server.js';

const times = { firstBall: 5, lineHold: 300, nextRound: 400, claimCooldown: 0 };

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
const numbers = (p) => p.last.me.card.flat().filter(Boolean);

test('partida completa: línea, empate, bingo y cartones nuevos', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const port = await srv.listen(0);
  const { host, players: [ana, leo], code } = await setup(port, ['Ana', 'Ana']);
  assert.equal(leo.last.me.name, 'Ana 2');
  const room = srv.rooms.get(code);
  const before = [ana, leo].map((p) => String(p.last.me.card));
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
  [ana, leo].forEach((p, i) => { assert.notEqual(String(p.last.me.card), before[i]); assert.deepEqual(p.last.me.marks, []); });
});

test('línea cantada tras la bola siguiente llega tarde', async (t) => {
  const srv = createBingoServer({ times });
  t.after(() => srv.close());
  const { host, players: [a, b], code } = await setup(await srv.listen(0), ['A', 'B']);
  const room = srv.rooms.get(code);
  await ask(host, { t: 'start' }, state((s) => s.phase === 'playing'), 'inicio');
  while (room.drawnCount < 89) room.draw();
  const row = a.last.me.card.find((r) => r.filter(Boolean).every((n) => room.drawn.includes(n))).filter(Boolean);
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
  assert.deepEqual(ana2.last.me.card, me.card);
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
