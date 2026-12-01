/* Sumo Arena — 2-player browser game */
(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const WIN_SCORE = 5;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (t) => t * t * (3 - 2 * t);
  const rgba = (hex, a) => {
    const v = hex.replace('#', '');
    const n = parseInt(v.length === 3 ? v.split('').map((c) => c + c).join('') : v, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const mix = (a, b, t) => {
    const pa = parseInt(a.slice(1), 16);
    const pb = parseInt(b.slice(1), 16);
    const r = Math.round(((pa >> 16) & 255) * (1 - t) + ((pb >> 16) & 255) * t);
    const g = Math.round(((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t);
    const bl = Math.round((pa & 255) * (1 - t) + (pb & 255) * t);
    return `rgb(${r},${g},${bl})`;
  };

  const CFG = [
    {
      name: 'PLAYER 1', label: 'CYAN',
      color: '#38e1ff', light: '#c2f7ff', mid: '#22d3ee', dark: '#0e7490', belt: '#062f3d',
    },
    {
      name: 'PLAYER 2', label: 'PINK',
      color: '#ff5d8f', light: '#ffd6e2', mid: '#fb7185', dark: '#be123c', belt: '#3f0717',
    },
  ];

  const state = {
    mode: 'menu', // menu | countdown | playing | roundEnd | matchEnd | paused
    time: 0,
    round: 1,
    scores: [0, 0],
    winner: -1,
    arena: { r0: 300, r: 300, shrink: 0 },
    roundElapsed: 0,
    countT: 0,
    countNum: 4,
    endT: 0,
    banner: null,
    shake: 0,
    muted: false,
    doubleOut: false,
  };

  const el = {
    game: document.getElementById('game'),
    canvas: document.getElementById('arena'),
    start: document.getElementById('startScreen'),
    end: document.getElementById('endScreen'),
    pause: document.getElementById('pauseScreen'),
    round: document.getElementById('roundLabel'),
    pips: [document.getElementById('pips1'), document.getElementById('pips2')],
    endTitle: document.getElementById('endTitle'),
    endScores: [document.getElementById('endScore1'), document.getElementById('endScore2')],
    mute: document.getElementById('muteBtn'),
    startBtn: document.getElementById('startBtn'),
    againBtn: document.getElementById('againBtn'),
    resumeBtn: document.getElementById('resumeBtn'),
    restartBtn: document.getElementById('restartBtn'),
  };

  const ctx = el.canvas.getContext('2d');
  let W = 0, H = 0, DPR = 1, cx = 0, cy = 0, R0 = 300;

  /* ---------------- Audio (synthesized, no assets) ---------------- */

  const Sound = {
    ac: null, master: null, noiseBuf: null, muted: false, lastBump: 0,

    init() {
      if (this.ac) {
        if (this.ac.state === 'suspended') this.ac.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ac = new AC();
      this.master = this.ac.createGain();
      this.master.gain.value = this.muted ? 0 : 0.4;
      this.master.connect(this.ac.destination);
      const len = Math.floor(this.ac.sampleRate * 0.8);
      const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    },

    tone(freq, dur, opts = {}) {
      const c = this.ac;
      if (!c || this.muted) return;
      const { type = 'sine', vol = 0.2, slide = null, delay = 0 } = opts;
      const t0 = c.currentTime + delay;
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t0);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(this.master);
      o.start(t0);
      o.stop(t0 + dur + 0.04);
    },

    noise(dur, opts = {}) {
      const c = this.ac;
      if (!c || this.muted || !this.noiseBuf) return;
      const { freq = 600, q = 1, vol = 0.2, slide = null, delay = 0 } = opts;
      const t0 = c.currentTime + delay;
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq, t0);
      bp.Q.value = q;
      if (slide) bp.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t0 + dur);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(bp).connect(g).connect(this.master);
      src.start(t0);
      src.stop(t0 + dur + 0.03);
    },

    bump(strength) {
      const now = performance.now();
      if (now - this.lastBump < 50) return;
      this.lastBump = now;
      this.noise(0.09, { freq: 240 + 320 * strength, q: 0.8, vol: 0.3 * strength, slide: 120 });
      this.tone(120, 0.12, { type: 'sine', vol: 0.18 * strength, slide: 60 });
    },

    dash() {
      this.noise(0.22, { freq: 1400, q: 0.7, vol: 0.17, slide: 300 });
      this.tone(180, 0.16, { type: 'triangle', vol: 0.08, slide: 340 });
    },

    fall() {
      this.tone(420, 0.45, { type: 'sawtooth', vol: 0.11, slide: 70 });
      this.noise(0.4, { freq: 520, q: 1, vol: 0.1, slide: 100 });
    },

    count() { this.tone(660, 0.1, { type: 'triangle', vol: 0.12 }); },

    push() {
      this.tone(880, 0.16, { type: 'square', vol: 0.06 });
      this.tone(1320, 0.22, { type: 'triangle', vol: 0.08, delay: 0.02 });
    },

    score() {
      [523, 784, 1046].forEach((f, i) =>
        this.tone(f, 0.2, { type: 'triangle', vol: 0.11, delay: i * 0.1 }));
    },

    win() {
      [523, 659, 784, 1046, 1318].forEach((f, i) =>
        this.tone(f, 0.3, { type: 'triangle', vol: 0.1, delay: i * 0.09 }));
    },

    toggle() {
      this.muted = !this.muted;
      if (this.master) this.master.gain.value = this.muted ? 0 : 0.4;
      state.muted = this.muted;
      return this.muted;
    },
  };

  /* ---------------- Canvas, stars, particles, players ---------------- */

  const stars = Array.from({ length: 90 }, () => ({
    x: Math.random(),
    y: Math.random(),
    z: 0.3 + Math.random() * 0.7,
    phase: Math.random() * TAU,
    speed: 0.4 + Math.random() * 1.2,
  }));

  const particles = [];

  function makePlayer(i) {
    return {
      i, cfg: CFG[i],
      x: 0, y: 0, vx: 0, vy: 0, r: 24,
      aim: i === 0 ? 0 : Math.PI,
      dashT: 0, dashCd: 0, dashQueued: false,
      bracing: true, falling: false, fallT: 0, trailT: 0,
    };
  }

  const players = [makePlayer(0), makePlayer(1)];

  function spawnBurst(x, y, color, count, speed, size) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const s = speed * (0.25 + Math.random() * 0.95);
      const life = 0.28 + Math.random() * 0.45;
      particles.push({
        kind: 'spark', x, y,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life, max: life, size: (size || 3) * (0.5 + Math.random()),
        color, drag: 3,
      });
    }
    if (particles.length > 900) particles.splice(0, particles.length - 900);
  }

  function resetPlayer(p, i) {
    p.r = R0 * 0.088;
    const ang = i === 0 ? Math.PI : 0;
    p.x = cx + Math.cos(ang) * R0 * 0.5;
    p.y = cy + Math.sin(ang) * R0 * 0.5;
    p.vx = 0; p.vy = 0;
    p.aim = i === 0 ? 0 : Math.PI;
    p.dashT = 0; p.dashCd = 0; p.dashQueued = false;
    p.bracing = true; p.falling = false; p.fallT = 0; p.trailT = 0;
  }

  function resize() {
    const oldCx = cx, oldCy = cy, oldR0 = R0;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    el.canvas.width = Math.round(W * DPR);
    el.canvas.height = Math.round(H * DPR);
    el.canvas.style.width = W + 'px';
    el.canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    cx = W / 2;
    cy = H / 2 + Math.min(H * 0.035, 34);
    R0 = Math.max(140, Math.min(W * 0.36, H * 0.335, 340));

    if (oldR0 > 0) {
      const f = R0 / oldR0;
      for (const p of players) {
        p.x = cx + (p.x - oldCx) * f;
        p.y = cy + (p.y - oldCy) * f;
        p.vx *= f; p.vy *= f;
        p.r *= f;
      }
      state.arena.r *= f;
    }
    state.arena.r0 = R0;
    if (state.mode === 'menu') players.forEach(resetPlayer);
  }

  /* ---------------- Input ---------------- */

  const keys = new Set();
  const KEYS_P1 = { up: 'KeyW', left: 'KeyA', down: 'KeyS', right: 'KeyD' };
  const KEYS_P2 = { up: 'ArrowUp', left: 'ArrowLeft', down: 'ArrowDown', right: 'ArrowRight' };
  const BLOCK = new Set([
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'Space', 'Enter', 'ShiftRight',
  ]);

  function inputOf(i) {
    const k = i === 0 ? KEYS_P1 : KEYS_P2;
    let x = (keys.has(k.right) ? 1 : 0) - (keys.has(k.left) ? 1 : 0);
    let y = (keys.has(k.down) ? 1 : 0) - (keys.has(k.up) ? 1 : 0);
    if (x && y) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
    return { x, y };
  }

  /* ---------------- Match flow ---------------- */

  const show = (n) => n.classList.remove('hidden');
  const hide = (n) => n.classList.add('hidden');

  function buildPips() {
    for (const box of el.pips) {
      box.innerHTML = '';
      for (let j = 0; j < WIN_SCORE; j++) {
        const s = document.createElement('span');
        s.className = 'pip';
        box.appendChild(s);
      }
    }
  }

  function updateHUD() {
    el.round.textContent = 'ROUND ' + state.round;
    for (let i = 0; i < 2; i++) {
      const kids = el.pips[i].children;
      for (let j = 0; j < kids.length; j++) {
        kids[j].classList.toggle('on', j < state.scores[i]);
      }
    }
  }

  function startMatch() {
    Sound.init();
    state.scores = [0, 0];
    state.round = 1;
    state.winner = -1;
    state.banner = null;
    state.doubleOut = false;
    state.shake = 0;
    hide(el.start);
    hide(el.end);
    hide(el.pause);
    el.game.classList.remove('menu-open');
    beginRound();
    updateHUD();
  }

  function beginRound() {
    state.mode = 'countdown';
    state.countT = 2.25;
    state.countNum = 4;
    state.roundElapsed = 0;
    state.endT = 0;
    state.banner = null;
    state.arena.r0 = R0;
    state.arena.r = R0;
    state.arena.shrink = 0;
    players.forEach(resetPlayer);
    particles.length = 0;
    updateHUD();
  }

  function endRound() {
    if (state.doubleOut) {
      state.doubleOut = false;
      beginRound();
      return;
    }
    if (state.scores[0] >= WIN_SCORE || state.scores[1] >= WIN_SCORE) {
      const w = state.scores[0] >= WIN_SCORE ? 0 : 1;
      state.winner = w;
      state.mode = 'matchEnd';
      state.banner = null;
      showEnd(w);
    } else {
      state.round += 1;
      beginRound();
    }
  }

  /* ---------------- Simulation ---------------- */

  function update(dt) {
    state.shake = Math.max(0, state.shake * Math.exp(-7 * dt));
    updateParticles(dt);

    if (state.banner) {
      state.banner.t += dt;
      if (state.banner.t >= state.banner.dur) state.banner = null;
    }

    if (state.mode === 'countdown') {
      state.countT -= dt;
      const n = Math.max(1, Math.ceil(state.countT / 0.75));
      if (n !== state.countNum) {
        state.countNum = n;
        Sound.count();
      }
      if (state.countT <= 0) {
        state.mode = 'playing';
        state.roundElapsed = 0;
        state.banner = {
          text: 'PUSH!', sub: 'ROUND ' + state.round,
          color: '#ffffff', t: 0, dur: 0.85,
        };
        Sound.push();
      }
    } else if (state.mode === 'playing') {
      state.roundElapsed += dt;
      const p = smooth(clamp((state.roundElapsed - 4) / 26, 0, 1));
      state.arena.shrink = p;
      state.arena.r = state.arena.r0 * (1 - 0.58 * p);

      let remaining = dt;
      while (remaining > 0) {
        const step = Math.min(remaining, 1 / 120);
        physics(step);
        remaining -= step;
      }
      checkFalls();
      if (state.mode === 'playing' && state.roundElapsed > 33) timeoutRound();
    } else if (state.mode === 'roundEnd') {
      state.endT -= dt;
      settle(dt);
      if (state.endT <= 0) endRound();
    } else if (state.mode === 'matchEnd') {
      settle(dt);
    }
  }

  function physics(dt) {
    const scale = R0 / 300;
    const ACCEL = 2400 * scale;
    const DASH_V = 950 * scale;
    const DASH_T = 0.16;
    const DASH_CD = 1.05;

    for (const p of players) {
      if (p.falling) continue;
      p.dashCd = Math.max(0, p.dashCd - dt);

      if (p.dashQueued) {
        p.dashQueued = false;
        if (p.dashCd <= 0 && p.dashT <= 0) {
          const inp = inputOf(p.i);
          let dx = inp.x, dy = inp.y;
          if (!dx && !dy) {
            dx = Math.cos(p.aim);
            dy = Math.sin(p.aim);
          }
          p.vx = dx * DASH_V;
          p.vy = dy * DASH_V;
          p.aim = Math.atan2(dy, dx);
          p.dashT = DASH_T;
          p.dashCd = DASH_CD;
          p.bracing = false;
          Sound.dash();
          state.shake = Math.min(12, state.shake + 2.5);
          spawnBurst(p.x - dx * p.r * 0.8, p.y - dy * p.r * 0.8, p.cfg.light, 10, 140 * scale, 2.5);
        }
      }

      if (p.dashT > 0) {
        p.dashT = Math.max(0, p.dashT - dt);
        const f = Math.exp(-1.2 * dt);
        p.vx *= f;
        p.vy *= f;
        p.trailT += dt;
        if (p.trailT >= 0.018) {
          p.trailT = 0;
          particles.push({
            kind: 'trail',
            x: p.x - p.vx * 0.004,
            y: p.y - p.vy * 0.004,
            vx: -p.vx * 0.1 + (Math.random() - 0.5) * 40,
            vy: -p.vy * 0.1 + (Math.random() - 0.5) * 40,
            life: 0.3, max: 0.3,
            size: p.r * 0.55 * (0.6 + Math.random() * 0.5),
            color: p.cfg.light, drag: 2,
          });
        }
      } else {
        const inp = inputOf(p.i);
        const moving = inp.x !== 0 || inp.y !== 0;
        p.bracing = !moving;
        if (moving) p.aim = Math.atan2(inp.y, inp.x);
        p.vx += inp.x * ACCEL * dt;
        p.vy += inp.y * ACCEL * dt;
        const drag = moving ? 6.5 : 13;
        const f = Math.exp(-drag * dt);
        p.vx *= f;
        p.vy *= f;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const sp = Math.hypot(p.vx, p.vy);
      const cap = 1600 * scale;
      if (sp > cap) {
        p.vx *= cap / sp;
        p.vy *= cap / sp;
      }
    }

    collide(players[0], players[1]);
  }

  function collide(a, b) {
    if (a.falling || b.falling) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    const min = a.r + b.r;
    if (dist >= min) return;

    const nd = dist || 0.001;
    const nx = dx / nd;
    const ny = dy / nd;
    const overlap = min - nd;

    const mA = a.bracing ? 2.8 : a.dashT > 0 ? 2.1 : 1;
    const mB = b.bracing ? 2.8 : b.dashT > 0 ? 2.1 : 1;
    const imA = 1 / mA;
    const imB = 1 / mB;
    const tot = imA + imB;

    a.x -= nx * overlap * (imA / tot);
    a.y -= ny * overlap * (imA / tot);
    b.x += nx * overlap * (imB / tot);
    b.y += ny * overlap * (imB / tot);

    const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (vn <= 0) return;

    const e = 1.08;
    const j = (-(1 + e) * vn) / tot;
    a.vx += j * imA * nx;
    a.vy += j * imA * ny;
    b.vx -= j * imB * nx;
    b.vy -= j * imB * ny;

    const strength = clamp(vn / 900, 0.2, 1.4);
    const scale = R0 / 300;
    state.shake = Math.min(18, state.shake + 2 + 8 * strength);
    Sound.bump(Math.min(1, strength));

    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const count = Math.round(8 + 10 * strength);
    for (let i = 0; i < count; i++) {
      const ang = Math.atan2(ny, nx) + (Math.random() - 0.5) * 2.6;
      const sp = (80 + Math.random() * 280 * strength) * scale;
      const life = 0.22 + Math.random() * 0.3;
      particles.push({
        kind: 'spark', x: mx, y: my,
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life, max: life, size: 1.5 + Math.random() * 3,
        color: Math.random() < 0.5 ? a.cfg.light : b.cfg.light, drag: 3,
      });
    }
    particles.push({
      kind: 'ring', x: mx, y: my, vx: 0, vy: 0,
      life: 0.32, max: 0.32, color: '#ffffff',
      size: (a.r + b.r) * 0.9, drag: 0,
    });
  }

  function checkFalls() {
    if (state.mode !== 'playing') return;
    const fallen = [];
    for (const p of players) {
      if (p.falling) continue;
      const dx = p.x - cx;
      const dy = p.y - cy;
      const d = Math.hypot(dx, dy);
      if (d > state.arena.r + p.r * 0.25) {
        p.falling = true;
        p.fallT = 0;
        const nd = d || 1;
        p.vx += (dx / nd) * 70;
        p.vy += (dy / nd) * 70;
        spawnBurst(p.x, p.y, p.cfg.color, 24, 250, 3);
        Sound.fall();
        fallen.push(p);
      }
    }
    if (!fallen.length) return;

    state.mode = 'roundEnd';
    state.endT = 2.15;
    state.shake = Math.min(20, state.shake + 10);

    if (fallen.length === 2) {
      state.doubleOut = true;
      state.banner = {
        text: 'DOUBLE OUT', sub: 'NO POINT — REPLAY',
        color: '#ffd166', t: 0, dur: 1.7,
      };
    } else {
      const w = 1 - fallen[0].i;
      state.doubleOut = false;
      state.scores[w] += 1;
      state.banner = {
        text: CFG[w].label + ' SCORES', sub: 'ROUND ' + state.round,
        color: CFG[w].color, t: 0, dur: 1.7,
      };
      spawnBurst(players[w].x, players[w].y, players[w].cfg.color, 18, 180, 2.5);
      Sound.score();
      updateHUD();
    }
  }

  function timeoutRound() {
    const d0 = Math.hypot(players[0].x - cx, players[0].y - cy);
    const d1 = Math.hypot(players[1].x - cx, players[1].y - cy);
    const loser = d0 >= d1 ? 0 : 1;
    const winner = 1 - loser;
    const p = players[loser];
    p.falling = true;
    p.fallT = 0;
    const dx = p.x - cx;
    const dy = p.y - cy;
    const d = Math.hypot(dx, dy) || 1;
    p.vx += (dx / d) * 110;
    p.vy += (dy / d) * 110;
    spawnBurst(p.x, p.y, p.cfg.color, 22, 240, 3);
    Sound.fall();

    state.mode = 'roundEnd';
    state.endT = 2.15;
    state.scores[winner] += 1;
    state.banner = {
      text: 'TIME UP',
      sub: CFG[winner].label + ' TAKES THE ROUND',
      color: CFG[winner].color, t: 0, dur: 1.7,
    };
    state.shake = Math.min(20, state.shake + 8);
    Sound.score();
    updateHUD();
  }

  function settle(dt) {
    for (const p of players) {
      if (p.falling) {
        p.fallT += dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const f = Math.exp(-1.4 * dt);
        p.vx *= f;
        p.vy *= f;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const f = Math.exp(-9 * dt);
        p.vx *= f;
        p.vy *= f;
      }
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      const f = Math.exp(-(p.drag || 0) * dt);
      p.vx *= f;
      p.vy *= f;
      if (p.g) p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.spin) p.rot += p.spin * dt;
    }
  }

  /* ---------------- Rendering ---------------- */

  function render(t) {
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (state.shake > 0.1) {
      ctx.translate((Math.random() - 0.5) * state.shake * 2, (Math.random() - 0.5) * state.shake * 2);
    }
    drawBackground(t);
    drawArena(t);
    drawParticles('back');
    drawPlayers(t);
    drawParticles('front');
    drawCountdown(t);
    drawBanner(t);
    ctx.restore();
  }

  function drawBackground(t) {
    const g = ctx.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
    g.addColorStop(0, '#0b1628');
    g.addColorStop(0.55, '#070d18');
    g.addColorStop(1, '#04070d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of stars) {
      const a = 0.1 + 0.22 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
      ctx.globalAlpha = a;
      ctx.fillStyle = '#9fd4ff';
      ctx.beginPath();
      ctx.arc(s.x * W, s.y * H, s.z * 1.3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawArena(t) {
    const r = state.arena.r;
    if (r <= 1) return;
    const sh = smooth(state.arena.shrink);
    const rim = mix('#3ee6ff', '#ff9f43', sh);
    const pulse = Math.min(20, state.shake);

    // outer glow
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.shadowColor = rim;
    ctx.shadowBlur = 26 + pulse * 3;
    ctx.strokeStyle = rgba('#ffffff', 0.05);
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();

    // floor
    const fg = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.08, cx, cy, r);
    fg.addColorStop(0, '#14283d');
    fg.addColorStop(0.55, '#0c1a2b');
    fg.addColorStop(1, '#081220');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = fg;
    ctx.fill();

    // floor detail, clipped to the ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.985, 0, TAU);
    ctx.clip();

    ctx.strokeStyle = 'rgba(120,200,255,0.055)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 6; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (r * i) / 6.5, 0, TAU);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t * 0.02);
    ctx.strokeStyle = 'rgba(120,200,255,0.04)';
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.1, Math.sin(a) * r * 0.1);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      ctx.stroke();
    }
    ctx.restore();

    const dg = ctx.createRadialGradient(cx, cy, r * 0.78, cx, cy, r);
    dg.addColorStop(0, 'rgba(255,110,70,0)');
    dg.addColorStop(1, `rgba(255,110,70,${0.07 + 0.14 * sh})`);
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();

    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = 'rgba(150,220,255,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.16, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.085, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();

    // rim
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.strokeStyle = rim;
    ctx.lineWidth = 5;
    ctx.shadowColor = rim;
    ctx.shadowBlur = 20 + pulse * 3;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    // tick marks outside the rim
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * TAU + t * 0.04;
      const len = 5 + 3 * Math.sin(t * 2 + i * 0.7);
      ctx.strokeStyle = 'rgba(191,234,255,0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r + 7), Math.sin(a) * (r + 7));
      ctx.lineTo(Math.cos(a) * (r + 7 + len), Math.sin(a) * (r + 7 + len));
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawParticles(pass) {
    if (!particles.length) return;
    ctx.save();
    for (const p of particles) {
      const isTrail = p.kind === 'trail';
      if ((pass === 'back') !== isTrail) continue;
      const a = clamp(p.life / p.max, 0, 1);

      if (p.kind === 'confetti') {
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.globalAlpha = Math.min(1, a * 1.8);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size * 0.6);
        ctx.restore();
        continue;
      }

      ctx.globalCompositeOperation = 'lighter';
      if (p.kind === 'ring') {
        const prog = 1 - p.life / p.max;
        ctx.globalAlpha = (1 - prog) * 0.55;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1 + 3 * (1 - prog);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.35 + prog * p.size * 0.9, 0, TAU);
        ctx.stroke();
      } else {
        ctx.globalAlpha = a * (isTrail ? 0.4 : 0.9);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawPlayers(t) {
    const list = players.slice().sort((a, b) => (a.falling ? 1 : 0) - (b.falling ? 1 : 0));
    for (const p of list) drawPlayer(p, t);
  }

  function drawPlayer(p, t) {
    const fallK = p.falling ? clamp(1 - p.fallT / 0.85, 0, 1) : 1;
    const r = p.r * (p.falling ? fallK * fallK : 1);
    if (r < 1) return;
    const alpha = p.falling ? fallK : 1;

    ctx.save();
    ctx.globalAlpha = alpha * 0.5;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + p.r * 0.85, p.r * 0.95, p.r * 0.42, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    if (p.falling) ctx.rotate(p.fallT * 5);

    if (p.dashT > 0) {
      const gl = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2.2);
      gl.addColorStop(0, rgba(p.cfg.color, 0.4));
      gl.addColorStop(1, rgba(p.cfg.color, 0));
      ctx.fillStyle = gl;
      ctx.beginPath();
      ctx.arc(0, 0, r * 2.2, 0, TAU);
      ctx.fill();
    }

    if (p.bracing && !p.falling && state.mode === 'playing') {
      ctx.save();
      ctx.rotate(t * 0.8 + p.i);
      ctx.strokeStyle = rgba(p.cfg.light, 0.45);
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.32, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    const bg = ctx.createRadialGradient(-r * 0.35, -r * 0.42, r * 0.08, 0, 0, r * 1.08);
    bg.addColorStop(0, p.cfg.light);
    bg.addColorStop(0.45, p.cfg.mid);
    bg.addColorStop(1, p.cfg.dark);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = Math.max(2, r * 0.09);
    ctx.strokeStyle = 'rgba(5,10,18,0.5)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-r * 0.18, -r * 0.22, r * 0.72, Math.PI * 1.05, Math.PI * 1.85);
    ctx.strokeStyle = 'rgba(255,255,255,0.32)';
    ctx.lineWidth = r * 0.12;
    ctx.stroke();

    // belt
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.clip();
    ctx.fillStyle = p.cfg.belt;
    ctx.fillRect(-r, r * 0.18, r * 2, r * 0.34);
    ctx.restore();
    ctx.fillStyle = p.cfg.belt;
    ctx.beginPath();
    ctx.arc(0, r * 0.35, r * 0.13, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // eyes
    const blink = Math.sin(t * 1.6 + p.i * 4.2) > 0.965;
    const ex = Math.cos(p.aim) * r * 0.07;
    const ey = Math.sin(p.aim) * r * 0.05;
    const eyeR = r * 0.19;
    for (const sx of [-1, 1]) {
      const x = sx * r * 0.33;
      const y = -r * 0.2;
      if (blink) {
        ctx.strokeStyle = '#06202c';
        ctx.lineWidth = r * 0.07;
        ctx.beginPath();
        ctx.moveTo(x - eyeR, y);
        ctx.lineTo(x + eyeR, y);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#f8feff';
        ctx.beginPath();
        ctx.arc(x, y, eyeR, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#08222c';
        ctx.beginPath();
        ctx.arc(x + ex, y + ey, eyeR * 0.5, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.arc(x + ex - eyeR * 0.2, y + ey - eyeR * 0.2, eyeR * 0.16, 0, TAU);
        ctx.fill();
      }
    }
    ctx.strokeStyle = 'rgba(6,32,44,0.55)';
    ctx.lineWidth = Math.max(1.5, r * 0.06);
    ctx.beginPath();
    ctx.moveTo(-r * 0.52, -r * 0.52);
    ctx.lineTo(-r * 0.14, -r * 0.42);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(r * 0.52, -r * 0.52);
    ctx.lineTo(r * 0.14, -r * 0.42);
    ctx.stroke();

    if (!p.falling && p.dashCd > 0) {
      const prog = 1 - p.dashCd / 1.05;
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, r + 7, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = rgba(p.cfg.light, 0.75);
      ctx.beginPath();
      ctx.arc(0, 0, r + 7, -Math.PI / 2, -Math.PI / 2 + prog * TAU);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = alpha * 0.55;
    ctx.fillStyle = p.cfg.light;
    ctx.font = `800 ${Math.max(9, Math.round(p.r * 0.46))}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.i === 0 ? 'P1' : 'P2', p.x, p.y - p.r * 1.7);
    ctx.restore();
  }

  function drawCountdown(t) {
    if (state.mode !== 'countdown') return;
    const n = Math.max(1, Math.ceil(state.countT / 0.75));
    const frac = state.countT % 0.75;
    const elapsed = (0.75 - frac) % 0.75;
    const alpha = clamp(elapsed * 12, 0, 1);
    const pop = 1 + 0.35 * Math.exp(-elapsed * 8);
    const size = Math.min(W, H) * 0.19;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(pop, pop);
    ctx.font = `900 ${Math.round(size)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(120,220,255,0.8)';
    ctx.shadowBlur = 42;
    ctx.fillText(String(n), 0, 0);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = alpha * 0.75;
    ctx.fillStyle = '#9fd8ff';
    ctx.font = `800 ${Math.round(R0 * 0.095)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText('ROUND ' + state.round, 0, -size * 0.72);
    ctx.restore();
  }

  function drawBanner(t) {
    const b = state.banner;
    if (!b) return;
    const prog = b.t / b.dur;
    const alpha = prog > 0.72 ? 1 - (prog - 0.72) / 0.28 : 1;
    if (alpha <= 0) return;
    const pop = 1 + 0.25 * Math.exp(-b.t * 9);
    const size = clamp(R0 * 0.17, 28, 62);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.translate(cx, cy - R0 * 0.02);
    ctx.scale(pop, pop);
    ctx.font = `900 ${size}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = b.color;
    ctx.shadowColor = rgba(b.color, 0.65);
    ctx.shadowBlur = 30;
    ctx.fillText(b.text, 0, 0);
    ctx.shadowBlur = 0;
    if (b.sub) {
      ctx.font = `700 ${Math.round(size * 0.3)}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(230,244,255,0.6)';
      ctx.fillText(b.sub, 0, size * 0.82);
    }
    ctx.restore();
  }

  /* ---------------- Overlays, input, loop ---------------- */

  function confetti() {
    for (let i = 0; i < 140; i++) {
      const life = 4 + Math.random() * 2.5;
      particles.push({
        kind: 'confetti',
        x: Math.random() * W,
        y: -20 - Math.random() * H * 0.5,
        vx: (Math.random() - 0.5) * 90,
        vy: 50 + Math.random() * 170,
        life, max: life,
        size: 4 + Math.random() * 6,
        color: Math.random() < 0.5 ? CFG[0].color : CFG[1].color,
        drag: 0.4, g: 100,
        rot: Math.random() * TAU,
        spin: (Math.random() - 0.5) * 10,
      });
    }
    if (particles.length > 1000) particles.splice(0, particles.length - 1000);
  }

  function showEnd(w) {
    const cfg = CFG[w];
    el.endTitle.textContent = cfg.label + ' WINS';
    el.endTitle.style.color = cfg.color;
    el.endTitle.style.textShadow = `0 0 50px ${rgba(cfg.color, 0.55)}`;
    el.endScores[0].textContent = state.scores[0];
    el.endScores[1].textContent = state.scores[1];
    show(el.end);
    Sound.win();
    confetti();
    state.shake = 8;
  }

  function togglePause() {
    if (state.mode === 'playing' || state.mode === 'countdown') {
      state.pausedFrom = state.mode;
      state.mode = 'paused';
      show(el.pause);
    } else if (state.mode === 'paused') {
      state.mode = state.pausedFrom || 'playing';
      hide(el.pause);
    }
  }

  function toggleMute() {
    Sound.init();
    const m = Sound.toggle();
    el.mute.textContent = m ? 'SOUND OFF' : 'SOUND ON';
  }

  window.addEventListener('keydown', (e) => {
    const c = e.code;
    if (BLOCK.has(c)) e.preventDefault();
    Sound.init();
    if (e.repeat) return;
    keys.add(c);

    if (c === 'KeyM') { toggleMute(); return; }

    if (c === 'KeyP' || c === 'Escape') {
      if (state.mode === 'playing' || state.mode === 'countdown' || state.mode === 'paused') togglePause();
      return;
    }

    if (state.mode === 'menu') {
      if (c === 'Space' || c === 'Enter') startMatch();
      return;
    }
    if (state.mode === 'matchEnd') {
      if (c === 'Space' || c === 'Enter' || c === 'KeyR') startMatch();
      return;
    }
    if (state.mode === 'paused') {
      if (c === 'Space' || c === 'Enter') togglePause();
      return;
    }
    if (c === 'KeyR') { startMatch(); return; }

    if (state.mode === 'playing') {
      if (c === 'Space') players[0].dashQueued = true;
      if (c === 'Enter' || c === 'ShiftRight') players[1].dashQueued = true;
    }
  });

  window.addEventListener('keyup', (e) => keys.delete(e.code));

  window.addEventListener('blur', () => {
    keys.clear();
    if (state.mode === 'playing' || state.mode === 'countdown') togglePause();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (state.mode === 'playing' || state.mode === 'countdown')) togglePause();
  });

  el.startBtn.addEventListener('click', (e) => { e.currentTarget.blur(); startMatch(); });
  el.againBtn.addEventListener('click', (e) => { e.currentTarget.blur(); startMatch(); });
  el.resumeBtn.addEventListener('click', (e) => { e.currentTarget.blur(); togglePause(); });
  el.restartBtn.addEventListener('click', (e) => { e.currentTarget.blur(); startMatch(); });
  el.mute.addEventListener('click', (e) => { e.currentTarget.blur(); toggleMute(); });
  window.addEventListener('resize', resize);

  let lastTime = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    if (state.mode !== 'paused') {
      state.time += dt;
      update(dt);
    }
    render(state.time);
    requestAnimationFrame(frame);
  }

  buildPips();
  resize();
  players.forEach(resetPlayer);
  state.arena.r0 = R0;
  state.arena.r = R0;
  updateHUD();
  requestAnimationFrame(frame);
})();
