// El bombo en 3D: jaula dorada que gira, 90 bolas con física y la bola que sale rodando.
// Solo dibuja. Qué bola sale lo decide el servidor.
import * as THREE from './three.module.js';
import { REVEAL_MS } from './comun.js';

/** Un color por decena. Los mismos valores están en estilo.css (.d0 a .d8). */
export const COLORS = ['#d8232a', '#f2b01e', '#1a66c9', '#e65a9c', '#2f9e44', '#7b3fc4', '#f07818', '#17a2b8', '#8a5230'];
const BALL = 0.135, SHOWN = 0.47, CAGE_Y = 0.5;
const GRAVITY = 6.5, STEP = 1 / 100;
const SPEED = { idle: 0.9, play: 2.3, paused: 0.25, draw: 3.1 };


function ballTexture(n, height) {
  const c = document.createElement('canvas');
  c.width = height * 2; c.height = height;
  const g = c.getContext('2d');
  g.fillStyle = COLORS[Math.min(8, Math.floor(n / 10))];
  g.fillRect(0, 0, c.width, c.height);
  for (const u of [0.25, 0.75]) {
    const x = c.width * u, y = height / 2;
    g.fillStyle = '#fffdf6';
    g.beginPath(); g.arc(x, y, height * 0.235, 0, 7); g.fill();
    g.strokeStyle = '#1c1712'; g.lineWidth = height * 0.009;
    g.beginPath(); g.arc(x, y, height * 0.212, 0, 7); g.stroke();
    g.fillStyle = '#1c1712';
    g.font = `700 ${height * 0.27}px Oswald, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const m = g.measureText(n);
    g.fillText(n, x, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    // Raya bajo los que se confunden al girar la bola, como en las de verdad.
    if ([6, 9, 66, 68, 86, 89, 61, 16, 19, 81, 18, 60, 80].includes(n)) g.fillRect(x - height * 0.07, y + height * 0.155, height * 0.14, height * 0.014);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Reflejos de estudio: unas cuantas luces en un cuarto oscuro. Sin esto el oro parece plástico. */
function studio(renderer) {
  const room = new THREE.Scene();
  room.background = new THREE.Color('#0a2420');
  const panel = (color, power, w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
  };
  panel('#fff2d8', 9, 5, 2.2, -3, 6, 4);
  panel('#ffd9a0', 6, 1.2, 6, 7, 1, 3);
  panel('#ffffff', 4, 1, 5, -7, 1, 2);
  panel('#ffb98a', 0.7, 7, 1.5, 0, -5, 4);
  panel('#ffe9c0', 4, 6, 1, 0, 4, -6);
  const gen = new THREE.PMREMGenerator(renderer);
  const env = gen.fromScene(room, 0.02).texture;
  gen.dispose();
  return env;
}

export async function createBombo(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  await document.fonts.load('700 40px Oswald', '0123456789'); // los números se pintan una sola vez en las bolas
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const scene = new THREE.Scene();
  scene.environment = studio(renderer);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
  const key = new THREE.DirectionalLight('#fff1da', 2.2);
  key.position.set(-2.5, 5, 4);
  scene.add(key);

  const gold = new THREE.MeshStandardMaterial({ color: '#e9ad45', metalness: 1, roughness: 0.2 });
  const wood = new THREE.MeshPhysicalMaterial({ color: '#5a1a12', roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15 });
  const add = (parent, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };

  // --- Jaula (gira sobre el eje X) ---
  const cage = new THREE.Group();
  cage.position.y = CAGE_Y;
  scene.add(cage);
  for (let i = 0; i < 10; i++) add(cage, new THREE.TorusGeometry(1, 0.0105, 8, 96), gold).rotation.x = (i * Math.PI) / 10;
  for (const x of [-0.82, -0.55, -0.28, 0, 0.28, 0.55, 0.82]) {
    add(cage, new THREE.TorusGeometry(Math.sqrt(1 - x * x), x === 0 ? 0.024 : 0.0105, 8, 96), gold, x).rotation.y = Math.PI / 2;
  }
  const along = (geo) => geo.rotateZ(Math.PI / 2);
  for (const s of [-1, 1]) {
    add(cage, along(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 40)), gold, s * 0.985);
    add(cage, along(new THREE.CylinderGeometry(0.045, 0.045, 0.34, 20)), gold, s * 1.14);
  }
  // Manivela
  add(cage, new THREE.BoxGeometry(0.045, 0.44, 0.07), gold, 1.32, 0.2);
  add(cage, along(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 16)), gold, 1.37, 0.4);
  add(cage, along(new THREE.CapsuleGeometry(0.055, 0.13, 8, 20)), wood, 1.48, 0.4);

  // --- Soporte ---
  const baseY = -1.12;
  for (const s of [-1, 1]) {
    for (const z of [-0.42, 0.42]) {
      const top = new THREE.Vector3(s * 1.16, CAGE_Y, 0), foot = new THREE.Vector3(s * 1.16, baseY, z);
      const leg = add(scene, new THREE.CylinderGeometry(0.032, 0.042, top.distanceTo(foot), 16), gold);
      leg.position.copy(top).lerp(foot, 0.5);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.sub(foot).normalize());
    }
    add(scene, along(new THREE.CylinderGeometry(0.09, 0.09, 0.11, 28)), gold, s * 1.16, CAGE_Y);
  }
  add(scene, new THREE.CylinderGeometry(1, 1.05, 0.16, 72), wood, 0, baseY - 0.08).scale.set(1.5, 1, 0.78);
  add(scene, new THREE.TorusGeometry(1, 0.022, 10, 90), gold, 0, baseY - 0.01).scale.set(1.5, 0.78, 1);
  scene.children.at(-1).rotation.x = Math.PI / 2;
  // Embudo y canal por donde sale la bola
  add(scene, new THREE.CylinderGeometry(0.3, 0.18, 0.2, 40, 1, true), Object.assign(gold.clone(), { side: THREE.DoubleSide }), 0, CAGE_Y - 1.12);
  const chute = add(scene, new THREE.CylinderGeometry(0.19, 0.19, 1.15, 32, 1, true, -Math.PI / 2, Math.PI), Object.assign(gold.clone(), { side: THREE.DoubleSide }), 0, -0.85, 0.52);
  chute.rotation.x = Math.PI / 2 + 0.14;

  // --- Bolas ---
  const sphere = new THREE.SphereGeometry(1, 28, 20);
  const balls = Array.from({ length: 90 }, (_, i) => {
    const mesh = new THREE.Mesh(sphere, new THREE.MeshStandardMaterial({ map: ballTexture(i + 1, 128), roughness: 0.16 }));
    mesh.scale.setScalar(BALL);
    scene.add(mesh);
    const r = 0.8 * Math.cbrt(Math.random()), a = Math.random() * 6.28, b = Math.acos(2 * Math.random() - 1);
    return {
      n: i + 1, mesh, inside: true, spin: new THREE.Vector3(),
      p: new THREE.Vector3(r * Math.sin(b) * Math.cos(a), r * Math.cos(b), r * Math.sin(b) * Math.sin(a)), v: new THREE.Vector3(),
    };
  });
  const shown = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), new THREE.MeshPhysicalMaterial({ roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.04 }));
  shown.visible = false;
  scene.add(shown);

  // --- Física: esferas dentro de una esfera que gira ---
  let omega = SPEED.idle, target = SPEED.idle;
  const d = new THREE.Vector3(), q = new THREE.Quaternion();
  function step(dt) {
    const list = balls.filter((b) => b.inside);
    for (const b of list) {
      b.v.y -= GRAVITY * dt;
      b.v.multiplyScalar(0.9985);
      b.p.addScaledVector(b.v, dt);
    }
    const min = BALL * 2;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const x = b.p.x - a.p.x, y = b.p.y - a.p.y, z = b.p.z - a.p.z, sq = x * x + y * y + z * z;
      if (sq >= min * min || sq === 0) continue;
      const len = Math.sqrt(sq), push = (min - len) / 2;
      d.set(x / len, y / len, z / len);
      a.p.addScaledVector(d, -push); b.p.addScaledVector(d, push);
      const closing = (b.v.x - a.v.x) * d.x + (b.v.y - a.v.y) * d.y + (b.v.z - a.v.z) * d.z;
      if (closing < 0) { a.v.addScaledVector(d, closing * 0.68); b.v.addScaledVector(d, -closing * 0.68); }
    }
    for (const b of list) {
      const dist = b.p.length();
      if (dist <= 1 - BALL) continue;
      d.copy(b.p).divideScalar(dist);
      b.p.copy(d).multiplyScalar(1 - BALL);
      const out = b.v.dot(d);
      if (out > 0) b.v.addScaledVector(d, -1.35 * out);
      // Los alambres arrastran las bolas hacia arriba hasta que caen en cascada.
      const grip = 0.12;
      b.v.y += (-omega * b.p.z - b.v.y) * grip;
      b.v.z += (omega * b.p.y - b.v.z) * grip;
      b.v.x *= 1 - grip * 0.3;
      b.spin.set(omega * 2 + b.v.z / BALL / 3, 0, -b.v.x / BALL / 2);
    }
  }

  // --- Salida de la bola ---
  const ease = (t) => t * t * (3 - 2 * t);
  const clamp = (t) => Math.min(1, Math.max(0, t));
  const rest = new THREE.Vector3(0, -0.84, 2.3);
  const stops = [
    { t: 0, p: new THREE.Vector3(), s: BALL }, { t: 0.2, p: new THREE.Vector3(0, CAGE_Y - 1.02, 0), s: BALL },
    { t: 0.32, p: new THREE.Vector3(0, -0.84, 0.1), s: BALL }, { t: 0.56, p: new THREE.Vector3(0, -0.98, 1.1), s: BALL * 1.1 }, { t: 1, p: rest, s: SHOWN },
  ];
  let anim = null, resting = SPEED.idle;

  function wear(n) {
    shown.material.map?.dispose();
    shown.material.map = ballTexture(n, 512);
    shown.material.needsUpdate = true;
    shown.visible = true;
  }
  function animate(now) {
    if (!anim) {
      if (shown.visible) shown.rotation.set(Math.sin(now / 1300) * 0.05, Math.sin(now / 900) * 0.13, 0);
      return;
    }
    const t = clamp((now - anim.start) / REVEAL_MS);
    const i = Math.max(1, stops.findIndex((s) => s.t >= t));
    const from = stops[i - 1], to = stops[i], k = (t - from.t) / (to.t - from.t);
    const last = i === stops.length - 1;
    const back = last ? 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2 : k; // pasa un poco de largo y vuelve
    shown.position.lerpVectors(i === 1 ? anim.from : from.p, to.p, last ? ease(k) : k);
    shown.scale.setScalar(from.s + (to.s - from.s) * back);
    shown.rotation.set((1 - (1 - (1 - t) ** 2.2)) * 22, 0, 0);
    if (t === 1) { anim = null; target = resting; }
  }
  // --- Bucle ---
  let prev = performance.now(), owed = 0, ratio = Math.min(devicePixelRatio, 2), slow = 0, frames = 0;
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const half = Math.tan((camera.fov * Math.PI) / 360);
    const z = Math.max(2.25 / half, 1.72 / (half * camera.aspect));
    camera.position.set(0, 0.1, z);
    camera.lookAt(0, -0.25, 0); // deja sitio debajo para la bola grande y su apodo
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  renderer.setAnimationLoop((now) => {
    const real = (now - prev) / 1000;
    prev = now;
    if (canvas.clientWidth === 0) return;
    // Si el equipo va justo, se baja la resolución antes que la fluidez.
    if (real < 0.5) { slow += real; frames++; }
    if (frames === 45) {
      if (slow / frames > 0.03 && ratio > 0.6) { ratio = Math.max(0.6, ratio * 0.75); resize(); }
      slow = frames = 0;
    }
    omega += (target - omega) * Math.min(1, real * 3);
    owed = Math.min(owed + real, 4 * STEP);
    const dt = Math.min(real, 0.05);
    while (owed >= STEP) { step(STEP); owed -= STEP; }
    cage.rotation.x += omega * dt;
    for (const b of balls) {
      b.mesh.visible = b.inside;
      if (!b.inside) continue;
      b.mesh.position.copy(b.p); b.mesh.position.y += CAGE_Y;
      const w = b.spin.length();
      if (w > 0.01) b.mesh.quaternion.premultiply(q.setFromAxisAngle(d.copy(b.spin).divideScalar(w), Math.min(w, 14) * dt));
      b.spin.multiplyScalar(0.985);
    }
    animate(now);
    renderer.render(scene, camera);
  });

  return {
    /** Deja el bombo como está la partida, sin animar: las bolas que han salido, fuera. */
    sync(drawn) {
      const out = new Set(drawn);
      for (const b of balls) {
        if (!b.inside && !out.has(b.n)) { b.p.set((Math.random() - 0.5) * 0.6, 0.55, (Math.random() - 0.5) * 0.6); b.v.set(0, 0, 0); }
        b.inside = !out.has(b.n);
      }
      anim = null;
      const last = drawn.at(-1);
      if (!last) { shown.visible = false; return; }
      wear(last);
      shown.position.copy(rest);
      shown.scale.setScalar(SHOWN);
    },
    /** Saca la bola `n` con animación. */
    draw(n) {
      const b = balls[n - 1];
      b.inside = false;
      wear(n);
      anim = { start: performance.now(), from: b.p.clone().setY(b.p.y + CAGE_Y) };
      target = SPEED.draw;
    },
    speed(mode) { resting = SPEED[mode]; if (!anim) target = resting; },
  };
}
