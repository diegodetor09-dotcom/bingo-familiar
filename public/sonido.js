// Efectos de sonido generados al momento (Web Audio): sin archivos ni derechos de autor.
let ctx, master, noise, enabled = true, rolling = null;

/** Hay que llamarla dentro de un clic: los navegadores no dejan sonar nada antes. */
export function unlock() {
  const AC = window.AudioContext ?? window.webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
    ctx = new AC();
    master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    master.gain.value = enabled ? 0.8 : 0;
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  ctx.resume().catch((err) => console.warn('Sonido bloqueado', err));
}
export function setEnabled(on) { enabled = on; if (master) master.gain.value = on ? 0.8 : 0; }
const ready = () => ctx?.state === 'running' && enabled;

function envelope(at, peak, length, attack = 0.004) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  g.connect(master);
  return g;
}
function tone(freq, at, length, { type = 'triangle', peak = 0.2, to = freq, attack } = {}) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, at + length);
  o.connect(envelope(at, peak, length, attack));
  o.start(at); o.stop(at + length + 0.05);
}
function knock(at, peak, freq) { // dos bolas que chocan
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
  s.buffer = noise;
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 7;
  s.connect(f).connect(envelope(at, peak, 0.045, 0.001));
  s.start(at, Math.random() * 0.9, 0.06);
}
/** Metales sencillos: tres ondas algo desafinadas con un filtro que se abre. */
function brass(freq, at, length, peak = 0.09) {
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(freq * 1.5, at);
  f.frequency.linearRampToValueAtTime(freq * 6, at + 0.06);
  f.frequency.linearRampToValueAtTime(freq * 3, at + length);
  f.connect(envelope(at, peak, length, 0.025));
  for (const det of [-7, 0, 7]) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = freq; o.detune.value = det;
    o.connect(f); o.start(at); o.stop(at + length + 0.05);
  }
}

/** Bolas rodando. `level`: 0 parado, 1 de fondo, 2 al sacar bola. */
export function roll(level) {
  clearInterval(rolling);
  rolling = null;
  if (!level) return;
  rolling = setInterval(() => {
    if (!ready() || document.hidden) return;
    const hits = level === 2 ? 5 : 2;
    for (let i = 0; i < hits; i++) knock(ctx.currentTime + Math.random() * 0.1, (level === 2 ? 0.16 : 0.035) * (0.3 + Math.random()), 1500 + Math.random() * 2600);
  }, 100);
}
export function pop() {
  if (!ready()) return;
  const t = ctx.currentTime;
  tone(320, t, 0.14, { type: 'sine', to: 900, peak: 0.28 });
  tone(1318, t + 0.07, 0.5, { type: 'sine', peak: 0.1 });
  tone(1976, t + 0.07, 0.4, { type: 'sine', peak: 0.05 });
}
export function startRoll() { // redoble antes de la primera bola
  if (!ready()) return;
  const t = ctx.currentTime;
  for (let i = 0; i < 46; i++) knock(t + i * 0.055, 0.03 + i * 0.004, 420 + (i % 2) * 60);
  [523, 659, 784, 1047].forEach((f) => brass(f, t + 2.6, 0.8, 0.06));
}
export function line() {
  if (!ready()) return;
  const t = ctx.currentTime;
  [[523, 0, 0.16], [659, 0.15, 0.16], [784, 0.3, 0.16], [1047, 0.45, 0.7], [784, 0.45, 0.7], [659, 0.45, 0.7]].forEach(([f, d, l]) => brass(f, t + d, l));
}
export function bingo() {
  if (!ready()) return;
  const t = ctx.currentTime;
  const tune = [[523, 0, 0.14], [523, 0.15, 0.14], [523, 0.3, 0.14], [698, 0.45, 0.4], [880, 0.45, 0.4], [587, 0.9, 0.14], [784, 1.05, 0.4], [988, 1.05, 0.4], [1047, 1.5, 1.5], [784, 1.5, 1.5], [659, 1.5, 1.5], [262, 1.5, 1.5]];
  tune.forEach(([f, d, l]) => brass(f, t + d, l, 0.1));
  for (let i = 0; i < 26; i++) tone(1400 + Math.random() * 2200, t + 1.5 + Math.random() * 1.8, 0.35, { type: 'sine', peak: 0.035 });
}
export function fail() { // trombón triste
  if (!ready()) return;
  const t = ctx.currentTime;
  [[311, 0], [294, 0.28], [277, 0.56]].forEach(([f, d]) => brass(f, t + d, 0.27, 0.08));
  tone(262, t + 0.84, 0.9, { type: 'sawtooth', to: 196, peak: 0.06, attack: 0.03 });
}
export function heartbeat() { // alguien está a una bola
  if (!ready()) return;
  const t = ctx.currentTime;
  for (const d of [0, 0.22, 0.95, 1.17]) tone(74, t + d, 0.2, { type: 'sine', to: 42, peak: 0.55 });
}
