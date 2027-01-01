import { $, el, store, connect, paintBall, paintRecent, paintBoard, buildCard, paintMarks, keepAwake, REACTIONS, REVEAL_MS } from './comun.js';
import { confetti } from './confeti.js';

const code = location.pathname.split('/').pop().toUpperCase();
const KEY = `bingo:jugador:${code}`;
let token = store.get(KEY), pendingName = null;
let state = null, me = null, marks = new Set(), cardKey = '', wasEnded = false;
let shown = 0, shownRound = 0, revealTimer = null; // bolas que ya se han visto en la tele
const prefs = { ink: 0, hint: false, ...store.get('bingo:gustos') };

const net = connect({
  hello: () => token || pendingName ? { t: 'join', code, token, name: pendingName ?? '' } : null,
  onMessage(m) {
    if (m.t === 'state') {
      showNet('');
      state = m.state;
      me = m.me;
      token = me.token;
      store.set(KEY, token);
      render();
    } else if (m.t === 'claim') showClaim(m);
    else if (m.t === 'error') showError(m.reason);
  },
  onDown(closeCode) {
    if (closeCode === 4003) return leave('Te han quitado de la sala. Puedes volver a entrar.');
    if (closeCode === 4004) { showNet('La sala se ha cerrado. Escanea el QR nuevo de la tele.'); return false; }
    showNet('Sin conexión. Reconectando…');
  },
});

function showNet(text) { $('net').textContent = text; $('net').hidden = !text; }
function showJoin(error = '') {
  $('join').hidden = false;
  $('play').hidden = true;
  $('joinError').textContent = error;
  $('name').value ||= store.get('bingo:nombre') ?? '';
}
function leave(text) {
  token = null;
  pendingName = null;
  cardKey = '';
  store.del(KEY);
  showJoin(text);
}

function showError(reason) {
  if (reason === 'name') return leave('Escribe tu nombre para entrar.');
  if (reason === 'full') return leave('La sala está llena.');
  // Sin sala: si el servidor se ha reiniciado, la tele la recupera sola en unos segundos.
  showNet(`No encuentro la sala ${code}. Esperando a la tele… Si no aparece, escanea el QR otra vez.`);
  setTimeout(() => net.send({ t: 'join', code, token, name: pendingName ?? store.get('bingo:nombre') ?? '' }), 3000);
}

function render() {
  $('join').hidden = true;
  $('play').hidden = false;
  const key = `${state.round}:${me.cards}`;
  if (key !== cardKey) { // solo entonces mandan las marcas del servidor; si no, pisarían un toque reciente
    cardKey = key;
    marks = new Set(me.marks);
    $('cards').replaceChildren(...me.cards.map((c) => buildCard(c, { all: me.cards, owner: me.name, round: state.round, onToggle: toggle })));
    $('cards').dataset.count = me.cards.length;
    $('message').textContent = wasEnded ? 'Partida nueva, cartones nuevos.' : '';
  }
  const won = state.bingoWinners.includes(me.id);
  if (won && !$('play').classList.contains('won')) confetti(document.body, 150, 6);
  $('play').classList.toggle('won', won);
  wasEnded = state.phase === 'ended';
  trackBalls();
  renderBalls();
  renderCounts();
  $('status').textContent = statusText();
  renderClaims();
}

/** La bola nueva espera a que salga del bombo en la tele. */
function trackBalls() {
  const { drawn, round, phase } = state;
  if (shownRound === round && phase === 'playing' && drawn.length === shown + 1) {
    revealTimer ??= setTimeout(() => { revealTimer = null; shown++; renderBalls(); if (state.drawn.length > shown) trackBalls(); }, REVEAL_MS);
    return;
  }
  clearTimeout(revealTimer);
  revealTimer = null;
  shown = drawn.length;
  shownRound = round;
}
function renderBalls() {
  const drawn = state.drawn.slice(0, shown), last = drawn.at(-1);
  if ($('ball').textContent !== String(last ?? '')) paintBall($('ball'), last);
  $('ball').classList.toggle('empty', !last);
  paintRecent($('recent'), drawn, 5);
  paintBoard($('board'), drawn);
  refreshMarks();
}
function refreshMarks() {
  // La pista no señala la última bola: primero hay que intentar verla uno mismo.
  const late = prefs.hint && state.phase === 'playing' ? state.drawn.slice(0, Math.max(0, shown - 1)) : [];
  paintMarks($('cards'), marks, new Set(late));
}

function renderCounts() {
  const max = state.settings.maxCards, now = Math.min(me.want, max);
  $('howMany').hidden = state.phase !== 'lobby' || max === 1;
  $('counts').replaceChildren(...Array.from({ length: max }, (_, i) => {
    const b = el('button', 'btn', i + 1);
    b.type = 'button';
    b.setAttribute('aria-pressed', i + 1 === now);
    b.onclick = () => net.send({ t: 'cards', n: i + 1 });
    return b;
  }));
}

function statusText() {
  const names = (ids) => new Intl.ListFormat('es').format(ids.map((id) => id === me.id ? 'tú' : state.players.find((p) => p.id === id)?.name ?? ''));
  if (state.phase === 'lobby') return me.cards.length === 1 ? 'Este es tu cartón. Enseguida empezamos.' : 'Estos son tus cartones. Enseguida empezamos.';
  if (state.phase === 'ended') return state.bingoWinners.includes(me.id) ? '¡Bingo! ¡Has ganado!' : `Bingo de ${names(state.bingoWinners)}. Ahora llegan cartones nuevos.`;
  if (!state.hostOnline) return 'Esperando a la tele…';
  if (state.drawn.length === 90) return 'Han salido todas las bolas. ¡Revisa tus cartones!';
  if (state.paused) return 'En pausa';
  if (state.lineWinners.length) return `Línea: ${names(state.lineWinners)}. ¡A por el bingo!`;
  return state.drawn.length ? 'Toca los números que salgan' : '¡Empezamos! Mucha suerte';
}

function renderClaims() {
  const done = me.cards.map((c) => c.filter((r) => r.every((n) => !n || marks.has(n))).length);
  const full = Math.max(...done); // filas completas del cartón que mejor va
  const playing = state.phase === 'playing';
  $('line').disabled = !(playing && state.lineOpen && full > 0 && !state.lineWinners.includes(me.id));
  $('bingo').disabled = !(state.phase !== 'lobby' && full === 3 && !state.bingoWinners.includes(me.id));
  $('line').textContent = playing && !state.lineOpen ? 'Línea cantada' : '¡Línea!';
}

function toggle(n) {
  if (state.phase === 'lobby') { $('message').textContent = 'Podrás marcar cuando empiece la partida.'; return; }
  marks.has(n) ? marks.delete(n) : marks.add(n);
  navigator.vibrate?.(12);
  $('message').textContent = '';
  refreshMarks();
  net.send({ t: 'marks', round: state.round, marks: [...marks] });
  renderClaims();
}

function claim(kind) {
  if (!net.send({ t: 'claim', kind, round: state.round, marks: [...marks] })) $('message').textContent = 'Sin conexión. Inténtalo en un momento.';
}

function showClaim(r) {
  const what = r.kind === 'line' ? 'línea' : 'bingo';
  if (r.ok) { $('message').textContent = `¡Correcto! Has cantado ${what}.`; navigator.vibrate?.([120, 60, 200]); return; }
  $('message').textContent = r.reason === 'late' ? 'La línea ya se ha cantado.'
    : r.reason === 'wait' ? 'Espera un par de segundos y vuelve a cantar.'
    : r.reason === 'wrong' ? `No hay ${what}: ${r.notDrawn.length ? `no ha salido ${new Intl.ListFormat('es').format(r.notDrawn.map((n) => `el ${n}`))}` : 'te faltan números por marcar'}.`
    : 'Ahora no se puede cantar.';
}

$('line').onclick = () => claim('line');
$('bingo').onclick = () => claim('bingo');
$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  pendingName = $('name').value.trim();
  if (!pendingName) { $('joinError').textContent = 'Escribe tu nombre para entrar.'; return; }
  store.set('bingo:nombre', pendingName);
  // Si aún no hay conexión, hello() mandará este mismo nombre al conectar.
  net.send({ t: 'join', code, name: pendingName });
});

$('reacts').append(...REACTIONS.map((emoji, i) => {
  const b = el('button', '', emoji);
  b.onclick = () => {
    net.send({ t: 'react', i });
    b.classList.remove('sent'); void b.offsetWidth; b.classList.add('sent');
  };
  return b;
}));
const INKS = ['Rojo', 'Azul', 'Verde', 'Morado', 'Naranja'];
function applyPrefs() {
  document.body.dataset.ink = prefs.ink;
  [...$('inks').children].forEach((b, i) => b.setAttribute('aria-pressed', i === prefs.ink));
  $('hint').checked = prefs.hint;
  store.set('bingo:gustos', prefs);
}
$('inks').append(...INKS.map((name, i) => {
  const b = el('button', `ink ink${i}`);
  b.setAttribute('aria-label', `Rotulador ${name.toLowerCase()}`);
  b.onclick = () => { prefs.ink = i; applyPrefs(); };
  return b;
}));
$('hint').onchange = (e) => { prefs.hint = e.target.checked; applyPrefs(); if (state) refreshMarks(); };
applyPrefs();
if (!token) showJoin();
keepAwake();
