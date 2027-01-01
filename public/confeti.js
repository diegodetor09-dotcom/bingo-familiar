// Confeti en un lienzo 2D que se crea y se destruye solo.
const PAPER = ['#d8232a', '#f2b01e', '#1a66c9', '#e65a9c', '#2f9e44', '#fff6e3', '#e9ad45'];

export function confetti(parent, amount = 160, seconds = 5) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  canvas.setAttribute('aria-hidden', 'true');
  parent.append(canvas);
  const g = canvas.getContext('2d'), w = canvas.width = canvas.clientWidth, h = canvas.height = canvas.clientHeight;
  const size = Math.max(7, Math.min(w, h) / 62), rand = (a, b) => a + Math.random() * (b - a);
  const bits = Array.from({ length: amount }, (_, i) => {
    const left = i % 2 === 0; // dos cañones, uno en cada esquina de abajo
    return {
      x: left ? 0 : w, y: h, vx: rand(0.15, 0.95) * w * (left ? 1 : -1), vy: -rand(0.9, 1.9) * h, wait: rand(0, 0.5) + (i % 3) * 0.45,
      a: rand(0, 6), va: rand(-7, 7), tilt: rand(0, 6), vt: rand(4, 11), c: PAPER[i % PAPER.length], s: rand(0.7, 1.4) * size,
    };
  });
  const start = performance.now();
  let prev = start;
  (function frame(now) {
    const t = (now - start) / 1000, dt = Math.min(0.05, Math.max(0, (now - prev) / 1000));
    prev = now;
    if (t > seconds || !canvas.isConnected) return canvas.remove();
    g.clearRect(0, 0, w, h);
    g.globalAlpha = Math.min(1, seconds - t);
    for (const b of bits) {
      if (t < b.wait) continue;
      b.vx *= 1 - 1.1 * dt;
      b.vy = Math.min(b.vy + 1.9 * h * dt, 0.38 * h);
      b.x += (b.vx + Math.sin(b.tilt) * size * 3) * dt; b.y += b.vy * dt; b.a += b.va * dt; b.tilt += b.vt * dt;
      g.save();
      g.translate(b.x, b.y); g.rotate(b.a); g.scale(1, Math.cos(b.tilt));
      g.fillStyle = b.c; g.fillRect(-b.s / 2, -b.s * 0.3, b.s, b.s * 0.6);
      g.restore();
    }
    requestAnimationFrame(frame);
  })(start);
}
