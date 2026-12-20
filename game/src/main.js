// Paper Kite Night Run （纸鸢夜航） — an original night-flight game.
// A glowing paper kite rides the wind over paper-cut mountains and lantern-lit rooftops.
// Hold to climb, release to sink; thread lantern rings, gather stardust, dodge storm clouds
// and eaves. Three strikes end the run. Static canvas, no network, all art and sound in code.
const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SEED = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
const SHOT = params.get('shot');

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
function mix(c1, c2, t) {
  return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`;
}
function hash(n) { const s = Math.sin(n * 127.1 + SEED * 311.7) * 43758.5453; return s - Math.floor(s); }

// ---------- audio: everything synthesized, starts on first gesture ----------
const AudioSys = {
  ac: null, master: null, muted: false, windGain: null, windFilter: null, padTimer: 0, chord: 0,
  init() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ac = new AC();
    this.master = this.ac.createGain(); this.master.gain.value = 0.55;
    this.master.connect(this.ac.destination);
    // looping wind: filtered noise
    const len = this.ac.sampleRate * 2;
    const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
    const d = buf.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
    const src = this.ac.createBufferSource(); src.buffer = buf; src.loop = true;
    this.windFilter = this.ac.createBiquadFilter(); this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 480; this.windFilter.Q.value = 0.6;
    this.windGain = this.ac.createGain(); this.windGain.gain.value = 0.0;
    src.connect(this.windFilter).connect(this.windGain).connect(this.master);
    src.start();
  },
  tone(freq, dur, type, vol, slideTo, delay = 0) {
    if (!this.ac || this.muted) return;
    const t = this.ac.currentTime + delay;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  },
  ring(combo) {
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.7, 1318.5];
    const f = scale[Math.min(combo, scale.length - 1)];
    this.tone(f, 0.55, 'sine', 0.22); this.tone(f * 2, 0.35, 'sine', 0.07);
    this.tone(f * 1.5, 0.4, 'triangle', 0.08, null, 0.06);
  },
  star(n) { this.tone(1567 + (n % 5) * 130, 0.22, 'sine', 0.09); },
  hit() { this.tone(150, 0.4, 'sine', 0.34, 52); this.tone(90, 0.5, 'triangle', 0.2, 40, 0.02); },
  gust() { this.tone(300, 0.7, 'sine', 0.05, 620); },
  over() { [659.25, 587.33, 523.25, 392].forEach((f, i) => this.tone(f, 0.7, 'triangle', 0.16, null, i * 0.22)); },
  update(dt, speed, playing) {
    if (!this.ac) return;
    const target = this.muted ? 0 : playing ? 0.05 + speed / 9000 : 0.018;
    this.windGain.gain.value += (target - this.windGain.gain.value) * Math.min(1, dt * 3);
    this.windFilter.frequency.value = 340 + speed * 1.5;
    this.padTimer -= dt;
    if (playing && this.padTimer <= 0 && !this.muted) {
      this.padTimer = 8;
      const chords = [[261.6, 329.6, 392], [220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7]];
      const c = chords[this.chord++ % chords.length];
      c.forEach((f) => this.tone(f, 7.5, 'sine', 0.022));
    }
  },
};

// ---------- world ----------
const KITE_X = 330;
let rng, G;
function newGame() {
  rng = mulberry32(SEED);
  G = {
    screen: 'title', t: 0, cam: 0, dist: 0,
    y: 320, vy: 0, speed: 235, steer: 0, tilt: 0,
    score: 0, combo: 0, bestCombo: 0, rings: 0, ringsSeen: 0, starsGot: 0,
    lives: 3, invuln: 0, shake: 0, flash: 0, paused: false,
    wind: 0, windPhase: rng() * 10, gustWarn: 0,
    ringsArr: [], clouds: [], starsArr: [], parts: [], texts: [],
    nextRingX: 950, nextCloudX: 1500, ringY: 300,
    tail: [], trailTimer: 0, endAt: 0, rating: '',
  };
  for (let i = 0; i < 26; i++) G.tail.push({ x: KITE_X - i * 13, y: G.y + i * 4 });
  spawnAhead();
}
function spawnAhead() {
  const horizon = G.cam + W + 900;
  while (G.nextRingX < horizon) {
    G.ringY = clamp(G.ringY + (rng() - 0.5) * 300, 150, 465);
    G.ringsArr.push({ x: G.nextRingX, y: G.ringY, r: 63, state: 'wait', pulse: rng() * 6 });
    // a stardust arc leading out of the ring
    const n = 5, dir = rng() < 0.5 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      G.starsArr.push({
        x: G.nextRingX + 120 + i * 52,
        y: clamp(G.ringY + Math.sin(i / (n - 1) * Math.PI) * 74 * dir, 110, 520),
        got: false, tw: rng() * 6,
      });
    }
    G.nextRingX += 500 + rng() * 190;
  }
  while (G.nextCloudX < horizon) {
    const cx = G.nextCloudX, cy = 130 + rng() * 360;
    const nearRing = G.ringsArr.some((r) => Math.abs(r.x - cx) < 210 && Math.abs(r.y - cy) < 150);
    if (!nearRing && cx > 1300) G.clouds.push({ x: cx, y: cy, w: 120 + rng() * 90, seed: rng() * 100, drift: (rng() - 0.5) * 14 });
    G.nextCloudX += 620 + rng() * 420;
  }
  const cut = G.cam - 400;
  G.ringsArr = G.ringsArr.filter((r) => r.x > cut);
  G.clouds = G.clouds.filter((c) => c.x > cut);
  G.starsArr = G.starsArr.filter((s) => s.x > cut && !s.got);
}
// foreground rooftops: deterministic houses along world x
function houseAt(wx) {
  const idx = Math.floor(wx / 340);
  const h1 = hash(idx), h2 = hash(idx + 500), h3 = hash(idx + 900);
  return { idx, x: idx * 340, w: 340, top: 618 + h1 * 38, ridge: 30 + h2 * 18, hue: h3 };
}
function roofYAt(wx) {
  const hs = houseAt(wx);
  const u = (wx - hs.x) / hs.w; // 0..1 across the house
  const e = Math.abs(clamp(u, 0, 1) - 0.5) * 2; // 0 at ridge, 1 at eaves
  return hs.top - hs.ridge * Math.pow(1 - e, 1.2) - Math.pow(e, 7) * 12;
}
const nightT = () => clamp(G.t / 52, 0, 1);

function burst(x, y, n, colors, spd = 160, life = 0.8, size = 3) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, v = (0.25 + rng() * 0.75) * spd;
    G.parts.push({ x, y, vx: Math.cos(a) * v - 40, vy: Math.sin(a) * v - 30, life: life * (0.5 + rng() * 0.7), max: life, c: colors[(rng() * colors.length) | 0], s: size * (0.5 + rng()) });
  }
}
function floatText(x, y, str, color, big) {
  G.texts.push({ x, y, str, color, life: 1.25, big: !!big });
}
function hit(kind) {
  if (G.invuln > 0 || G.screen !== 'play') return;
  G.lives--; G.combo = 0; G.invuln = 1.6; G.shake = 14; G.flash = 0.5;
  G.vy = kind === 'roof' ? -330 : G.vy > 0 ? -260 : 260;
  burst(KITE_X, G.y, 26, ['#ffb35c', '#ff6b4a', '#ffe9b8'], 230, 0.7, 3.4);
  floatText(KITE_X + 30, G.y - 56, G.lives > 0 ? '撞击！' : '纸鸢坠落…', '#ff9d7a', true);
  AudioSys.hit();
  if (G.lives <= 0) {
    G.screen = 'end'; G.endAt = G.t;
    const s = G.score;
    G.rating = s >= 2600 ? 'S · 夜航宗师' : s >= 1700 ? 'A · 御风高手' : s >= 950 ? 'B · 灯下飞手' : s >= 420 ? 'C · 初试纸鸢' : 'D · 夜风学徒';
    AudioSys.over();
    statusEl.textContent = `Game over. Score ${s}. Rating ${G.rating}. Press R to fly again.`;
  }
}

// ---------- simulation ----------
const input = { hold: false, left: false, right: false, dive: false };
function step(dt) {
  G.t += dt;
  const playing = G.screen === 'play';
  // wind: slow swell plus occasional gust front
  G.windPhase += dt;
  const gustCycle = (G.t % 17);
  const gust = gustCycle > 14.6 && gustCycle < 16.4 ? Math.sin((gustCycle - 14.6) / 1.8 * Math.PI) : 0;
  if (gustCycle > 13.9 && gustCycle <= 14.6 && playing) G.gustWarn = 1; else G.gustWarn = Math.max(0, G.gustWarn - dt * 2);
  G.wind = Math.sin(G.windPhase * 0.45) * 46 + Math.sin(G.windPhase * 1.7) * 16 + gust * (nightT() > 0.4 ? -150 : 130);
  // speed & steering
  const steerIn = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  G.steer += (steerIn - G.steer) * Math.min(1, dt * 5);
  const targetSpeed = (playing || G.screen === 'title' ? 232 + nightT() * 58 : 90) + G.steer * 72;
  G.speed += (targetSpeed - G.speed) * Math.min(1, dt * 2.2);
  // vertical flight: hold climbs, release sinks, dive drops fast
  const lift = input.hold ? -1560 : input.dive ? 1500 : 0;
  G.vy += (640 + lift + G.wind * 1.15) * dt;
  G.vy *= Math.pow(0.42, dt); // air damping
  G.vy = clamp(G.vy, -360, 385);
  G.y += G.vy * dt;
  if (G.y < 74) { G.y = 74; G.vy = Math.max(G.vy, 0); }
  if (G.y > 640) { G.y = 640; G.vy = Math.min(G.vy, -60); }
  G.tilt += ((clamp(G.vy / 620, -0.62, 0.62) + G.steer * 0.1) - G.tilt) * Math.min(1, dt * 6);
  G.cam += G.speed * dt;
  G.dist = G.cam / 46;
  spawnAhead();
  // tail ribbon follows with lag
  let px = KITE_X - 34, py = G.y + 16;
  for (const seg of G.tail) {
    const dx = seg.x - px, dy = seg.y - py;
    const d = Math.hypot(dx, dy) || 1, want = 14;
    seg.x = px + dx / d * want; seg.y = py + dy / d * want + Math.sin(G.t * 5 - seg.x * 0.02) * 0.7;
    px = seg.x; py = seg.y;
  }
  // trail sparkles
  G.trailTimer -= dt;
  if (G.trailTimer <= 0) {
    G.trailTimer = 0.035;
    G.parts.push({ x: KITE_X - 30, y: G.y + 14, vx: -70 - rng() * 60, vy: 16 + (rng() - 0.5) * 44, life: 0.9, max: 0.9, c: rng() < 0.6 ? '#ffd98a' : '#9fd8ff', s: 1.6 + rng() * 2 });
  }
  for (const p of G.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 26 * dt; p.life -= dt; }
  G.parts = G.parts.filter((p) => p.life > 0);
  for (const tx of G.texts) { tx.y -= 44 * dt; tx.life -= dt; }
  G.texts = G.texts.filter((tx) => tx.life > 0);
  G.shake = Math.max(0, G.shake - dt * 34);
  G.flash = Math.max(0, G.flash - dt * 1.6);
  G.invuln = Math.max(0, G.invuln - dt);
  for (const c of G.clouds) c.y += Math.sin(G.t * 0.6 + c.seed) * 4 * dt + c.drift * dt * 0.2;
  if (!playing) return;
  const kiteWX = G.cam + KITE_X;
  // lantern rings: judge the crossing plane
  for (const r of G.ringsArr) {
    if (r.state !== 'wait') continue;
    if (kiteWX >= r.x) {
      G.ringsSeen++;
      if (Math.abs(G.y - r.y) <= r.r - 8) {
        r.state = 'got'; G.rings++; G.combo = Math.min(G.combo + 1, 9);
        G.bestCombo = Math.max(G.bestCombo, G.combo);
        const pts = 100 + (G.combo - 1) * 40;
        G.score += pts;
        burst(KITE_X + 10, G.y, 30, ['#ffd98a', '#ff9d5c', '#fff3cf'], 210, 0.9, 3.2);
        floatText(KITE_X + 44, r.y - 74, `穿环 +${pts}`, '#ffd98a', true);
        if (G.combo >= 3) floatText(KITE_X + 44, r.y - 38, `连击 ×${G.combo}`, '#9fd8ff', false);
        AudioSys.ring(G.combo);
      } else {
        r.state = 'missed';
        if (G.combo >= 2) floatText(KITE_X + 44, G.y - 60, '连击中断', '#aebbe0', false);
        G.combo = 0;
      }
    }
  }
  // stardust
  for (const s of G.starsArr) {
    if (s.got) continue;
    const sx = s.x - G.cam;
    if (Math.abs(sx - KITE_X) < 46 && Math.abs(s.y - G.y) < 46) {
      s.got = true; G.starsGot++; G.score += 15;
      burst(KITE_X + 16, G.y, 8, ['#ffe9a8', '#fff8e0'], 110, 0.55, 2.2);
      AudioSys.star(G.starsGot);
    }
  }
  // storm clouds
  if (G.invuln <= 0) {
    for (const c of G.clouds) {
      const sx = c.x - G.cam;
      if (Math.abs(sx - KITE_X) < c.w * 0.42 && Math.abs(c.y - G.y) < 44) { hit('cloud'); break; }
    }
  }
  // rooftops
  if (G.screen === 'play' && G.y + 20 > roofYAt(kiteWX)) hit('roof');
  AudioSys.update(dt, G.speed, playing);
}
function autopilot() {
  // steer for the next ring, keep off clouds and roofs (used by title drift + screenshots)
  let target = 310;
  const kiteWX = G.cam + KITE_X;
  const next = G.ringsArr.find((r) => r.state === 'wait' && r.x > kiteWX - 30);
  if (next) target = next.y;
  for (const c of G.clouds) {
    const ahead = c.x - kiteWX;
    if (ahead > 0 && ahead < 330 && Math.abs(c.y - G.y) < 105) target = c.y + (G.y <= c.y ? -165 : 165);
  }
  target = clamp(target, 192, 455);
  input.hold = (G.y + G.vy * 0.32) > target + 6;
  input.dive = (G.y + G.vy * 0.2) < target - 130;
  input.right = false; input.left = false;
}
function titleDrift() {
  const target = 318 + Math.sin(G.t * 0.55) * 52;
  input.hold = (G.y + G.vy * 0.32) > target + 6;
  input.dive = false; input.left = false; input.right = false;
}
function startRun() {
  const keepScreen = 'play';
  newGame(); G.screen = keepScreen;
  statusEl.textContent = 'Flying. Hold Space or mouse to climb, release to sink. Thread the lantern rings.';
}

// ---------- drawing ----------
const STARS = (() => {
  const r = mulberry32(99); const a = [];
  for (let i = 0; i < 260; i++) a.push({ x: r() * W, y: Math.pow(r(), 1.5) * 560, s: 0.6 + r() * 1.9, tw: r() * 6.28 });
  return a;
})();
function ridgeY(x, base, amp, s1, s2, ph) {
  return base - Math.pow(Math.abs(Math.sin(x * s1 + ph)), 0.55) * amp - Math.abs(Math.sin(x * s2 + ph * 2.1)) * amp * 0.30;
}
function drawSky(nt) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, mix([24, 38, 92], [4, 8, 34], nt));
  g.addColorStop(0.55, mix([43, 58, 122], [12, 20, 58], nt));
  g.addColorStop(0.82, mix([96, 84, 128], [26, 34, 78], nt));
  g.addColorStop(1, mix([150, 102, 92], [44, 44, 84], nt));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // stars
  for (const s of STARS) {
    const x = ((s.x - G.cam * 0.012) % W + W) % W;
    const a = (0.25 + nt * 0.75) * (0.55 + 0.45 * Math.sin(G.t * 2.2 + s.tw));
    ctx.globalAlpha = a; ctx.fillStyle = '#eaf1ff';
    ctx.beginPath(); ctx.arc(x, s.y, s.s, 0, 6.29); ctx.fill();
    if (s.s > 2.1) { ctx.fillRect(x - 5, s.y - 0.6, 10, 1.2); ctx.fillRect(x - 0.6, s.y - 5, 1.2, 10); }
  }
  ctx.globalAlpha = 1;
  // full moon with parallax drift
  const mx = 1006 - (G.cam * 0.02 % 90), my = 138 + nt * 26, mr = 76;
  const glow = ctx.createRadialGradient(mx, my, mr * 0.4, mx, my, mr * 3.4);
  glow.addColorStop(0, 'rgba(255,240,200,0.5)'); glow.addColorStop(0.4, 'rgba(220,228,255,0.16)'); glow.addColorStop(1, 'rgba(220,228,255,0)');
  ctx.fillStyle = glow; ctx.fillRect(mx - mr * 3.4, my - mr * 3.4, mr * 6.8, mr * 6.8);
  const mg = ctx.createRadialGradient(mx - 22, my - 24, 8, mx, my, mr);
  mg.addColorStop(0, '#fffbe9'); mg.addColorStop(0.75, '#f7ead0'); mg.addColorStop(1, '#e8d5ae');
  ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, mr, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(196,172,128,0.35)';
  [[-28, -12, 13], [18, 22, 17], [34, -30, 9], [-6, 40, 10], [44, 8, 7]].forEach(([dx, dy, r]) => {
    ctx.beginPath(); ctx.arc(mx + dx, my + dy, r, 0, 6.29); ctx.fill();
  });
  ctx.strokeStyle = 'rgba(255,246,214,0.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(mx, my, mr + 9, 0, 6.29); ctx.stroke();
  // thin cloud veils crossing the moon
  ctx.fillStyle = 'rgba(30,40,84,0.35)';
  for (let i = 0; i < 3; i++) {
    const cx = ((i * 520 + G.t * (7 + i * 3) - G.cam * 0.05) % (W + 480) + W + 480) % (W + 480) - 240;
    const cy = 92 + i * 54;
    ctx.beginPath(); ctx.ellipse(cx, cy, 190, 15 + i * 4, 0, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + 90, cy + 10, 130, 11, 0, 0, 6.29); ctx.fill();
  }
}
function drawMountains(nt) {
  const layers = [
    { par: 0.08, base: 545, amp: 215, s1: 0.0016, s2: 0.0042, ph: 1.7, col: mix([52, 66, 122], [16, 24, 62], nt), edge: 'rgba(190,205,255,0.35)' },
    { par: 0.18, base: 600, amp: 185, s1: 0.0021, s2: 0.0056, ph: 4.2, col: mix([38, 50, 102], [11, 17, 48], nt), edge: 'rgba(160,180,240,0.3)' },
    { par: 0.34, base: 662, amp: 140, s1: 0.0028, s2: 0.0075, ph: 2.6, col: mix([26, 34, 78], [7, 11, 36], nt), edge: 'rgba(140,165,230,0.28)' },
  ];
  for (const L of layers) {
    ctx.beginPath(); ctx.moveTo(-4, H);
    for (let x = -4; x <= W + 8; x += 8) ctx.lineTo(x, ridgeY(x + G.cam * L.par, L.base, L.amp, L.s1, L.s2, L.ph));
    ctx.lineTo(W + 4, H); ctx.closePath();
    ctx.fillStyle = L.col; ctx.fill();
    ctx.strokeStyle = L.edge; ctx.lineWidth = 1.6; ctx.stroke();
  }
  // pine silhouettes along the near ridge
  ctx.fillStyle = mix([18, 26, 60], [5, 8, 28], nt);
  for (let i = 0; i < 26; i++) {
    const wx = Math.floor(G.cam * 0.34 / 150) * 150 + i * 150 + hash(i + Math.floor(G.cam * 0.34 / 150)) * 70;
    const sx = wx - G.cam * 0.34;
    if (sx < -30 || sx > W + 30) continue;
    const gy = ridgeY(wx, 662, 140, 0.0028, 0.0075, 2.6) + 4;
    const th = 26 + hash(wx) * 22;
    ctx.fillRect(sx - 1.6, gy - th * 0.4, 3.2, th * 0.4);
    for (let tier = 0; tier < 3; tier++) {
      const tw = (20 - tier * 5) * (th / 36), ty = gy - th * 0.32 - tier * th * 0.24;
      ctx.beginPath(); ctx.moveTo(sx - tw, ty); ctx.lineTo(sx + tw, ty); ctx.lineTo(sx, ty - th * 0.34); ctx.closePath(); ctx.fill();
    }
  }
  // distant pagoda silhouette on the mid ridge
  const px = ((880 - G.cam * 0.18) % (W + 700) + W + 700) % (W + 700) - 200;
  const py = ridgeY(px + G.cam * 0.18, 600, 185, 0.0021, 0.0056, 4.2) + 6;
  ctx.fillStyle = mix([30, 40, 88], [9, 14, 42], nt);
  for (let i = 0; i < 5; i++) {
    const wdt = 74 - i * 11, yy = py - i * 30;
    ctx.beginPath();
    ctx.moveTo(px - wdt / 2 - 12, yy); ctx.quadraticCurveTo(px, yy - 17, px + wdt / 2 + 12, yy);
    ctx.quadraticCurveTo(px, yy - 5, px - wdt / 2 - 12, yy); ctx.fill();
    ctx.fillRect(px - wdt / 2 + 8, yy, wdt - 16, 26);
  }
  ctx.fillRect(px - 2, py - 168, 4, 24);
  ctx.fillStyle = 'rgba(255,196,110,0.9)';
  for (let i = 0; i < 5; i++) ctx.fillRect(px - 4, py - i * 30 + 8, 8, 10);
}
function drawMidTown(nt) {
  // parallax rooftops with lit windows, between mountains and the flight lane
  const par = 0.55, base = 652;
  const start = Math.floor(G.cam * par / 210) - 1;
  for (let i = start; i < start + 9; i++) {
    const wx = i * 210, sx = wx - G.cam * par;
    const top = base - 52 - hash(i + 77) * 74;
    ctx.fillStyle = mix([20, 27, 64], [6, 9, 30], nt);
    ctx.fillRect(sx + 14, top + 16, 182, H - top);
    ctx.beginPath(); // upturned eave roof
    ctx.moveTo(sx - 6, top + 22);
    ctx.quadraticCurveTo(sx + 105, top - 22, sx + 216, top + 22);
    ctx.quadraticCurveTo(sx + 105, top + 4, sx - 6, top + 22);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,190,100,0.85)';
    for (let wy = 0; wy < 3; wy++) for (let wxn = 0; wxn < 4; wxn++) {
      if (hash(i * 31 + wy * 7 + wxn) > 0.45) ctx.fillRect(sx + 34 + wxn * 42, top + 34 + wy * 30, 13, 16);
    }
  }
}

function drawLantern(x, y, s, sway, warm = '#ffb35c') {
  ctx.save(); ctx.translate(x, y); ctx.rotate(sway);
  const glow = ctx.createRadialGradient(0, 8 * s, 1, 0, 8 * s, 30 * s);
  glow.addColorStop(0, 'rgba(255,178,92,0.55)'); glow.addColorStop(1, 'rgba(255,178,92,0)');
  ctx.fillStyle = glow; ctx.fillRect(-30 * s, -22 * s, 60 * s, 60 * s);
  ctx.strokeStyle = 'rgba(20,16,30,0.8)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(0, -8 * s); ctx.lineTo(0, 0); ctx.stroke();
  const g = ctx.createLinearGradient(0, 0, 0, 20 * s);
  g.addColorStop(0, '#ffd98a'); g.addColorStop(0.5, warm); g.addColorStop(1, '#e86a3a');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(0, 10 * s, 10.5 * s, 11.5 * s, 0, 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(150,50,30,0.55)'; ctx.lineWidth = 1;
  for (const f of [-0.6, -0.3, 0, 0.3, 0.6]) {
    ctx.beginPath(); ctx.ellipse(f * 10.5 * s, 10 * s, Math.max(1.2, (1 - Math.abs(f)) * 10.5 * s), 11.5 * s, 0, 0, 6.29); ctx.stroke();
  }
  ctx.fillStyle = '#7a2e22'; ctx.fillRect(-4.5 * s, -2.5 * s, 9 * s, 3.4 * s); ctx.fillRect(-4.5 * s, 20 * s, 9 * s, 3.4 * s);
  ctx.strokeStyle = '#c9403a'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(0, 23 * s); ctx.lineTo(Math.sin(G.t * 3 + x) * 3 * s, 33 * s); ctx.stroke();
  ctx.restore();
}
function drawForegroundRoofs(nt) {
  const start = Math.floor(G.cam / 340) - 1;
  for (let i = start; i < start + 6; i++) {
    const hs = houseAt(i * 340 + 1);
    const sx = hs.x - G.cam;
    // body
    ctx.fillStyle = mix([17, 22, 52], [5, 7, 24], nt);
    ctx.beginPath(); ctx.moveTo(sx - 8, H);
    for (let x = 0; x <= 340; x += 17) ctx.lineTo(sx + x, roofYAt(hs.x + x) + 26);
    ctx.lineTo(sx + 348, H); ctx.closePath(); ctx.fill();
    // tiled roof cap following the collision curve
    ctx.beginPath();
    for (let x = -14; x <= 354; x += 12) {
      const y = roofYAt(hs.x + clamp(x, 0, 340)) - Math.pow(Math.abs(x - 170) / 184, 6) * -16 + (x < 0 || x > 340 ? -12 : 0);
      if (x === -14) ctx.moveTo(sx + x, y + 8); else ctx.lineTo(sx + x, y);
    }
    for (let x = 354; x >= -14; x -= 12) ctx.lineTo(sx + x, roofYAt(hs.x + clamp(x, 0, 340)) + 46);
    ctx.closePath();
    const rg = ctx.createLinearGradient(0, hs.top - 60, 0, hs.top + 40);
    rg.addColorStop(0, mix([44, 52, 104], [18, 24, 60], nt));
    rg.addColorStop(1, mix([22, 28, 66], [8, 11, 34], nt));
    ctx.fillStyle = rg; ctx.fill();
    ctx.strokeStyle = 'rgba(170,195,255,0.4)'; ctx.lineWidth = 2; ctx.stroke();
    // tile ribs + ridge ornaments
    ctx.strokeStyle = 'rgba(10,14,38,0.5)'; ctx.lineWidth = 1.4;
    for (let x = 16; x < 340; x += 26) {
      ctx.beginPath(); ctx.moveTo(sx + x, roofYAt(hs.x + x) + 3); ctx.lineTo(sx + x - 5, roofYAt(hs.x + x) + 42); ctx.stroke();
    }
    ctx.fillStyle = mix([52, 62, 118], [22, 30, 70], nt);
    ctx.beginPath(); ctx.arc(sx + 170, roofYAt(hs.x + 170) - 5, 8, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.moveTo(sx + 162, roofYAt(hs.x + 170) - 8); ctx.lineTo(sx + 170, roofYAt(hs.x + 170) - 24); ctx.lineTo(sx + 178, roofYAt(hs.x + 170) - 8); ctx.fill();
    // lit windows + a hanging lantern at the eave
    for (let wn = 0; wn < 5; wn++) {
      if (hash(i * 13 + wn * 3) > 0.38) {
        const wxp = sx + 36 + wn * 64, wyp = hs.top + 52 + (wn % 2) * 26;
        if (wyp < H - 26) {
          ctx.fillStyle = 'rgba(255,186,96,0.92)'; ctx.fillRect(wxp, wyp, 20, 26);
          ctx.strokeStyle = 'rgba(60,30,20,0.8)'; ctx.lineWidth = 1.6; ctx.strokeRect(wxp, wyp, 20, 26);
          ctx.beginPath(); ctx.moveTo(wxp + 10, wyp); ctx.lineTo(wxp + 10, wyp + 26); ctx.moveTo(wxp, wyp + 13); ctx.lineTo(wxp + 20, wyp + 13); ctx.stroke();
        }
      }
    }
    if (hash(i + 31) > 0.3) drawLantern(sx + 52 + hash(i + 7) * 230, roofYAt(hs.x + 170) + 26, 0.95, Math.sin(G.t * 1.8 + i * 2.1) * 0.09);
  }
}
function drawRing(r, isNext) {
  const sx = r.x - G.cam, sy = r.y + Math.sin(G.t * 1.6 + r.pulse) * 5;
  if (sx < -160 || sx > W + 160) return;
  const done = r.state === 'got', missed = r.state === 'missed';
  const alpha = missed ? 0.28 : 1;
  ctx.save(); ctx.globalAlpha = alpha;
  const glow = ctx.createRadialGradient(sx, sy, r.r * 0.3, sx, sy, r.r * 1.9);
  glow.addColorStop(0, done ? 'rgba(140,255,190,0.28)' : 'rgba(255,190,100,0.30)');
  glow.addColorStop(1, 'rgba(255,190,100,0)');
  ctx.fillStyle = glow; ctx.fillRect(sx - r.r * 1.9, sy - r.r * 1.9, r.r * 3.8, r.r * 3.8);
  ctx.fillStyle = done ? 'rgba(120,255,180,0.10)' : 'rgba(255,214,140,0.09)';
  ctx.beginPath(); ctx.arc(sx, sy, r.r, 0, 6.29); ctx.fill();
  ctx.lineWidth = isNext ? 7 : 5;
  ctx.strokeStyle = done ? '#8ff0b8' : missed ? '#7d8ab0' : '#ffc46b';
  ctx.shadowColor = done ? '#5fe8a0' : '#ffab4a'; ctx.shadowBlur = isNext ? 26 : 14;
  ctx.beginPath(); ctx.arc(sx, sy, r.r, 0, 6.29); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,244,210,0.85)';
  ctx.beginPath(); ctx.arc(sx, sy, r.r - 7, 0, 6.29); ctx.stroke();
  // lanterns strung around the ring
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 + Math.sin(G.t * 1.3 + r.pulse) * 0.05;
    drawLantern(sx + Math.cos(a) * r.r, sy + Math.sin(a) * r.r - 8, 0.62, Math.sin(G.t * 2.4 + i * 1.7) * 0.12);
  }
  if (isNext && G.screen === 'play') {
    ctx.fillStyle = '#ffe2a8'; ctx.font = '700 17px "Noto Sans CJK SC", sans-serif';
    ctx.textAlign = 'center';
    if (sy - r.r > 128) {
      ctx.fillText('目标环', sx, sy - r.r - 34);
      ctx.beginPath(); ctx.moveTo(sx - 8, sy - r.r - 26); ctx.lineTo(sx + 8, sy - r.r - 26); ctx.lineTo(sx, sy - r.r - 14); ctx.fill();
    } else {
      ctx.fillText('目标环', sx, sy + r.r + 44);
      ctx.beginPath(); ctx.moveTo(sx - 8, sy + r.r + 26); ctx.lineTo(sx + 8, sy + r.r + 26); ctx.lineTo(sx, sy + r.r + 14); ctx.fill();
    }
  }
  ctx.restore();
}
function drawCloud(c) {
  const sx = c.x - G.cam;
  if (sx < -260 || sx > W + 260) return;
  ctx.save();
  const puffs = 7;
  for (let i = 0; i < puffs; i++) {
    const f = i / (puffs - 1) - 0.5;
    const px = sx + f * c.w * 1.25;
    const py = c.y + Math.sin(c.seed + i * 2.3) * 13 - (1 - Math.abs(f) * 2) * 12;
    const pr = c.w * (0.30 - Math.abs(f) * 0.17) * (0.85 + hash(c.seed + i) * 0.35);
    const g = ctx.createRadialGradient(px, py - pr * 0.4, 2, px, py, pr * 1.5);
    g.addColorStop(0, '#454e78'); g.addColorStop(0.7, '#262e52'); g.addColorStop(1, 'rgba(22,28,54,0.92)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(px, py, pr * 1.55, pr * 0.66, 0, 0, 6.29); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(190,205,255,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(sx, c.y - 16, c.w * 0.62, 30, 0, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
  // occasional lightning flicker inside
  if (hash(Math.floor(G.t * 2.4) + c.seed) > 0.86) {
    ctx.strokeStyle = 'rgba(255,240,170,0.9)'; ctx.lineWidth = 2.4;
    ctx.beginPath();
    let lx = sx + (hash(c.seed) - 0.5) * 50, ly = c.y + 6;
    ctx.moveTo(lx, ly);
    for (let i = 0; i < 4; i++) { lx += (hash(c.seed + i + G.t) - 0.5) * 26; ly += 15; ctx.lineTo(lx, ly); }
    ctx.stroke();
  }
  ctx.restore();
}
function drawStardust(s) {
  const sx = s.x - G.cam;
  if (sx < -40 || sx > W + 40 || s.got) return;
  const tw = 0.7 + 0.3 * Math.sin(G.t * 5 + s.tw);
  ctx.save(); ctx.translate(sx, s.y + Math.sin(G.t * 2.6 + s.tw) * 4); ctx.scale(tw, tw);
  ctx.shadowColor = '#ffcf6e'; ctx.shadowBlur = 14;
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  ctx.moveTo(0, -13); ctx.quadraticCurveTo(2.4, -2.4, 13, 0); ctx.quadraticCurveTo(2.4, 2.4, 0, 13);
  ctx.quadraticCurveTo(-2.4, 2.4, -13, 0); ctx.quadraticCurveTo(-2.4, -2.4, 0, -13);
  ctx.fill(); ctx.restore();
}

function drawKite() {
  const blink = G.invuln > 0 && G.screen === 'play' && Math.floor(G.t * 12) % 2 === 0;
  // ribbon tail with alternating bows
  ctx.lineCap = 'round';
  for (let i = G.tail.length - 1; i > 0; i--) {
    const a = G.tail[i], b = G.tail[i - 1];
    ctx.strokeStyle = i % 2 ? 'rgba(232,84,60,0.9)' : 'rgba(255,196,107,0.9)';
    ctx.lineWidth = 7 - i * 0.18;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    if (i % 3 === 0) {
      ctx.fillStyle = i % 2 ? '#ff8a5c' : '#ffd98a';
      ctx.beginPath(); ctx.ellipse(a.x, a.y, 6.4, 3.5, Math.sin(G.t * 4 + i) * 0.6, 0, 6.29); ctx.fill();
    }
  }
  ctx.save();
  ctx.translate(KITE_X, G.y); ctx.rotate(G.tilt);
  if (blink) ctx.globalAlpha = 0.35;
  const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 105);
  glow.addColorStop(0, 'rgba(255,205,120,0.55)'); glow.addColorStop(1, 'rgba(255,205,120,0)');
  ctx.fillStyle = glow; ctx.fillRect(-105, -105, 210, 210);
  // side wings (swallow shape)
  const flap = Math.sin(G.t * 7) * 5;
  for (const dir of [-1, 1]) {
    const wg = ctx.createLinearGradient(0, 0, dir * 66, 0);
    wg.addColorStop(0, '#fff3cf'); wg.addColorStop(1, '#ffb35c');
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.quadraticCurveTo(dir * 48, -34 - flap, dir * 70, -6 - flap);
    ctx.quadraticCurveTo(dir * 40, 8, 0, 16);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(160,60,40,0.75)'; ctx.lineWidth = 2; ctx.stroke();
  }
  // diamond body
  const bg = ctx.createLinearGradient(0, -52, 0, 56);
  bg.addColorStop(0, '#fff8e2'); bg.addColorStop(0.55, '#ffe3a8'); bg.addColorStop(1, '#ffb35c');
  ctx.fillStyle = bg;
  ctx.shadowColor = 'rgba(255,180,90,0.9)'; ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.moveTo(0, -54); ctx.quadraticCurveTo(34, -18, 30, 8); ctx.quadraticCurveTo(18, 36, 0, 58);
  ctx.quadraticCurveTo(-18, 36, -30, 8); ctx.quadraticCurveTo(-34, -18, 0, -54);
  ctx.fill(); ctx.shadowBlur = 0;
  ctx.strokeStyle = '#c9403a'; ctx.lineWidth = 3; ctx.stroke();
  // bamboo frame
  ctx.strokeStyle = 'rgba(120,72,36,0.85)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(0, -54); ctx.lineTo(0, 58); ctx.moveTo(-30, 2); ctx.lineTo(30, 2); ctx.stroke();
  // painted swirl + brush dot eye
  ctx.strokeStyle = '#2e5f8a'; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.arc(0, -8, 13, 0.4, 5.4); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -8, 6.5, 2.2, 8.2); ctx.stroke();
  ctx.fillStyle = '#c9403a';
  ctx.beginPath(); ctx.arc(0, 26, 5.5, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#22304f';
  ctx.beginPath(); ctx.arc(-11, -30, 2.6, 0, 6.29); ctx.arc(11, -30, 2.6, 0, 6.29); ctx.fill();
  ctx.restore();
  // kite string trailing down-left
  ctx.strokeStyle = 'rgba(230,238,255,0.35)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(KITE_X - 6, G.y + 30);
  ctx.quadraticCurveTo(KITE_X - 150, G.y + 130 + Math.sin(G.t * 2) * 12, KITE_X - 310, H + 10);
  ctx.stroke();
}
function drawParticlesAndTexts() {
  for (const p of G.parts) {
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.c;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
  for (const tx of G.texts) {
    ctx.globalAlpha = clamp(tx.life, 0, 1);
    ctx.font = tx.big ? '800 27px "Noto Sans CJK SC", sans-serif' : '700 19px "Noto Sans CJK SC", sans-serif';
    ctx.fillStyle = 'rgba(8,12,34,0.65)'; ctx.fillText(tx.str, tx.x + 2, tx.y + 2);
    ctx.fillStyle = tx.color; ctx.fillText(tx.str, tx.x, tx.y);
  }
  ctx.globalAlpha = 1;
}
function panel(x, y, w, h, r = 14) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = 'rgba(9,14,40,0.62)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,205,130,0.4)'; ctx.lineWidth = 1.4; ctx.stroke();
}
function drawHUD() {
  const alt = Math.max(0, Math.round((615 - G.y) * 0.92 + 42));
  const spd = Math.round(G.speed * 0.37);
  let hdg = Math.round(90 + Math.atan2(G.vy, Math.max(60, G.speed)) * 57.3 + G.steer * 14);
  hdg = ((hdg % 360) + 360) % 360;
  // instruments, top-left
  panel(18, 16, 392, 78);
  const cells = [['ALT 高度', `${alt} m`], ['SPD 速度', `${spd} km/h`], ['HDG 航向', `${String(hdg).padStart(3, '0')}°`]];
  cells.forEach(([label, val], i) => {
    const x = 38 + i * 132;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9fd8ff'; ctx.font = '700 14px "Noto Sans CJK SC", sans-serif';
    ctx.fillText(label, x, 42);
    ctx.fillStyle = '#fff3cf'; ctx.font = '800 24px ui-monospace, Menlo, monospace';
    ctx.shadowColor = 'rgba(255,190,100,0.8)'; ctx.shadowBlur = 9;
    ctx.fillText(val, x, 76); ctx.shadowBlur = 0;
  });
  // compass tape, top-centre
  panel(462, 16, 356, 44, 12);
  ctx.save(); ctx.beginPath(); ctx.roundRect(462, 16, 356, 44, 12); ctx.clip();
  ctx.textAlign = 'center'; ctx.font = '700 15px ui-monospace, monospace';
  const startDeg = Math.round((hdg - 62) / 15) * 15;
  for (let degRaw = startDeg; degRaw <= startDeg + 135; degRaw += 15) {
    const deg = ((degRaw % 360) + 360) % 360;
    const x = 640 + (degRaw - hdg) * 2.7;
    ctx.fillStyle = deg % 90 === 0 ? '#ffd98a' : '#aebbe0';
    const name = deg === 0 ? 'N 北' : deg === 90 ? 'E 东' : deg === 180 ? 'S 南' : deg === 270 ? 'W 西' : String(deg);
    ctx.fillText(name, x, 44);
    ctx.fillRect(x - 1, 48, 2, 8);
  }
  ctx.restore();
  ctx.fillStyle = '#ff8a5c';
  ctx.beginPath(); ctx.moveTo(632, 16); ctx.lineTo(648, 16); ctx.lineTo(640, 28); ctx.fill();
  // score / combo / lives, top-right
  panel(906, 16, 356, 78);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#9fd8ff'; ctx.font = '700 14px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('SCORE 分数', 926, 42); ctx.fillText('COMBO 连击', 1052, 42); ctx.fillText('纸鸢', 1172, 42);
  ctx.fillStyle = '#fff3cf'; ctx.font = '800 27px ui-monospace, Menlo, monospace';
  ctx.shadowColor = 'rgba(255,190,100,0.8)'; ctx.shadowBlur = 9;
  ctx.fillText(String(G.score), 926, 76);
  ctx.fillStyle = G.combo >= 2 ? '#9fd8ff' : '#fff3cf';
  ctx.fillText('×' + Math.max(1, G.combo), 1052, 76); ctx.shadowBlur = 0;
  for (let i = 0; i < 3; i++) {
    const x = 1184 + i * 27, y = 64;
    ctx.save(); ctx.translate(x, y); ctx.rotate(0.5);
    ctx.fillStyle = i < G.lives ? '#ffb35c' : 'rgba(120,130,170,0.35)';
    ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(9, 0); ctx.lineTo(0, 15); ctx.lineTo(-9, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = i < G.lives ? '#c9403a' : 'rgba(120,130,170,0.5)'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.restore();
  }
  // wind + distance, bottom-left
  panel(18, H - 66, 330, 50, 12);
  ctx.textAlign = 'left'; ctx.fillStyle = '#9fd8ff'; ctx.font = '700 14px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('WIND 夜风', 36, H - 38);
  const wv = clamp(G.wind / 170, -1, 1);
  ctx.fillStyle = 'rgba(160,180,230,0.3)'; ctx.fillRect(128, H - 46, 120, 9);
  ctx.fillStyle = wv >= 0 ? '#8ff0b8' : '#ff9d7a';
  if (wv >= 0) ctx.fillRect(188, H - 46, wv * 60, 9); else ctx.fillRect(188 + wv * 60, H - 46, -wv * 60, 9);
  ctx.fillStyle = '#fff3cf'; ctx.font = '700 15px ui-monospace, monospace';
  ctx.fillText(`${Math.round(G.dist)} m`, 262, H - 37);
  if (G.gustWarn > 0.25 && G.screen === 'play') {
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffd98a';
    ctx.font = '800 22px "Noto Sans CJK SC", sans-serif';
    ctx.fillText('⚠ 夜风将至 — 稳住纸鸢！', W / 2, 104);
  }
  if (nightT() > 0.55 && G.screen === 'play') {
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(200,214,255,0.85)';
    ctx.font = '700 15px "Noto Sans CJK SC", sans-serif';
    ctx.fillText('夜深 · 风更急', W - 24, H - 26);
  }
}

function drawTitle() {
  ctx.fillStyle = 'rgba(5,9,30,0.34)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd98a'; ctx.font = '700 21px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('月 下 飞 行 · PAPER KITE NIGHT RUN', W / 2, 168);
  ctx.shadowColor = 'rgba(255,180,90,0.85)'; ctx.shadowBlur = 30;
  ctx.fillStyle = '#fff6dd';
  ctx.font = '900 104px "Noto Serif CJK SC", "Songti SC", serif';
  ctx.fillText('纸 鸢 夜 航', W / 2, 282);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#dbe6ff'; ctx.font = '600 21px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('乘夜风越过剪纸山峦与灯笼屋檐，穿过一环环灯火，收集星屑。', W / 2, 332);
  panel(W / 2 - 330, 366, 660, 128, 18);
  ctx.fillStyle = '#fff3cf'; ctx.font = '700 20px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('按住 空格 / 鼠标 / 触摸 —— 上升　·　松开 —— 下沉', W / 2, 408);
  ctx.fillText('← → 或 A / D 调速转向　·　↓ 俯冲　·　P 暂停　·　M 静音', W / 2, 444);
  ctx.fillStyle = '#ffb3a0'; ctx.font = '600 18px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('躲开乌云与屋檐：撞击 3 次，纸鸢坠落。', W / 2, 476);
  const pulse = 0.75 + 0.25 * Math.sin(G.t * 3.4);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#ffd98a'; ctx.font = '800 27px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('— 按 Enter 或点击，起飞 —', W / 2, 556);
  ctx.globalAlpha = 1;
}
function drawEnd() {
  ctx.fillStyle = 'rgba(5,9,30,0.52)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 310, 118, 620, 452, 22);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd98a'; ctx.font = '700 19px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('夜 航 结 束 · FLIGHT LOG', W / 2, 172);
  ctx.shadowColor = 'rgba(255,180,90,0.8)'; ctx.shadowBlur = 22;
  ctx.fillStyle = '#fff6dd'; ctx.font = '900 64px "Noto Serif CJK SC", serif';
  ctx.fillText(G.rating, W / 2, 244);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff3cf'; ctx.font = '800 46px ui-monospace, monospace';
  ctx.fillText(String(G.score), W / 2, 312);
  ctx.fillStyle = '#9fd8ff'; ctx.font = '700 15px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('总 分 SCORE', W / 2, 338);
  const rows = [
    ['穿环 Lantern rings', `${G.rings} / ${G.ringsSeen}`],
    ['最高连击 Best combo', '×' + Math.max(1, G.bestCombo)],
    ['星屑 Stardust', String(G.starsGot)],
    ['夜程 Distance', `${Math.round(G.dist)} m`],
  ];
  rows.forEach(([k, v], i) => {
    const y = 386 + i * 40;
    ctx.textAlign = 'left'; ctx.fillStyle = '#c9d6f5'; ctx.font = '600 19px "Noto Sans CJK SC", sans-serif';
    ctx.fillText(k, W / 2 - 230, y);
    ctx.textAlign = 'right'; ctx.fillStyle = '#ffe9b8'; ctx.font = '800 21px ui-monospace, monospace';
    ctx.fillText(v, W / 2 + 230, y);
  });
  const pulse = 0.75 + 0.25 * Math.sin(G.t * 3.4);
  ctx.globalAlpha = pulse; ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd98a'; ctx.font = '800 25px "Noto Sans CJK SC", sans-serif';
  ctx.fillText('— 按 R 或点击，再飞一次 —', W / 2, 618);
  ctx.globalAlpha = 1;
}
function draw() {
  const nt = nightT();
  ctx.save();
  if (G.shake > 0) ctx.translate((rng() - 0.5) * G.shake, (rng() - 0.5) * G.shake);
  drawSky(nt);
  drawMountains(nt);
  drawMidTown(nt);
  // guide line to next ring
  const kiteWX = G.cam + KITE_X;
  const next = G.ringsArr.find((r) => r.state === 'wait' && r.x > kiteWX - 30);
  if (next && G.screen === 'play') {
    ctx.strokeStyle = 'rgba(255,217,138,0.4)'; ctx.lineWidth = 2; ctx.setLineDash([3, 11]);
    ctx.beginPath(); ctx.moveTo(KITE_X + 44, G.y);
    ctx.quadraticCurveTo((KITE_X + next.x - G.cam) / 2, (G.y + next.y) / 2 - 26, next.x - G.cam - next.r - 6, next.y);
    ctx.stroke(); ctx.setLineDash([]);
  }
  for (const s of G.starsArr) drawStardust(s);
  for (const r of G.ringsArr) drawRing(r, r === next);
  for (const c of G.clouds) drawCloud(c);
  drawForegroundRoofs(nt);
  // wind streaks
  ctx.strokeStyle = 'rgba(200,220,255,0.28)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const sx = ((hash(i + 40) * (W + 300) - G.cam * 1.15 - G.t * (60 + Math.abs(G.wind))) % (W + 300) + W + 300) % (W + 300) - 150;
    const sy = 90 + hash(i + 80) * 430 + Math.sin(G.t * 2 + i) * 7;
    const len = 34 + Math.abs(G.wind) * 0.35 + hash(i) * 30;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx + len / 2, sy - 4, sx + len, sy); ctx.stroke();
  }
  drawKite();
  drawParticlesAndTexts();
  ctx.restore();
  if (G.flash > 0) { ctx.fillStyle = `rgba(255,90,60,${G.flash * 0.35})`; ctx.fillRect(0, 0, W, H); }
  // vignette
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(2,4,18,0)'); vg.addColorStop(1, 'rgba(2,4,18,0.42)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  drawHUD();
  if (G.screen === 'title') drawTitle();
  if (G.screen === 'end') drawEnd();
  if (G.paused && G.screen === 'play') {
    ctx.fillStyle = 'rgba(5,9,30,0.5)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff3cf';
    ctx.font = '800 44px "Noto Sans CJK SC", sans-serif';
    ctx.fillText('暂停 · PAUSED', W / 2, H / 2);
    ctx.font = '600 19px "Noto Sans CJK SC", sans-serif'; ctx.fillStyle = '#c9d6f5';
    ctx.fillText('按 P 继续飞行', W / 2, H / 2 + 44);
  }
}

// ---------- input ----------
function pressAction() {
  AudioSys.init();
  if (G.screen === 'title' || G.screen === 'end') { startRun(); return true; }
  return false;
}
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  AudioSys.init();
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    if (!pressAction()) input.hold = true;
  } else if (e.code === 'Enter' || e.code === 'KeyR') {
    if (G.screen !== 'play') startRun(); else if (e.code === 'KeyR') startRun();
  } else if (e.code === 'ArrowLeft' || e.code === 'KeyA') input.left = true;
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') input.right = true;
  else if (e.code === 'ArrowDown' || e.code === 'KeyS') input.dive = true;
  else if (e.code === 'KeyP' || e.code === 'Escape') { if (G.screen === 'play') G.paused = !G.paused; }
  else if (e.code === 'KeyM') { AudioSys.muted = !AudioSys.muted; if (AudioSys.master) AudioSys.master.gain.value = AudioSys.muted ? 0 : 0.55; }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') input.hold = false;
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') input.left = false;
  if (e.code === 'ArrowRight' || e.code === 'KeyD') input.right = false;
  if (e.code === 'ArrowDown' || e.code === 'KeyS') input.dive = false;
});
canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!pressAction()) input.hold = true; });
window.addEventListener('pointerup', () => { input.hold = false; });
canvas.addEventListener('pointerleave', () => { input.hold = false; });

// ---------- boot, screenshot staging, main loop ----------
function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.width = Math.round(W * scale * dpr);
  canvas.height = Math.round(H * scale * dpr);
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
}
window.addEventListener('resize', fitCanvas);
fitCanvas();
newGame();

function stageShot(name) {
  const dt = 1 / 60;
  const settle = (maxExtra) => {
    for (let i = 0; i < 60 * maxExtra; i++) {
      const kiteWX = G.cam + KITE_X;
      const next = G.ringsArr.find((r) => r.state === 'wait' && r.x > kiteWX);
      const ringSx = next ? next.x - G.cam : 0;
      if (G.y > 215 && G.y < 460 && ringSx > 600 && ringSx < 1100) break;
      autopilot(); step(dt);
      if (G.screen !== 'play' && G.screen !== 'title') break;
    }
  };
  if (name === 'start') {
    G.screen = 'title';
    for (let i = 0; i < 60 * 5; i++) { titleDrift(); step(dt); }
    G.score = 0; G.combo = 0; G.lives = 3;
  } else if (name === 'play') {
    G.screen = 'play';
    for (let i = 0; i < 60 * 9; i++) { autopilot(); step(dt); if (G.screen !== 'play') break; }
    if (G.screen === 'play') settle(7);
  } else if (name === 'night') {
    G.screen = 'play';
    for (let i = 0; i < 60 * 58; i++) { autopilot(); step(dt); if (G.screen !== 'play') break; }
    if (G.screen === 'play') settle(7);
    if (G.screen === 'play' && G.lives < 2) G.lives = 2;
  } else if (name === 'end') {
    G.screen = 'play';
    for (let i = 0; i < 60 * 34; i++) { autopilot(); step(dt); if (G.screen !== 'play') break; }
    if (G.screen === 'play') { G.lives = 1; G.invuln = 0; hit('cloud'); }
    for (let i = 0; i < 60 * 1.2; i++) step(dt);
  }
  input.hold = input.dive = input.left = input.right = false;
  draw();
  window.__ready = true;
}
window.__game = { get state() { return G; }, startRun, step, autopilot, input };

if (SHOT) {
  stageShot(SHOT);
} else {
  let last = performance.now(), acc = 0;
  const frame = (now) => {
    requestAnimationFrame(frame);
    let dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!G.paused) {
      if (G.screen === 'title') titleDrift();
      acc += dt;
      const h = 1 / 120;
      let n = 0;
      while (acc >= h && n < 16) { step(h); acc -= h; n++; }
      if (G.screen === 'title') { G.score = 0; G.combo = 0; G.lives = 3; }
    }
    draw();
  };
  requestAnimationFrame(frame);
  window.__ready = true;
}
