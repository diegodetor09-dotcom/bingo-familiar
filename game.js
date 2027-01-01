// Reglas del bingo de 90 bolas. Sin red ni temporizadores, para poder probarlo aislado.
import { randomInt } from 'node:crypto';

export const TOTAL_BALLS = 90;
const ROWS = 3, COLS = 9, PER_ROW = 5;

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Columna 0: 1-9, columna 1: 10-19, ..., columna 8: 80-90 (como los cartones españoles). */
export function columnNumbers(col) {
  const from = col === 0 ? 1 : col * 10;
  const to = col === 8 ? 90 : col * 10 + 9;
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** Cartón: 3 filas de 9 casillas; 0 es hueco. 5 números por fila y de 1 a 3 por columna. */
export function createCard() {
  const counts = Array(COLS).fill(1);
  for (let extra = ROWS * PER_ROW - COLS; extra > 0;) {
    const c = randomInt(COLS);
    if (counts[c] < ROWS) { counts[c]++; extra--; }
  }
  const card = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
  const free = Array(ROWS).fill(PER_ROW);
  for (const col of shuffle(counts.keys())) {
    // Se eligen siempre las filas con más sitio: así nunca queda una fila imposible de completar.
    const rows = shuffle(free.keys()).sort((a, b) => free[b] - free[a]).slice(0, counts[col]).sort();
    const nums = shuffle(columnNumbers(col)).slice(0, counts[col]).sort((a, b) => a - b);
    rows.forEach((r, i) => { card[r][col] = nums[i]; free[r]--; });
  }
  return card;
}

/** Un cartón distinto de todos los de `others`. */
export function createUniqueCard(others = []) {
  const used = new Set(others.map(String));
  let card;
  do card = createCard(); while (used.has(String(card)));
  return card;
}

export const rowNumbers = (row) => row.filter(Boolean);

/**
 * Comprueba un canto sobre los cartones de un jugador (vale con uno).
 * Para ganar, los números tienen que haber salido Y estar marcados.
 * Devuelve { ok } o { ok:false, notDrawn, notMarked }.
 */
export function checkClaim(kind, cards, marks, drawn) {
  const marked = new Set(marks), out = new Set(drawn);
  const inspect = (nums) => ({
    notDrawn: nums.filter((n) => marked.has(n) && !out.has(n)),
    notMarked: nums.filter((n) => !marked.has(n)),
  });
  const groups = cards.flatMap((card) => goals(kind, card));
  const results = groups.map(inspect);
  const faults = (r) => r.notDrawn.length + r.notMarked.length;
  const best = results.sort((a, b) => faults(a) - faults(b))[0];
  return faults(best) === 0 ? { ok: true } : { ok: false, ...best };
}

/** Grupos de números que dan premio: cada fila para la línea, el cartón entero para el bingo. */
const goals = (kind, card) => kind === 'bingo' ? [card.flatMap(rowNumbers)] : card.map(rowNumbers);

/** Cuántos números le faltan al jugador en su mejor intento (0 = ya lo tiene). */
export function missing(kind, cards, drawn) {
  const out = new Set(drawn);
  return Math.min(...cards.flatMap((c) => goals(kind, c)).map((g) => g.filter((n) => !out.has(n)).length));
}

export function isValidCard(card) {
  if (!Array.isArray(card) || card.length !== ROWS) return false;
  if (!card.every((r) => Array.isArray(r) && r.length === COLS && rowNumbers(r).length === PER_ROW)) return false;
  for (let c = 0; c < COLS; c++) {
    const nums = card.map((r) => r[c]).filter((n) => n !== 0);
    if (!nums.length || !nums.every((n, i) => columnNumbers(c).includes(n) && (i === 0 || n > nums[i - 1]))) return false;
  }
  return true;
}
