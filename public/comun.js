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

/** Cartón en una rejilla de 9x3. Con `onToggle` las casillas son botones. */
export function buildCard(card, marks, onToggle) {
  const grid = el('div', 'card');
  for (const n of card.flat()) {
    if (!n) { grid.append(el('span', 'gap')); continue; }
    const cell = el(onToggle ? 'button' : 'span', 'cell', n);
    const paint = () => {
      cell.classList.toggle('marked', marks.has(n));
      if (onToggle) cell.setAttribute('aria-pressed', marks.has(n));
    };
    if (onToggle) cell.addEventListener('click', () => { onToggle(n); paint(); });
    paint();
    grid.append(cell);
  }
  return grid;
}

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
