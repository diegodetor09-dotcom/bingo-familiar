// Piezas compartidas por la tele y el móvil.
export const $ = (id) => document.getElementById(id);

export function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text; // nunca innerHTML: los nombres los escriben los jugadores
  return node;
}

// localStorage falla en algunos modos privados; el juego sigue, pero sin recordar nada al recargar.
export const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { console.warn('No se pudo guardar', err); } },
  del(key) { try { localStorage.removeItem(key); } catch (err) { console.warn('No se pudo borrar', err); } },
};

export const decade = (n) => `d${Math.min(8, Math.floor(n / 10))}`;

export function paintBall(node, n) {
  node.className = node.className.replace(/\bd\d\b|\bpop\b/g, '').trim();
  node.textContent = n ?? '';
  node.classList.toggle('empty', !n);
  if (!n) return;
  node.classList.add(decade(n));
  void node.offsetWidth; // reinicia la animación
  node.classList.add('pop');
}

export function paintRecent(node, drawn, howMany) {
  node.replaceChildren(...drawn.slice(0, -1).slice(-howMany).reverse().map((n) => el('span', `ball ${decade(n)}`, n)));
}

export function paintBoard(node, drawn) {
  if (!node.children.length) for (let n = 1; n <= 90; n++) node.append(el('span', '', n));
  const out = new Set(drawn), last = drawn.at(-1);
  [...node.children].forEach((cell, i) => {
    const n = i + 1;
    cell.className = out.has(n) ? `out ${decade(n)}${n === last ? ' last' : ''}` : '';
  });
}

/** Lo que tarda el bombo en enseñar la bola. Los móviles esperan lo mismo para no chafar la sorpresa. */
export const REVEAL_MS = 1700;

/** Número de cartón y serie sacados de sus propios números: el mismo cartón da siempre los mismos. */
function serial(card) {
  let h = 2166136261;
  for (const n of card.flat()) h = Math.imul(h ^ n, 16777619) >>> 0;
  return { ink: h % 6, number: String(h % 10000).padStart(4, '0'), series: `BFM-${String(Math.floor(h / 433)).padStart(7, '0').slice(-7)}` };
}

/**
 * Cartón impreso como los de sala. Con `onToggle` las casillas se pueden tocar.
 * `all`: todos los cartones de la persona, para que cada uno salga de un color.
 */
export function buildCard(card, { all = [card], owner = '', round = 1, onToggle } = {}) {
  const { number, series } = serial(card), ink = (serial(all[0]).ink + all.indexOf(card)) % 6;
  const ticket = el('article', `carton tinta${ink}`);
  const paper = el('div', 'papel'), head = el('header');
  const ids = el('p', 'ids');
  ids.append(el('span', '', `Cartón núm. ${number}`), el('span', '', `Serie: ${series}`));
  const worth = el('p', 'valor');
  worth.append(el('span', '', 'Valor'), el('b', '', '1 abrazo'));
  head.append(ids, el('p', 'marca', 'BINGO'), worth);
  const grid = el('div', 'rejilla');
  for (const n of card.flat()) {
    if (!n) { grid.append(el('span', 'hueco')); continue; }
    const cell = el(onToggle ? 'button' : 'span', 'casilla', n);
    cell.dataset.n = n;
    cell.style.setProperty('--giro', `${(n * 47) % 360}deg`); // cada mancha de rotulador cae distinta
    if (onToggle) cell.addEventListener('click', () => onToggle(n));
    grid.append(cell);
  }
  const foot = el('footer');
  foot.append(el('span', 'nombre', owner), el('span', '', `Partida ${round}`));
  paper.append(head, grid, foot);
  ticket.append(paper);
  return ticket;
}

/** Pinta las marcas de todos los cartones que haya dentro de `root`. `hints`: números que se han pasado por alto. */
export function paintMarks(root, marks, hints = new Set()) {
  for (const cell of root.querySelectorAll('.casilla')) {
    const n = Number(cell.dataset.n), on = marks.has(n);
    cell.classList.toggle('marcada', on);
    cell.classList.toggle('pista', !on && hints.has(n));
    if (cell.tagName === 'BUTTON') cell.setAttribute('aria-pressed', on);
  }
}

export const REACTIONS = ['👏', '😂', '😱', '🍀', '🔥', '😭'];

/** Evita que la pantalla se apague. No todos los navegadores lo permiten: es solo una ayuda. */
export function keepAwake() {
  const ask = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => {}); };
  document.addEventListener('visibilitychange', ask);
  document.addEventListener('click', ask, { once: true });
  ask();
}

/**
 * Conexión que se rehace sola. `hello()` da el primer mensaje de cada conexión (o null para esperar).
 * `onMessage` recibe todo lo demás; `onDown(code)` avisa de los cortes y devuelve false para no reintentar.
 */
export function connect({ hello, onMessage, onDown }) {
  let ws, heard = 0, retry, stopped = false;
  const open = () => {
    clearTimeout(retry);
    const mine = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    heard = Date.now();
    mine.onopen = () => { const m = hello(); if (m) mine.send(JSON.stringify(m)); };
    mine.onmessage = (e) => {
      if (mine !== ws) return;
      heard = Date.now();
      const m = JSON.parse(e.data);
      if (m.t !== 'pong') onMessage(m);
    };
    mine.onclose = (e) => {
      if (mine !== ws || stopped) return;
      if (onDown(e.code) === false) { stopped = true; return; }
      retry = setTimeout(open, 1500);
    };
  };
  const send = (m) => {
    if (ws?.readyState !== 1) return false;
    ws.send(JSON.stringify(m));
    return true;
  };
  const check = () => {
    if (stopped) return;
    // Un móvil que vuelve de estar bloqueado puede creer que sigue conectado: si no hay respuesta, se reconecta.
    if (ws.readyState === 1 && Date.now() - heard > 45_000) { const old = ws; onDown(0); open(); old.close(); }
    else if (ws.readyState === 3) open();
    else send({ t: 'ping' });
  };
  setInterval(check, 20_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  open();
  return { send };
}
