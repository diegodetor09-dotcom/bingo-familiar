// Una sala: jugadores, partida en curso y temporizador del bombo.
import { randomBytes } from 'node:crypto';
import { TOTAL_BALLS, shuffle, createUniqueCard, checkClaim, isValidCard } from './game.js';

export const SPEEDS = [4000, 6000, 9000];
export const MAX_PLAYERS = 60;
export const DEFAULT_TIMES = { firstBall: 3000, lineHold: 9000, nextRound: 20000, claimCooldown: 2000 };

const newToken = () => randomBytes(16).toString('hex');
const isBall = (n) => Number.isInteger(n) && n >= 1 && n <= TOTAL_BALLS;
const isBallList = (a) => Array.isArray(a) && a.every(isBall) && new Set(a).size === a.length;
const isToken = (s) => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);

export class Room {
  constructor(code, { onChange = () => {}, times = DEFAULT_TIMES } = {}) {
    Object.assign(this, { code, onChange, times });
    this.hostToken = newToken();
    this.hostOnline = false;
    this.players = new Map(); // id -> { id, token, name, card, marks, sockets, lastClaim }
    this.nextId = 1;
    this.round = 1;
    this.interval = SPEEDS[1];
    this.event = null; // último suceso que la tele debe anunciar
    this.eventSeq = 0;
    this.touchedAt = Date.now();
    this.resetGame();
  }

  resetGame() {
    clearTimeout(this.timer);
    this.phase = 'lobby'; // lobby -> playing -> ended -> lobby
    this.paused = false;
    this.bag = shuffle(Array.from({ length: TOTAL_BALLS }, (_, i) => i + 1));
    this.drawnCount = 0;
    this.lineWinners = [];
    this.lineAt = 0; // nº de bolas que habían salido al cantarse la línea
    this.bingoWinners = [];
    this.nextAt = 0;
  }

  get drawn() { return this.bag.slice(0, this.drawnCount); }
  cards() { return [...this.players.values()].map((p) => p.card); }

  changed(event) {
    if (event) this.event = { seq: ++this.eventSeq, ...event };
    this.touchedAt = Date.now();
    this.onChange(this);
  }

  /** Programa lo siguiente que toca. Sin la tele conectada el bombo espera: nadie oiría las bolas. */
  schedule(delay) {
    clearTimeout(this.timer);
    this.nextAt = 0;
    let action = null;
    if (this.phase === 'playing' && !this.paused && this.hostOnline && this.drawnCount < TOTAL_BALLS) action = () => this.draw();
    if (this.phase === 'ended') action = () => this.newRound();
    if (!action) return;
    this.nextAt = Date.now() + delay;
    this.timer = setTimeout(action, delay);
  }

  // --- Jugadores ---
  join(name, token) {
    const known = [...this.players.values()].find((p) => p.token === token);
    if (known) return known;
    if (this.players.size >= MAX_PLAYERS) return null;
    const base = cleanName(name);
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    let unique = base;
    for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${base} ${i}`;
    const player = { id: this.nextId++, token: newToken(), name: unique, card: createUniqueCard(this.cards()), marks: [], sockets: 0, lastClaim: 0 };
    this.players.set(player.id, player);
    return player;
  }

  setMarks(player, marks) {
    if (!isBallList(marks)) return false;
    const own = new Set(player.card.flat());
    player.marks = marks.filter((n) => own.has(n));
    return true;
  }

  claim(player, kind) {
    if (this.phase === 'lobby') return { ok: false, reason: 'not-playing' };
    const now = Date.now();
    if (now - player.lastClaim < this.times.claimCooldown) return { ok: false, reason: 'wait' };
    player.lastClaim = now;

    const winners = kind === 'line' ? this.lineWinners : this.bingoWinners;
    if (winners.includes(player.id)) return { ok: true };
    // Empates: quien cante antes de que salga la bola siguiente también gana.
    if (kind === 'line' && (this.phase === 'ended' || (winners.length && this.lineAt !== this.drawnCount))) return { ok: false, reason: 'late' };

    const result = checkClaim(kind, player.card, player.marks, this.drawn);
    if (!result.ok) {
      this.changed({ type: 'false', kind, name: player.name });
      return { ...result, reason: 'wrong' };
    }
    const first = winners.length === 0;
    winners.push(player.id);
    if (kind === 'line') {
      this.lineAt = this.drawnCount;
      if (first) this.schedule(this.times.lineHold);
    } else {
      this.phase = 'ended';
      this.paused = false;
      if (first) this.schedule(this.times.nextRound);
    }
    this.changed({ type: kind, name: player.name });
    return { ok: true };
  }

  // --- Controles de la tele ---
  start() {
    if (this.phase !== 'lobby' || this.players.size === 0) return;
    this.phase = 'playing';
    this.schedule(this.times.firstBall);
    this.changed({ type: 'start' });
  }

  draw() {
    this.drawnCount++;
    this.schedule(this.interval);
    this.changed();
  }

  setPaused(paused) {
    if (this.phase !== 'playing' || this.paused === paused) return;
    this.paused = paused;
    this.schedule(1000);
    this.changed();
  }

  setSpeed(ms) {
    if (!SPEEDS.includes(ms)) return;
    this.interval = ms; // se aplica a partir de la bola siguiente
    this.changed();
  }

  /** Cartones nuevos para todos y vuelta a la sala de espera. */
  newRound() {
    this.resetGame();
    this.round++;
    const cards = [];
    for (const p of this.players.values()) {
      p.card = createUniqueCard([...cards, p.card]);
      p.marks = [];
      cards.push(p.card);
    }
    this.changed();
  }

  removePlayer(id) {
    if (this.phase !== 'lobby' || !this.players.delete(id)) return;
    this.changed();
  }

  setHostOnline(online) {
    if (this.hostOnline === online) return;
    this.hostOnline = online;
    if (this.phase === 'playing') this.schedule(2000);
    if (this.phase === 'ended' && !this.nextAt) this.schedule(this.times.nextRound);
    this.changed();
  }

  // --- Lo que ve cada uno ---
  publicState() {
    return {
      code: this.code, phase: this.phase, round: this.round, paused: this.paused, hostOnline: this.hostOnline,
      interval: this.interval, drawn: this.drawn,
      nextIn: this.nextAt ? Math.max(0, this.nextAt - Date.now()) : null,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, online: p.sockets > 0 })),
      lineWinners: this.lineWinners,
      lineOpen: this.phase === 'playing' && (!this.lineWinners.length || this.lineAt === this.drawnCount),
      bingoWinners: this.bingoWinners, event: this.event,
    };
  }

  // --- Copia de seguridad: la guarda el navegador de la tele por si el servidor se reinicia ---
  snapshot() {
    const { code, hostToken, nextId, round, interval, phase, paused, bag, drawnCount, lineWinners, lineAt, bingoWinners, eventSeq } = this;
    return {
      code, hostToken, nextId, round, interval, phase, paused, bag, drawnCount, lineWinners, lineAt, bingoWinners, eventSeq,
      players: [...this.players.values()].map(({ id, token, name, card, marks }) => ({ id, token, name, card, marks })),
    };
  }

  /** Reconstruye una sala. Viene de un navegador, así que se valida entera; null si algo no cuadra. */
  static restore(s, options) {
    const count = (n) => Number.isInteger(n) && n >= 0;
    const ids = new Set(Array.isArray(s?.players) ? s.players.map((p) => p?.id) : []);
    const winners = (a) => Array.isArray(a) && a.every((id) => ids.has(id));
    const valid = s && typeof s === 'object' && isToken(s.hostToken)
      && count(s.nextId) && count(s.round) && count(s.lineAt) && count(s.eventSeq)
      && SPEEDS.includes(s.interval) && ['lobby', 'playing', 'ended'].includes(s.phase) && typeof s.paused === 'boolean'
      && isBallList(s.bag) && s.bag.length === TOTAL_BALLS && count(s.drawnCount) && s.drawnCount <= TOTAL_BALLS
      && Array.isArray(s.players) && s.players.length <= MAX_PLAYERS && ids.size === s.players.length
      && s.players.every((p) => p && count(p.id) && p.id < s.nextId && isToken(p.token) && cleanName(p.name) === p.name && isValidCard(p.card) && isBallList(p.marks))
      && winners(s.lineWinners) && winners(s.bingoWinners);
    if (!valid) return null;
    const room = new Room(s.code, options);
    for (const k of ['hostToken', 'nextId', 'round', 'interval', 'phase', 'paused', 'bag', 'drawnCount', 'lineWinners', 'lineAt', 'bingoWinners', 'eventSeq']) room[k] = s[k];
    for (const { id, token, name, card, marks } of s.players) room.players.set(id, { id, token, name, card, marks, sockets: 0, lastClaim: 0 });
    return room;
  }

  destroy() { clearTimeout(this.timer); }
}
