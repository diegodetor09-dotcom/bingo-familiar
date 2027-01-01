import { $, el, store, connect, paintBall, paintRecent, paintBoard, buildCard, keepAwake } from './comun.js';
import { say, setMuted, hasVoice, ballText } from './voz.js';

const KEY = 'bingo:tele';
let saved = store.get(KEY); // { code, token, snapshot }: permite seguir tras recargar o si el servidor se reinicia
let state = null, snapshot = null, seenEvent = null, seenBalls = 0, seenRound = 0, muted = false;
let bannerTimer, toastTimer;

const net = connect({
  hello: () => saved ? { t: 'host', ...saved } : { t: 'create' },
  onMessage(m) {
    if (m.t === 'error') {
      if (m.reason === 'noroom') { saved = null; store.del(KEY); net.send({ t: 'create' }); }
      else showNet('Ahora mismo hay demasiadas salas abiertas. Prueba en unos minutos.');
      return;
    }
    if (m.t !== 'state') return;
    showNet('');
    ({ state, snapshot } = m);
    saved = { code: state.code, token: snapshot.hostToken, snapshot };
    store.set(KEY, saved);
    render();
  },
  onDown(code) {
    if (code === 4001) { showNet('El bombo se ha abierto en otra pantalla. Recarga esta página para traerlo aquí.'); return false; }
    if (code === 4004) { saved = null; store.del(KEY); location.reload(); return false; }
    showNet('Sin conexión. Reconectando…');
  },
});

function showNet(text) { $('net').textContent = text; $('net').hidden = !text; }
const nameOf = (id) => state.players.find((p) => p.id === id)?.name ?? '';
const list = new Intl.ListFormat('es');

function render() {
  const lobby = state.phase === 'lobby';
  $('lobby').hidden = !lobby;
  $('game').hidden = lobby;
  for (const id of ['qr', 'miniQr']) {
    const src = `/qr/${state.code}.svg`;
    if ($(id).getAttribute('src') !== src) $(id).src = src;
  }
  $('code').textContent = $('miniCode').textContent = state.code;
  $('site').textContent = location.host;
  if (lobby) renderLobby(); else renderGame();
  announce();
  renderEnd();
}

function renderLobby() {
  const n = state.players.length;
  $('count').textContent = n === 0 ? 'Todavía no ha entrado nadie.' : `${n} ${n === 1 ? 'jugador' : 'jugadores'}. Partida ${state.round}.`;
  $('start').disabled = n === 0;
  $('lobbyPlayers').replaceChildren(...state.players.map((p) => {
    const li = el('li', p.online ? '' : 'off', p.name);
    const x = el('button', 'remove', '×');
    x.setAttribute('aria-label', `Quitar a ${p.name}`);
    x.onclick = () => net.send({ t: 'remove', id: p.id });
    li.append(x);
    return li;
  }));
}

function renderGame() {
  const { drawn } = state;
  if ($('ball').textContent !== String(drawn.at(-1) ?? '')) paintBall($('ball'), drawn.at(-1));
  paintRecent($('recent'), drawn, 4);
  paintBoard($('board'), drawn);
  const line = state.lineWinners.length ? `Línea: ${list.format(state.lineWinners.map(nameOf))}` : 'Se juega línea y bingo';
  $('status').textContent = drawn.length === 90 ? 'Han salido todas las bolas. ¡Revisad los cartones!' : state.paused ? 'En pausa' : `${drawn.length} de 90 bolas. ${line}`;
  $('pause').textContent = state.paused ? 'Seguir' : 'Pausar';
  $('speed').value = String(state.interval);
  $('gamePlayers').replaceChildren(...state.players.map((p) => el('li', p.online ? '' : 'off', p.name)));
}

/** Voz y carteles: solo para lo que pasa ahora, no para lo que ya había al cargar la página. */
function announce() {
  const firstLoad = seenEvent === null;
  const fresh = !firstLoad && state.event && state.event.seq !== seenEvent ? state.event : null;
  const newBall = !firstLoad && seenRound === state.round && state.drawn.length > seenBalls;
  seenEvent = state.event?.seq ?? 0;
  seenBalls = state.drawn.length;
  seenRound = state.round;
  if (fresh?.type === 'line') {
    const names = list.format(state.lineWinners.map(nameOf));
    say(`¡Línea de ${names}! Seguimos para bingo.`);
    showBanner('¡Línea!', names, 'Seguimos para bingo');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { if (state.phase !== 'ended') $('banner').hidden = true; }, 6000);
  }
  if (fresh?.type === 'bingo') say(`¡Bingo! ¡Ha ganado ${list.format(state.bingoWinners.map(nameOf))}!`);
  if (fresh?.type === 'false') {
    $('toast').textContent = `${fresh.name} ha cantado ${fresh.kind === 'line' ? 'línea' : 'bingo'}… ¡pero no!`;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
  }
  if (newBall) say(ballText(state.drawn.at(-1)));
}

function showBanner(kind, name, next) {
  $('bannerKind').textContent = kind;
  $('bannerName').textContent = name;
  $('bannerNext').textContent = next;
  $('bannerCard').replaceChildren();
  $('next').hidden = true;
  $('banner').hidden = false;
}

let roundEndsAt = 0;
function renderEnd() {
  if (state.phase !== 'ended') { if (state.phase === 'lobby') $('banner').hidden = true; return; }
  clearTimeout(bannerTimer);
  showBanner('¡Bingo!', list.format(state.bingoWinners.map(nameOf)), '');
  const winner = snapshot.players.find((p) => p.id === state.bingoWinners[0]);
  if (winner) $('bannerCard').append(buildCard(winner.card, new Set(winner.marks)));
  $('next').hidden = false;
  roundEndsAt = Date.now() + (state.nextIn ?? 0);
  tick();
}
function tick() {
  if (state?.phase === 'ended') $('bannerNext').textContent = `Cartones nuevos en ${Math.max(0, Math.ceil((roundEndsAt - Date.now()) / 1000))} s`;
}
setInterval(tick, 500);

// say() dentro del propio clic: iPhone y iPad solo dejan hablar si la primera vez lo pide una pulsación.
$('start').onclick = () => { say('¡Empezamos! Mucha suerte a todos.'); net.send({ t: 'start' }); };
$('testVoice').onclick = () => {
  say(ballText(22));
  $('voiceNote').hidden = hasVoice();
  $('voiceNote').textContent = 'Este dispositivo no tiene voz en español. Instálala en sus ajustes o abre el bombo en Chrome, Edge o Safari.';
};
$('closeRoom').onclick = () => { if (confirm('¿Cerrar esta sala y abrir otra? Todos tendrán que escanear el QR nuevo.')) net.send({ t: 'close' }); };
$('pause').onclick = () => net.send({ t: state.paused ? 'resume' : 'pause' });
$('speed').onchange = (e) => net.send({ t: 'speed', ms: Number(e.target.value) });
$('mute').onclick = () => {
  muted = !muted;
  setMuted(muted);
  $('mute').textContent = muted ? 'Poner voz' : 'Quitar voz';
  $('mute').setAttribute('aria-pressed', muted);
};
$('finish').onclick = () => { if (confirm('¿Terminar la partida y repartir cartones nuevos?')) net.send({ t: 'newRound' }); };
$('next').onclick = () => net.send({ t: 'newRound' });
if (!document.documentElement.requestFullscreen) $('full').hidden = true; // el iPhone no lo permite
$('full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch((err) => console.warn('Pantalla completa', err));
keepAwake();
