// Canta los números con la voz del propio dispositivo (Web Speech API).
const synth = window.speechSynthesis;
const DIGITS = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
let voice = null, muted = false;

function pickVoice() {
  const spanish = synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith('es'));
  voice = spanish.find((v) => /^es[-_]es/i.test(v.lang)) ?? spanish[0] ?? null;
}
if (synth) { pickVoice(); synth.addEventListener?.('voiceschanged', pickVoice); }

export const hasVoice = () => Boolean(synth && voice);
export function setMuted(value) { muted = value; if (value) synth?.cancel(); }

export function say(text) {
  if (!synth || muted) return;
  synth.cancel(); // lo nuevo manda: mejor cortar que ir con retraso
  const u = new SpeechSynthesisUtterance(text);
  u.lang = voice?.lang ?? 'es-ES';
  if (voice) u.voice = voice;
  synth.speak(u);
}

/** "El 47. Cuatro, siete", como en la sala: así no se confunden 60 y 70. */
export const ballText = (n) => n < 10 ? `El ${n}` : `El ${n}. ${[...String(n)].map((d) => DIGITS[d]).join(', ')}`;
