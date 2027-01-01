import { $, store, connect, paintBall, paintRecent, paintBoard, buildCard, keepAwake } from './comun.js';

const code = location.pathname.split('/').pop().toUpperCase();
const KEY = `bingo:jugador:${code}`;
let token = store.get(KEY), pendingName = null;
let state = null, me = null, marks = new Set(), cardKey = '', wasEnded = false;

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
  const key = `${state.round}:${me.card}`;
  if (key !== cardKey) { // solo entonces mandan las marcas del servidor; si no, pisarían un toque reciente
    cardKey = key;
    marks = new Set(me.marks);
    $('card').replaceChildren(buildCard(me.card, marks, toggle));
    $('message').textContent = wasEnded ? 'Partida nueva, cartón nuevo.' : '';
  }
  wasEnded = state.phase === 'ended';
  $('owner').textContent = me.name;
  $('round').textContent = `Partida ${state.round}`;
  const last = state.drawn.at(-1);
  if ($('ball').textContent !== String(last ?? '')) paintBall($('ball'), last);
  $('ball').classList.toggle('empty', !last);
  paintRecent($('recent'), state.drawn, 5);
  paintBoard($('board'), state.drawn);
  $('status').textContent = statusText();
  $('play').classList.toggle('won', state.bingoWinners.includes(me.id));
  renderClaims();
}

function statusText() {
  const names = (ids) => new Intl.ListFormat('es').format(ids.map((id) => id === me.id ? 'tú' : state.players.find((p) => p.id === id)?.name ?? ''));
  if (state.phase === 'lobby') return 'Este es tu cartón. Espera a que empiece la partida.';
  if (state.phase === 'ended') return state.bingoWinners.includes(me.id) ? '¡Bingo! ¡Has ganado!' : `Bingo de ${names(state.bingoWinners)}. Ahora llegan cartones nuevos.`;
  if (!state.hostOnline) return 'Esperando a la tele…';
  if (state.drawn.length === 90) return 'Han salido todas las bolas. ¡Revisa tu cartón!';
  if (state.paused) return 'En pausa';
  if (state.lineWinners.length) return `Línea: ${names(state.lineWinners)}. ¡A por el bingo!`;
  return 'Toca los números que salgan';
}

const rows = () => me.card.map((r) => r.filter(Boolean));
function renderClaims() {
  const full = rows().filter((r) => r.every((n) => marks.has(n))).length;
  const playing = state.phase === 'playing';
  $('line').disabled = !(playing && state.lineOpen && full > 0 && !state.lineWinners.includes(me.id));
  $('bingo').disabled = !(state.phase !== 'lobby' && full === 3 && !state.bingoWinners.includes(me.id));
  $('line').textContent = playing && !state.lineOpen ? 'Línea cantada' : '¡Línea!';
}

function toggle(n) {
  if (state.phase === 'lobby') { $('message').textContent = 'Podrás marcar cuando empiece la partida.'; return; }
  marks.has(n) ? marks.delete(n) : marks.add(n);
  $('message').textContent = '';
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
if (!token) showJoin();
keepAwake();
