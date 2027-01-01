// Una sala: jugadores, partida en curso y temporizador del bombo.
import { randomBytes } from 'node:crypto';
import { TOTAL_BALLS, shuffle, createUniqueCard, checkClaim, missing, isValidCard } from './game.js';

export const SPEEDS = [5000, 7000, 10000]; // la animación del bombo más la voz necesitan unos 4 s
export const MAX_PLAYERS = 60;
export const MAX_CARDS = 4;
export const DEFAULT_TIMES = { firstBall: 5000, lineHold: 10000, nextRound: 25000, claimCooldown: 2000, reactCooldown: 600 };
export const DEFAULT_SETTINGS = { interval: SPEEDS[1], maxCards: MAX_CARDS, nicknames: true, tension: true, prizeLine: '', prizeBingo: '' };

const newToken = () => randomBytes(16).toString('hex');
const isBall = (n) => Number.isInteger(n) && n >= 1 && n <= TOTAL_BALLS;
const isBallList = (a) => Array.isArray(a) && a.every(isBall) && new Set(a).size === a.length;
const isToken = (s) => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
const cleanText = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
export const cleanName = (s) => cleanText(s, 16);

const isCardCount = (v) => Number.isInteger(v) && v >= 1 && v <= MAX_CARDS;

const settingRules = {
  interval: (v) => SPEEDS.includes(v),
  maxCards: (v) => isCardCount(v),
  nicknames: (v) => typeof v === 'boolean',
  tension: (v) => typeof v === 'boolean',
  prizeLine: (v) => typeof v === 'string',
  prizeBingo: (v) => typeof v === 'string',
};

export class Room {
  constructor(code, { onChange = () => {}, times = DEFAULT_TIMES } = {}) {
    Object.assign(this, { code, onChange, times });
    this.hostToken = newToken();
    this.hostOnline = false;
    this.players = new Map(); // id -> { id, token, name, want, cards, marks, wins, sockets, lastClaim, lastReact }
    this.nextId = 1;
    this.round = 1;
    this.settings = { ...DEFAULT_SETTINGS };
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

  /** Cartones nuevos: ninguno lo tiene otra persona ni lo tuvo él en la partida anterior. */
  deal(player) {
    const old = player.cards;
    player.cards = [];
    player.marks = [];
    this.fitCards(player, old);
  }

  /** Ajusta el número de cartones a los que quiere el jugador sin cambiarle los que ya tiene. */
  fitCards(player, avoid = []) {
    const wanted = Math.min(player.want, this.settings.maxCards);
    player.cards.length = Math.min(player.cards.length, wanted);
    const used = [...avoid, ...player.cards, ...[...this.players.values()].flatMap((p) => p.cards)];
    while (player.cards.length < wanted) {
      const card = createUniqueCard(used);
      used.push(card);
      player.cards.push(card);
    }
  }

  /** El jugador elige cuántos cartones quiere. A media partida vale para la siguiente. */
  setCardCount(player, n) {
    if (!isCardCount(n)) return;
    player.want = n;
    if (this.phase === 'lobby') this.fitCards(player);
    this.changed();
  }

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
    const player = { id: this.nextId++, token: newToken(), name: unique, want: 1, cards: [], marks: [], wins: { line: 0, bingo: 0 }, sockets: 0, lastClaim: 0, lastReact: 0 };
    this.deal(player);
    this.players.set(player.id, player);
    return player;
  }

  setMarks(player, marks) {
    if (!isBallList(marks)) return false;
    const own = new Set(player.cards.flat(2));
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

    const result = checkClaim(kind, player.cards, player.marks, this.drawn);
    if (!result.ok) {
      this.changed({ type: 'false', kind, name: player.name });
      return { ...result, reason: 'wrong' };
    }
    const first = winners.length === 0;
    winners.push(player.id);
    player.wins[kind]++;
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
    this.schedule(this.settings.interval);
    this.changed();
  }

  setPaused(paused) {
    if (this.phase !== 'playing' || this.paused === paused) return;
    this.paused = paused;
    this.schedule(1000);
    this.changed();
  }

  /** Cambia solo los ajustes válidos. El ritmo se aplica a partir de la bola siguiente. */
  setSettings(patch) {
    if (!patch || typeof patch !== 'object') return;
    for (const [key, valid] of Object.entries(settingRules)) {
      if (!Object.hasOwn(patch, key) || !valid(patch[key])) continue;
      this.settings[key] = typeof patch[key] === 'string' ? cleanText(patch[key], 32) : patch[key];
    }
    // Un máximo nuevo no quita cartones a media partida: cuenta a partir de la siguiente.
    if (this.phase === 'lobby') for (const p of this.players.values()) this.fitCards(p);
    this.changed();
  }

  canReact(player) {
    const now = Date.now();
    if (now - player.lastReact < this.times.reactCooldown) return false;
    player.lastReact = now;
    return true;
  }

  /** Cartones nuevos para todos y vuelta a la sala de espera. */
  newRound() {
    this.resetGame();
    this.round++;
    for (const p of this.players.values()) this.deal(p);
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

  /** A quién le falta un solo número: para el bingo o, si no hay nadie, para la línea. */
  near() {
    if (this.phase !== 'playing' || !this.settings.tension) return null;
    const { drawn } = this;
    for (const kind of this.lineWinners.length ? ['bingo'] : ['bingo', 'line']) {
      const ids = [...this.players.values()].filter((p) => missing(kind, p.cards, drawn) === 1).map((p) => p.id);
      if (ids.length) return { kind, ids };
    }
    return null;
  }

  // --- Lo que ve cada uno ---
  publicState() {
    return {
      code: this.code, phase: this.phase, round: this.round, paused: this.paused, hostOnline: this.hostOnline,
      settings: this.settings, drawn: this.drawn, near: this.near(),
      nextIn: this.nextAt ? Math.max(0, this.nextAt - Date.now()) : null,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, online: p.sockets > 0, cards: p.cards.length, wins: p.wins })),
      lineWinners: this.lineWinners,
      lineOpen: this.phase === 'playing' && (!this.lineWinners.length || this.lineAt === this.drawnCount),
      bingoWinners: this.bingoWinners, event: this.event,
    };
  }

  // --- Copia de seguridad: la guarda el navegador de la tele por si el servidor se reinicia ---
  snapshot() {
    const { code, hostToken, nextId, round, settings, phase, paused, bag, drawnCount, lineWinners, lineAt, bingoWinners, eventSeq } = this;
    return {
      code, hostToken, nextId, round, settings, phase, paused, bag, drawnCount, lineWinners, lineAt, bingoWinners, eventSeq,
      players: [...this.players.values()].map(({ id, token, name, want, cards, marks, wins }) => ({ id, token, name, want, cards, marks, wins })),
    };
  }

  /** Reconstruye una sala. Viene de un navegador, así que se valida entera; null si algo no cuadra. */
  static restore(s, options) {
    const count = (n) => Number.isInteger(n) && n >= 0;
    const ids = new Set(Array.isArray(s?.players) ? s.players.map((p) => p?.id) : []);
    const winners = (a) => Array.isArray(a) && a.every((id) => ids.has(id));
    const valid = s && typeof s === 'object' && isToken(s.hostToken)
      && count(s.nextId) && count(s.round) && count(s.lineAt) && count(s.eventSeq)
      && s.settings && Object.entries(settingRules).every(([k, ok]) => ok(s.settings[k])) && ['lobby', 'playing', 'ended'].includes(s.phase) && typeof s.paused === 'boolean'
      && isBallList(s.bag) && s.bag.length === TOTAL_BALLS && count(s.drawnCount) && s.drawnCount <= TOTAL_BALLS
      && Array.isArray(s.players) && s.players.length <= MAX_PLAYERS && ids.size === s.players.length
      && s.players.every((p) => p && count(p.id) && p.id < s.nextId && isToken(p.token) && cleanName(p.name) === p.name && Array.isArray(p.cards) && isCardCount(p.cards.length) && isCardCount(p.want)
        && p.cards.every(isValidCard) && isBallList(p.marks) && count(p.wins?.line) && count(p.wins?.bingo))
      && winners(s.lineWinners) && winners(s.bingoWinners);
    if (!valid) return null;
    const room = new Room(s.code, options);
    for (const k of ['hostToken', 'nextId', 'round', 'phase', 'paused', 'bag', 'drawnCount', 'lineWinners', 'lineAt', 'bingoWinners', 'eventSeq']) room[k] = s[k];
    for (const key of Object.keys(settingRules)) room.settings[key] = typeof s.settings[key] === 'string' ? cleanText(s.settings[key], 32) : s.settings[key];
    for (const { id, token, name, want, cards, marks, wins } of s.players) {
      room.players.set(id, { id, token, name, want, cards, marks, wins: { line: wins.line, bingo: wins.bingo }, sockets: 0, lastClaim: 0, lastReact: 0 });
    }
    return room;
  }

  destroy() { clearTimeout(this.timer); }
}
