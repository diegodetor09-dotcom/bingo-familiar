import { $, el, store, connect, paintBall, paintRecent, paintBoard, buildCard, paintMarks, keepAwake, REACTIONS, REVEAL_MS } from './comun.js';
import { say, setMuted, hasVoice, ballText } from './voz.js';
import * as sound from './sonido.js';
import { confetti } from './confeti.js';
import { NICKNAMES } from './apodos.js';

const KEY = 'bingo:tele', LOCAL = 'bingo:tele:sonido';
let saved = store.get(KEY); // { code, token, snapshot }: permite seguir tras recargar o si el servidor se reinicia
const audio = { voice: true, sound: true, ...store.get(LOCAL) };
let state = null, snapshot = null, seenEvent = null, seenNear = '';
let shown = 0, shownRound = 0, revealTimer = null; // bolas que ya ha enseñado el bombo
let bannerTimer, toastTimer, bombo = null;

const net = connect({
  hello: () => saved ? { t: 'host', ...saved } : { t: 'create' },
  onMessage(m) {
    if (m.t === 'react') return floatReaction(m);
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

// El 3D se carga aparte: si el dispositivo no puede con él, se juega igual con la bola en 2D.
import('./bombo.js').then((m) => m.createBombo($('bombo'))).then((b) => {
  bombo = b;
  document.body.classList.add('con3d');
  if (state) { bombo.sync(state.drawn.slice(0, shown)); setMotion(); }
}).catch((err) => console.warn('Sin bombo 3D en este dispositivo', err));

function showNet(text) { $('net').textContent = text; $('net').hidden = !text; }
const list = new Intl.ListFormat('es');
const names = (ids) => list.format(ids.map((id) => state.players.find((p) => p.id === id)?.name ?? ''));

function render() {
  const lobby = state.phase === 'lobby';
  document.body.dataset.phase = state.phase;
  $('lobby').hidden = !lobby;
  $('game').hidden = $('controls').hidden = lobby;
  for (const id of ['qr', 'miniQr']) {
    const src = `/qr/${state.code}.svg`;
    if ($(id).getAttribute('src') !== src) $(id).src = src;
  }
  $('code').textContent = $('miniCode').textContent = state.code;
  $('site').textContent = location.host;
  trackBalls();
  if (lobby) renderLobby(); else renderGame();
  setMotion();
  announce();
  if (state.phase === 'ended') renderEnd(); else if (lobby) closeBanner();
  if (!$('settings').open) fillSettings();
}

// --- Bolas: primero sale del bombo y después se enciende en el panel y se canta ---
function trackBalls() {
  const { drawn, round, phase } = state;
  const next = shownRound === round && phase === 'playing' && drawn.length === shown + 1;
  if (next) {
    if (revealTimer) return;
    const n = drawn.at(-1);
    $('nick').textContent = '';
    bombo?.draw(n);
    sound.roll(2);
    revealTimer = setTimeout(() => reveal(n), REVEAL_MS);
  } else if (drawn.length !== shown || shownRound !== round) { // página recargada, partida nueva o pestaña dormida
    clearTimeout(revealTimer);
    revealTimer = null;
    shown = drawn.length;
    shownRound = round;
    bombo?.sync(drawn);
    showNick();
  }
}
function reveal(n) {
  revealTimer = null;
  shown++;
  sound.pop();
  if (!state.event || state.phase === 'playing') say(ballText(n, state.settings.nicknames && NICKNAMES[n]));
  showNick();
  renderGame();
  setMotion();
  if (state.drawn.length > shown) trackBalls();
}
function showNick() {
  const n = state.drawn[shown - 1];
  $('nick').textContent = (n && state.settings.nicknames && NICKNAMES[n]) || '';
}
function setMotion() {
  const mode = state.phase !== 'playing' ? 'idle' : state.paused ? 'paused' : 'play';
  bombo?.speed(mode);
  if (!revealTimer) sound.roll(mode === 'play' ? 1 : 0);
}

function renderLobby() {
  const n = state.players.length, cards = state.players.reduce((sum, p) => sum + p.cards, 0);
  const plural = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  $('count').textContent = n === 0 ? 'Todavía no ha entrado nadie.' : `Partida ${state.round}. ${plural(n, 'jugador', 'jugadores')}, ${plural(cards, 'cartón', 'cartones')}.`;
  $('start').disabled = n === 0;
  const ranking = [...state.players].sort((a, b) => b.wins.bingo - a.wins.bingo || b.wins.line - a.wins.line);
  $('lobbyPlayers').replaceChildren(...ranking.map((p) => {
    const li = el('li', p.online ? '' : 'off', p.name);
    const won = [p.wins.bingo && plural(p.wins.bingo, 'bingo', 'bingos'), p.wins.line && plural(p.wins.line, 'línea', 'líneas')].filter(Boolean).join(', ');
    if (won) li.append(el('span', 'wins', won));
    const x = el('button', 'remove', '×');
    x.setAttribute('aria-label', `Quitar a ${p.name}`);
    x.onclick = () => net.send({ t: 'remove', id: p.id });
    li.append(x);
    return li;
  }));
  $('prizes').textContent = prizeText();
  $('prizes').hidden = !prizeText();
}
function prizeText() {
  const { prizeLine, prizeBingo } = state.settings;
  return [prizeLine && `Línea: ${prizeLine}`, prizeBingo && `Bingo: ${prizeBingo}`].filter(Boolean).join('  ·  ');
}

function renderGame() {
  const drawn = state.drawn.slice(0, shown);
  if ($('ball').textContent !== String(drawn.at(-1) ?? '')) paintBall($('ball'), drawn.at(-1));
  paintRecent($('recent'), drawn, 5);
  $('recent').parentElement.classList.toggle('vacio', drawn.length < 2);
  paintBoard($('board'), drawn);
  $('status').textContent = drawn.length === 90 ? 'Han salido todas. ¡Revisad los cartones!' : state.paused ? 'En pausa' : drawn.length ? `Bola ${drawn.length} de 90` : '¡Empezamos!';
  const { prizeLine, prizeBingo } = state.settings;
  $('stake').textContent = state.lineWinners.length
    ? `Línea de ${names(state.lineWinners)}. Se juega el bingo${prizeBingo ? `: ${prizeBingo}` : ''}`
    : `Se juega la línea${prizeLine ? `: ${prizeLine}` : ' y el bingo'}`;
  $('pause').textContent = state.paused ? 'Seguir' : 'Pausar';
  renderNear();
}

function renderNear() {
  if (revealTimer) return; // no adelantar lo que aún no ha enseñado el bombo
  const near = state.near, who = near?.ids ?? [];
  const text = !near ? '' : `${who.length > 3 ? `A ${who.length} jugadores` : `A ${names(who)}`} ${who.length === 1 ? 'le' : 'les'} falta 1 para ${near.kind === 'line' ? 'línea' : 'el bingo'}`;
  $('near').textContent = text;
  $('near').classList.toggle('hot', near?.kind === 'bingo');
  const key = near ? `${state.round}:${near.kind}:${who}` : '';
  if (near?.kind === 'bingo' && key !== seenNear) sound.heartbeat();
  seenNear = key;
}

/** Voz y carteles: solo para lo que pasa ahora, no para lo que ya había al cargar la página. */
function announce() {
  const firstLoad = seenEvent === null;
  const fresh = !firstLoad && state.event && state.event.seq !== seenEvent ? state.event : null;
  seenEvent = state.event?.seq ?? 0;
  if (!fresh) return;
  const { prizeLine, prizeBingo } = state.settings;
  if (fresh.type === 'line') {
    const who = names(state.lineWinners);
    sound.line();
    setTimeout(() => say(`¡Línea de ${who}! Seguimos para bingo.`), 900);
    showBanner('¡Línea!', who, prizeLine ? `Se lleva: ${prizeLine}` : 'Seguimos para bingo', state.lineWinners[0]);
    confetti(document.body, 90, 4);
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { if (state.phase !== 'ended') closeBanner(); }, 7000);
  }
  if (fresh.type === 'bingo') {
    sound.bingo();
    setTimeout(() => say(`¡Bingo! ¡Ha ganado ${names(state.bingoWinners)}!${prizeBingo ? ` Se lleva: ${prizeBingo}.` : ''}`), 2600);
    confetti(document.body, 260, 8);
  }
  if (fresh.type === 'false') {
    sound.fail();
    $('toast').textContent = `${fresh.name} ha cantado ${fresh.kind === 'line' ? 'línea' : 'bingo'}… ¡pero no!`;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
  }
}

/** El cartón con el que ha ganado: el que tiene una fila (o todo) marcado y salido. */
function winningCard(id, kind) {
  const p = snapshot.players.find((x) => x.id === id), out = new Set(state.drawn);
  if (!p) return null;
  const hit = (n) => !n || (out.has(n) && p.marks.includes(n));
  const card = p.cards.find((c) => kind === 'line' ? c.some((r) => r.every(hit)) : c.flat().every(hit));
  if (!card) return null;
  const node = buildCard(card, { all: p.cards, owner: p.name, round: state.round });
  paintMarks(node, new Set(p.marks));
  return node;
}

let bannerKey = '';
function showBanner(kind, name, next, winnerId) {
  const key = `${state.round}${kind}${winnerId}`;
  $('bannerKind').textContent = kind;
  $('bannerName').textContent = name;
  $('bannerNext').textContent = next;
  if (key !== bannerKey) {
    const card = winningCard(winnerId, kind === '¡Línea!' ? 'line' : 'bingo');
    $('bannerCard').replaceChildren(...(card ? [card] : []));
    bannerKey = key;
  }
  $('next').hidden = state.phase !== 'ended';
  $('banner').hidden = false;
}
function closeBanner() { $('banner').hidden = true; bannerKey = ''; }

let roundEndsAt = 0;
function renderEnd() {
  clearTimeout(bannerTimer);
  roundEndsAt = Date.now() + (state.nextIn ?? 0);
  showBanner('¡Bingo!', names(state.bingoWinners), '', state.bingoWinners[0]);
  tick();
}
function tick() {
  if (state?.phase !== 'ended') return;
  const prize = state.settings.prizeBingo;
  $('bannerNext').textContent = `${prize ? `Se lleva: ${prize}. ` : ''}Cartones nuevos en ${Math.max(0, Math.ceil((roundEndsAt - Date.now()) / 1000))} s`;
}
setInterval(tick, 500);

function floatReaction({ i, name }) {
  if (!REACTIONS[i] || $('reactions').children.length > 24) return;
  const node = el('div', 'float');
  node.append(el('span', 'emoji', REACTIONS[i]), el('span', 'from', name));
  node.style.left = `${2 + Math.random() * 28}%`;
  node.addEventListener('animationend', () => node.remove());
  $('reactions').append(node);
}

// --- Ajustes ---
const fields = { interval: 'sInterval', maxCards: 'sMaxCards', nicknames: 'sNicknames', tension: 'sTension', prizeLine: 'sPrizeLine', prizeBingo: 'sPrizeBingo' };
function fillSettings() {
  for (const [key, id] of Object.entries(fields)) {
    if ($(id).type === 'checkbox') $(id).checked = state.settings[key]; else $(id).value = state.settings[key];
  }
  $('sVoice').checked = audio.voice;
  $('sSound').checked = audio.sound;
}
for (const [key, id] of Object.entries(fields)) {
  $(id).addEventListener('change', (e) => {
    const { type, checked, value } = e.target;
    net.send({ t: 'settings', patch: { [key]: type === 'checkbox' ? checked : e.target.tagName === 'SELECT' ? Number(value) : value } });
  });
}
function applyAudio() { setMuted(!audio.voice); sound.setEnabled(audio.sound); store.set(LOCAL, audio); }
$('sVoice').onchange = (e) => { audio.voice = e.target.checked; applyAudio(); };
$('sSound').onchange = (e) => { audio.sound = e.target.checked; applyAudio(); };
applyAudio();
const openSettings = () => { fillSettings(); $('settings').showModal(); };
$('openSettings').onclick = $('openSettings2').onclick = openSettings;

// --- Botones ---
// La voz y el sonido se piden dentro del propio clic: los navegadores no los dejan empezar de otra forma.
document.addEventListener('pointerdown', sound.unlock);
document.addEventListener('click', sound.unlock);
$('start').onclick = () => { sound.unlock(); sound.startRoll(); say('¡Empezamos! Mucha suerte a todos.'); net.send({ t: 'start' }); };
$('testVoice').onclick = () => {
  sound.unlock();
  sound.pop();
  say(ballText(22, NICKNAMES[22]));
  $('voiceNote').hidden = hasVoice();
  $('voiceNote').textContent = 'Este dispositivo no tiene voz en español. Instálala en sus ajustes o abre el bombo en Chrome, Edge o Safari.';
};
$('closeRoom').onclick = () => { if (confirm('¿Cerrar esta sala y abrir otra? Todos tendrán que escanear el QR nuevo y el marcador empezará de cero.')) net.send({ t: 'close' }); };
$('pause').onclick = () => net.send({ t: state.paused ? 'resume' : 'pause' });
$('finish').onclick = () => { if (confirm('¿Terminar la partida y repartir cartones nuevos?')) net.send({ t: 'newRound' }); };
$('next').onclick = () => net.send({ t: 'newRound' });
if (!document.documentElement.requestFullscreen) $('full').hidden = true; // el iPhone no lo permite
$('full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch((err) => console.warn('Pantalla completa', err));

// Los controles se esconden solos para que la tele se vea limpia.
let idle;
function wake() {
  document.body.classList.remove('quieto');
  clearTimeout(idle);
  idle = setTimeout(() => { if (!$('controls').contains(document.activeElement) || !document.activeElement.matches(':focus-visible')) document.body.classList.add('quieto'); }, 3500);
}
for (const type of ['pointermove', 'pointerdown', 'keydown']) document.addEventListener(type, wake);
wake();
keepAwake();
