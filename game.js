/* Sumo Arena — 2 to 10 player browser game */
(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const MAX_PLAYERS = 10;
  const BEST_OF = [1, 3, 5, 7, 9];
  const DEFAULT_BEST_OF = 3;
  const validBestOf = (value) => BEST_OF.includes(Number(value)) ? Number(value) : DEFAULT_BEST_OF;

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
    return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
  };
  const shade = (hex, t) => (t >= 0 ? mix(hex, '#ffffff', t) : mix(hex, '#000000', -t));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toNet = (v) => Math.round(v / (R0 / 300));
  const toNetPos = (v, center) => Math.round(((v - center) / R0) * 300);
  const fromNet = (v) => (Number(v) || 0) * (R0 / 300);
  const fromNetPos = (v, center) => center + ((Number(v) || 0) / 300) * R0;

  const FFA_COLORS = [
    '#38e1ff', '#ff5d8f', '#ffd166', '#7cf29b', '#c4b5fd',
    '#fb923c', '#5eead4', '#f472b6', '#a3e635', '#93c5fd',
  ];
  const TEAM_COLORS = { a: '#38e1ff', b: '#ff5d8f' };
  const TEAM_NAMES = { a: 'TEAM A', b: 'TEAM B' };

  const cfgOf = (hex) => ({
    color: hex,
    light: mix(hex, '#ffffff', 0.48),
    mid: mix(hex, '#ffffff', 0.1),
    dark: mix(hex, '#000000', 0.42),
    belt: mix(hex, '#000000', 0.68),
  });

  const state = {
    mode: 'menu', // menu | countdown | playing | roundEnd | matchEnd | paused | lobby
    time: 0,
    round: 1,
    bestOf: DEFAULT_BEST_OF,
    gameMode: 'ffa', // ffa | team
    scores: {},
    teamScores: { a: 0, b: 0 },
    winner: '',
    roundWinner: '',
    arena: { r0: 300, r: 300, shrink: 0 },
    roundElapsed: 0,
    countT: 0,
    countNum: 4,
    resumeCount: false,
    endT: 0,
    banner: null,
    shake: 0,
    muted: false,
    doubleOut: false,
    online: null,
    local: false,
    players: [],
    fallenMask: 0,
    pausedFrom: 'playing',
    matchOver: false,
    playerR: 24,
    powerups: false,
    pickup: null,
    pickupNext: 0,
    pickupClaim: null,
    slipperyUntil: 0,
  };

  const el = {
    game: document.getElementById('game'),
    canvas: document.getElementById('arena'),
    start: document.getElementById('startScreen'),
    end: document.getElementById('endScreen'),
    pause: document.getElementById('pauseScreen'),
    pauseNote: document.getElementById('pauseNote'),
    endTitle: document.getElementById('endTitle'),
    resultsBody: document.getElementById('resultsBody'),
    lbRound: document.getElementById('lbRound'),
    lbMode: document.getElementById('lbMode'),
    lbBody: document.getElementById('lbBody'),
    mute: document.getElementById('muteBtn'),
    netLatency: document.getElementById('netLatency'),
    pauseMobile: document.getElementById('pauseMobileBtn'),
    pauseSound: document.getElementById('pauseSoundBtn'),
    startBtn: document.getElementById('startBtn'),
    againBtn: document.getElementById('againBtn'),
    rematchBtn: document.getElementById('rematchBtn'),
    rematchNote: document.getElementById('rematchNote'),
    resumeBtn: document.getElementById('resumeBtn'),
    restartBtn: document.getElementById('restartBtn'),
    localMode: document.getElementById('localMode'),
    localBestOf: document.getElementById('localBestOf'),
    localPowerups: document.getElementById('localPowerups'),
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

    powerup() {
      [880, 1320, 1760].forEach((f, i) => this.tone(f, 0.15, { type: 'triangle', vol: 0.12, delay: i * 0.06 }));
    },

    shield() {
      this.tone(660, 0.2, { type: 'square', vol: 0.1 });
      this.tone(990, 0.2, { type: 'triangle', vol: 0.08, delay: 0.06 });
    },

    score() {
      [523, 784, 1046].forEach((f, i) => this.tone(f, 0.2, { type: 'triangle', vol: 0.11, delay: i * 0.1 }));
    },

    win() {
      [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', vol: 0.1, delay: i * 0.09 }));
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
    x: Math.random(), y: Math.random(),
    z: 0.3 + Math.random() * 0.7,
    phase: Math.random() * TAU,
    speed: 0.4 + Math.random() * 1.2,
  }));

  const particles = [];

  function makePlayer(rec, slot, local) {
    const p = {
      i: slot, slot, uid: rec.uid, name: rec.name || `PLAYER ${slot + 1}`,
      team: rec.team || null, host: !!rec.host, ready: !!rec.ready,
      rematch: !!rec.rematch,
      baseColor: rec.color || FFA_COLORS[slot % FFA_COLORS.length],
      color: rec.color || FFA_COLORS[slot % FFA_COLORS.length],
      local: !!local,
      x: 0, y: 0, vx: 0, vy: 0, r: 24,
      aim: 0, dashT: 0, dashCd: 0, dashQueued: false, effect: null,
      bracing: true, falling: false, fallT: 0, trailT: 0,
      eliminated: false, survived: 0,
      snap: { prev: null, next: null },
      lastDashEffect: 0, lastTrailAt: 0,
      push: null,
    };
    p.cfg = cfgOf(p.color);
    return p;
  }

  function applyColors() {
    if (state.gameMode === 'team') {
      for (const team of ['a', 'b']) {
        const members = state.players.filter((p) => p.team === team).sort((a, b) => a.uid.localeCompare(b.uid));
        members.forEach((p, i) => {
          const t = members.length <= 1 ? 0 : (i / (members.length - 1) - 0.5) * 0.56;
          p.color = shade(TEAM_COLORS[team], t);
          p.cfg = cfgOf(p.color);
        });
      }
    } else {
      for (const p of state.players) {
        p.color = p.baseColor;
        p.cfg = cfgOf(p.color);
      }
    }
  }

  function setRoster(list, myUid, preserveSlots = false) {
    const old = new Map(state.players.map((p) => [p.uid, p]));
    const used = new Set();
    if (preserveSlots) for (const p of state.players) if (list.some((r) => r.uid === p.uid)) used.add(p.slot);
    const next = [];
    list.forEach((rec, index) => {
      let p = old.get(rec.uid);
      if (!p) {
        let slot = preserveSlots ? 0 : index;
        if (preserveSlots) while (used.has(slot)) slot++;
        used.add(slot);
        p = makePlayer(rec, slot, false);
      }
      p.name = rec.name || p.name;
      p.team = rec.team || null;
      p.host = !!rec.host;
      p.ready = !!rec.ready;
      p.rematch = !!rec.rematch;
      p.baseColor = rec.color || p.baseColor;
      p.local = state.local ? rec.local !== false : rec.uid === myUid;
      next.push(p);
    });
    state.players = next;
    for (const p of next) if (!(p.uid in state.scores)) state.scores[p.uid] = 0;
    applyColors();
    state.playerR = playerRadius(next.length);
    for (const p of next) if (!p.falling) p.r = state.playerR;
    updateHUD();
  }

  function playerRadius(n) {
    return R0 * (n <= 2 ? 0.092 : n <= 4 ? 0.084 : n <= 6 ? 0.077 : n <= 8 ? 0.071 : 0.066);
  }

  function resetPlayer(p) {
    p.r = state.playerR;
    p.vx = 0; p.vy = 0;
    p.push = null;
    p.dashT = 0; p.dashCd = 0; p.dashQueued = false;
    p.effect = null;
    p.bracing = true; p.falling = false; p.fallT = 0; p.trailT = 0;
    p.eliminated = false;
  }

  function spawnPlayers() {
    const list = state.players.slice().sort((a, b) => a.slot - b.slot);
    const dist = R0 * 0.52;
    if (state.gameMode === 'team') {
      for (const team of ['a', 'b']) {
        const members = list.filter((p) => p.team === team);
        const base = team === 'a' ? Math.PI : 0;
        const step = members.length <= 1 ? 0 : Math.min(0.42, (Math.PI * 0.82) / members.length);
        members.forEach((p, j) => {
          const ang = base + (j - (members.length - 1) / 2) * step;
          p.x = cx + Math.cos(ang) * dist;
          p.y = cy + Math.sin(ang) * dist;
          p.aim = Math.atan2(cy - p.y, cx - p.x);
        });
      }
    } else {
      const n = Math.max(1, list.length);
      list.forEach((p, i) => {
        const ang = Math.PI + (i / n) * TAU;
        p.x = cx + Math.cos(ang) * dist;
        p.y = cy + Math.sin(ang) * dist;
        p.aim = Math.atan2(cy - p.y, cx - p.x);
      });
    }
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
      for (const p of state.players) {
        p.x = cx + (p.x - oldCx) * f;
        p.y = cy + (p.y - oldCy) * f;
        p.vx *= f; p.vy *= f;
        p.r *= f;
      }
      state.arena.r *= f;
    }
    state.arena.r0 = R0;
    state.playerR = playerRadius(state.players.length || 2);
    if (state.mode === 'menu') {
      state.players.forEach(resetPlayer);
      spawnPlayers();
    }
  }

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

  /* ---------------- Input ---------------- */

  const keys = new Set();
  const touchInput = { x: 0, y: 0 };
  const KEYS_P1 = { up: 'KeyW', left: 'KeyA', down: 'KeyS', right: 'KeyD' };
  const KEYS_P2 = { up: 'ArrowUp', left: 'ArrowLeft', down: 'ArrowDown', right: 'ArrowRight' };
  const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'ShiftRight']);

  function inputOf(p) {
    if (!p || !p.local) return { x: 0, y: 0 };
    if ((!state.local || p.slot === 0) && (touchInput.x || touchInput.y)) return { x: touchInput.x, y: touchInput.y };
    const k = state.online ? KEYS_P1 : p.slot === 0 ? KEYS_P1 : KEYS_P2;
    let x = (keys.has(k.right) ? 1 : 0) - (keys.has(k.left) ? 1 : 0);
    let y = (keys.has(k.down) ? 1 : 0) - (keys.has(k.up) ? 1 : 0);
    if (x && y) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
    return { x, y };
  }

  /* ---------------- HUD and leaderboard ---------------- */

  function scoreOf(uid) {
    const n = Number(state.scores[uid]);
    return Number.isFinite(n) ? n : 0;
  }

  function winsNeeded() { return Math.floor(state.bestOf / 2) + 1; }

  function roundLabel() {
    if (state.mode === 'matchEnd') return 'FINAL RESULT';
    return `ROUND ${state.round} · BEST OF ${state.bestOf} · FIRST TO ${winsNeeded()}`;
  }

  function renderLeaderboard() {
    if (!el.lbBody) return;
    const teamMode = state.gameMode === 'team';
    if (el.lbRound) el.lbRound.textContent = roundLabel();
    if (el.lbMode) el.lbMode.textContent = teamMode ? 'TEAM MATCH' : 'FREE-FOR-ALL';
    if (!state.players.length) { el.lbBody.innerHTML = ''; return; }

    if (!teamMode) {
      const rows = state.players.slice().sort((a, b) =>
        scoreOf(b.uid) - scoreOf(a.uid) || a.name.localeCompare(b.name));
      el.lbBody.innerHTML = rows.map((p, i) => `<div class="lb-row${state.online && p.local ? ' is-local' : ''}${p.eliminated ? ' is-eliminated' : ''}">
        <span class="lb-rank">${i + 1}</span>
        <span class="lb-dot" style="color:${p.cfg.color};background:${p.cfg.color}"></span>
        <span class="lb-name">${esc(p.name)}</span>
        <span class="lb-score">${scoreOf(p.uid)}/${winsNeeded()}</span>
      </div>`).join('');
      return;
    }

    const members = (team) => state.players.filter((p) => p.team === team)
      .sort((a, b) => a.slot - b.slot);
    el.lbBody.innerHTML = ['a', 'b'].map((team) => {
      const list = members(team);
      const players = list.map((p) => `<div class="lb-team-player${state.online && p.local ? ' is-local' : ''}${p.eliminated ? ' is-eliminated' : ''}">
        <span class="lb-dot" style="color:${p.cfg.color};background:${p.cfg.color}"></span>
        <span class="lb-name">${esc(p.name)}</span>
        <span class="lb-state">${p.eliminated ? 'OUT' : 'ALIVE'}</span>
      </div>`).join('');
      return `<div class="lb-team" style="--team:${TEAM_COLORS[team]}">
        <span>${TEAM_NAMES[team]}</span><span class="lb-team-score">${state.teamScores[team]}/${winsNeeded()}</span>
      </div>${players}`;
    }).join('');
  }

  function updateHUD() {
    renderLeaderboard();
  }

  /* ---------------- Match flow ---------------- */

  const show = (n) => n?.classList.remove('hidden');
  const hide = (n) => n?.classList.add('hidden');
  const authority = () => !state.online || !!state.online.isHost;

  function startConfigured(detail) {
    Sound.init();
    lockLandscapeIfMobile();
    state.online = detail.local ? null : {
      code: detail.code,
      role: detail.role,
      isHost: detail.role === 'host',
      me: detail.me || null,
      statePath: detail.statePath,
    };
    state.local = !!detail.local;
    state.gameMode = detail.settings?.mode === 'team' ? 'team' : 'ffa';
    state.bestOf = validBestOf(detail.settings?.bestOf);
    state.scores = {};
    state.teamScores = { a: 0, b: 0 };
    state.round = 1;
    state.matchOver = false;
    state.winner = '';
    state.roundWinner = '';
    state.banner = null;
    state.shake = 0;
    state.powerups = !!detail.settings?.powerups;
    state.pickup = null;
    state.pickupNext = 6 + Math.random() * 2;
    state.pickupClaim = null;
    state.pickupClaimT = 0;
    state.pickupAward = null;
    state.lastPwId = '';
    state.slipperyUntil = 0;
    const list = (detail.players || []).slice(0, MAX_PLAYERS).map((p, i) => ({
      ...p, uid: p.uid || `player-${i + 1}`,
    }));
    state.players = [];
    setRoster(list, detail.me?.uid || list[0]?.uid, false);
    hide(el.start);
    hide(el.end);
    hide(el.pause);
    if (el.rematchBtn) { el.rematchBtn.disabled = false; el.rematchBtn.textContent = 'REMATCH'; }
    if (el.rematchNote) el.rematchNote.textContent = '';
    if (el.pauseNote) el.pauseNote.innerHTML = state.online?.isHost === false ? 'Only the host can pause or resume.' : 'Press <kbd>P</kbd> to resume.';
    if (el.resumeBtn) el.resumeBtn.disabled = !!state.online && !state.online.isHost;
    updatePauseControl();
    if (el.netLatency) {
      el.netLatency.textContent = state.online ? '-- ms' : '';
      el.netLatency.classList.toggle('hidden', !state.online);
    }
    el.game.classList.remove('menu-open');
    beginRound();
    updateHUD();
  }

  function startLocal() {
    const mode = el.localMode?.value === 'team' ? 'team' : 'ffa';
    const bestOf = validBestOf(el.localBestOf?.value);
    const players = [
      { uid: 'local-1', name: 'PLAYER 1', color: FFA_COLORS[0], team: mode === 'team' ? 'a' : null, local: true },
      { uid: 'local-2', name: 'PLAYER 2', color: FFA_COLORS[1], team: mode === 'team' ? 'b' : null, local: true },
    ];
    startConfigured({
      local: true, players,
      settings: { mode, bestOf, maxPlayers: 2, powerups: el.localPowerups?.value === 'true' },
      me: { uid: 'local-1', name: 'PLAYER 1' },
    });
  }

  function resetMatchProgress() {
    state.scores = {};
    state.teamScores = { a: 0, b: 0 };
    state.round = 1;
    state.matchOver = false;
    state.winner = '';
    state.roundWinner = '';
    state.banner = null;
    state.survivorsAwarded = false;
    for (const p of state.players) p.survived = 0;
  }

  function rematchMatch() {
    if (!state.matchOver || state.players.length < 2) return;
    if (state.online && !state.online.isHost) return;
    resetMatchProgress();
    hide(el.end);
    hide(el.pause);
    beginRound();
    updateHUD();
    if (state.online) {
      window.sumoNet?.clearRematchVotes?.();
      window.sumoNet?.resetMatch?.();
      const scores = {};
      for (const p of state.players) scores[p.uid] = 0;
      window.sumoNet?.writeMatch?.({
        m: 'countdown', r: 1, scores, teamScores: { a: 0, b: 0 },
        k: 0, f: 0, w: '', n: '',
      });
    }
  }

  function beginRound() {
    state.mode = 'countdown';
    state.countT = 2.25;
    state.countNum = 4;
    state.resumeCount = false;
    state.roundElapsed = 0;
    state.endT = 0;
    state.banner = null;
    state.arena.r0 = R0;
    state.arena.r = R0;
    state.arena.shrink = 0;
    state.fallenMask = 0;
    state.doubleOut = false;
    state.roundWinner = '';
    state.survivorsAwarded = false;
    state.pickup = null;
    state.pickupClaim = null;
    for (const p of state.players) p.effect = null;
    state.playerR = playerRadius(state.players.length);
    for (const p of state.players) {
      resetPlayer(p);
      p.snap.prev = p.snap.next = null;
      p.lastDashEffect = 0;
      p.lastTrailAt = 0;
    }
    spawnPlayers();
    particles.length = 0;
    updateHUD();
  }

  function awardSurvivors() {
    if (state.survivorsAwarded) return;
    state.survivorsAwarded = true;
    for (const p of state.players) if (!p.eliminated) p.survived++;
  }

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
        if (state.resumeCount) state.resumeCount = false;
        else {
          state.roundElapsed = 0;
          state.banner = {
            text: 'PUSH!', sub: 'ROUND ' + state.round,
            color: '#ffffff', t: 0, dur: 0.85,
          };
          Sound.push();
        }
      }
    } else if (state.mode === 'playing') {
      state.roundElapsed += dt;
      if (authority()) {
        const p = smooth(clamp((state.roundElapsed - 4) / 26, 0, 1));
        state.arena.shrink = p;
        state.arena.r = state.arena.r0 * (1 - 0.58 * p);
        if (state.powerups && !state.pickup && !state.pickupClaim) {
          if (state.pickupNext <= 0) {
            state.pickup = spawnPickup();
            state.pickupNext = 6 + Math.random() * 2;
          } else {
            state.pickupNext -= dt;
          }
        }
      }

      let remaining = dt;
      while (remaining > 0) {
        const step = Math.min(remaining, 1 / 120);
        physics(step);
        remaining -= step;
      }

      if (state.powerups && state.pickup) {
        const pp = pickupPos(state.pickup);
        for (const p of state.players) {
          if (!p.local || p.falling || p.eliminated || state.pickupClaim) continue;
          if (Math.hypot(p.x - pp.x, p.y - pp.y) < p.r + PICKUP_R) {
            claimPickup(state.pickup, p);
            break;
          }
        }
      }

      if (authority()) {
        checkFalls();
        if (state.mode === 'playing' && state.roundElapsed > 40) timeoutRound();
        if (state.powerups && state.pickup) awardPickup();
      }
    } else if (state.mode === 'roundEnd') {
      settle(dt);
      if (authority()) {
        state.endT -= dt;
        if (state.endT <= 0) advanceRound();
      }
    } else if (state.mode === 'matchEnd') {
      settle(dt);
    }
  }

  /* ---------------- Simulation ---------------- */

  const massOf = (p) => {
    let m = p.bracing ? 2.8 : p.dashT > 0 ? 2.1 : 1;
    if (p.effect && p.effect.type === 'heavy') m *= 1.7;
    return m;
  };

  const PICKUP_R = 14;
  const PICKUP_MARGIN = 40;

  function spawnPickup() {
    const types = ['heavy', 'quick', 'shield', 'slippery'];
    const type = types[Math.floor(Math.random() * types.length)];
    const r = state.arena.r - PICKUP_MARGIN;
    const radius = Math.max(20, r * 0.35 + Math.random() * (r - Math.max(20, r * 0.35)));
    const ang = Math.random() * TAU;
    return {
      id: String(Date.now()) + '-' + Math.floor(Math.random() * 10000),
      type,
      x: toNetPos(cx + Math.cos(ang) * radius, cx),
      y: toNetPos(cy + Math.sin(ang) * radius, cy),
    };
  }

  function pickupPos(pickup) {
    return { x: fromNetPos(pickup.x, cx), y: fromNetPos(pickup.y, cy) };
  }

  function applyEffect(p, type) {
    const now = Date.now();
    const until = type === 'heavy' ? now + 4000 : type === 'quick' ? now + 60000 : type === 'shield' ? now + 15000 : now + 200;
    p.effect = { type, until };
    if (type === 'slippery') state.slipperyUntil = until;
  }

  function clearEffects() {
    state.pickup = null;
    state.pickupClaim = null;
    state.slipperyUntil = 0;
    for (const p of state.players) p.effect = null;
  }

  const EFFECT_CODE = { heavy: 1, quick: 2, shield: 3, slippery: 4 };

  function effectToNet(effect) {
    if (!effect || Date.now() >= effect.until) return 0;
    const code = EFFECT_CODE[effect.type] || 0;
    return code * 1000000 + Math.max(0, effect.until - Date.now());
  }

  function netToEffect(e) {
    const code = Math.floor(Number(e) / 1000000);
    const type = Object.keys(EFFECT_CODE).find((k) => EFFECT_CODE[k] === code);
    if (!type) return null;
    const remaining = Number(e) % 1000000;
    if (remaining <= 0) return null;
    return { type, until: Date.now() + remaining };
  }

  function isEffectActive(p) {
    return !!p.effect && Date.now() < p.effect.until;
  }

  function claimPickup(pickup, player) {
    if (state.pickupClaim) return;
    state.pickupClaim = pickup.id;
    state.pickupClaimT = Date.now();
    if (!state.online) {
      if (player) applyEffect(player, pickup.type);
      state.pickup = null;
      state.pickupClaim = null;
      bannerPickup(pickup.type, player ? player.name : '');
      Sound.powerup();
      return;
    }
    // Online: claim is sent to the host via the per-frame `pc` field; the host
    // awards to the earliest claim and notifies everyone with `pw`.
  }

  function bannerPickup(type, name) {
    const labels = { heavy: 'HEAVY', quick: 'QUICK DASH', shield: 'SHIELD', slippery: 'SLIPPERY RING' };
    state.banner = {
      text: name ? name.toUpperCase() + ' GRABS ' + labels[type] : labels[type],
      sub: 'POWER-UP', color: '#7cf29b', t: 0, dur: 1.4,
    };
  }

  function awardPickup() {
    const claims = [];
    const me = state.players.find((p) => p.local);
    if (state.pickupClaim && me) claims.push({ uid: me.uid, id: state.pickupClaim, t: state.pickupClaimT });
    for (const p of state.players) {
      if (!p.local && p.pc && p.pc.id === state.pickup.id) claims.push({ uid: p.uid, id: p.pc.id, t: p.pc.t });
    }
    if (!claims.length) return;
    claims.sort((a, b) => a.t - b.t);
    const winner = claims[0];
    state.pickupAward = { id: winner.id, uid: winner.uid, type: state.pickup.type };
    state.pickup = null;
    state.pickupClaim = null;
    state.pickupClaimT = 0;
    if (winner.uid === me?.uid) {
      applyEffect(me, state.pickupAward.type);
      bannerPickup(state.pickupAward.type, me.name);
      Sound.powerup();
    }
  }

  function shiftExpiry(dur) {
    if (dur <= 0) return;
    state.slipperyUntil += dur;
    for (const p of state.players) if (p.effect) p.effect.until += dur;
  }

  function physics(dt) {
    const scale = R0 / 300;
    const ACCEL = 2400 * scale;
    const DASH_V = 950 * scale;
    const DASH_T = 0.16;
    const DASH_CD = 1.05;

    for (const p of state.players) {
      if (p.falling || p.eliminated || !p.local) continue;
      p.dashCd = Math.max(0, p.dashCd - dt);

      if (p.dashQueued) {
        p.dashQueued = false;
        if (p.dashCd <= 0 && p.dashT <= 0) {
          const inp = inputOf(p);
          let dx = inp.x, dy = inp.y;
          if (!dx && !dy) {
            dx = Math.cos(p.aim);
            dy = Math.sin(p.aim);
          }
          p.vx = dx * DASH_V;
          p.vy = dy * DASH_V;
          p.aim = Math.atan2(dy, dx);
          p.dashT = DASH_T;
          p.dashCd = DASH_CD * (p.effect && p.effect.type === 'quick' ? 0.45 : 1);
          p.bracing = false;
          if (p.effect && p.effect.type === 'quick') p.effect = null;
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
        const inp = inputOf(p);
        const moving = inp.x !== 0 || inp.y !== 0;
        p.bracing = !moving;
        if (moving) p.aim = Math.atan2(inp.y, inp.x);
        p.vx += inp.x * ACCEL * dt;
        p.vy += inp.y * ACCEL * dt;
        const drag = moving ? 6.5 : 13;
        const f = Math.exp(-(drag * (Date.now() < state.slipperyUntil ? 0.5 : 1)) * dt);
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

    for (let i = 0; i < state.players.length; i++) {
      for (let j = i + 1; j < state.players.length; j++) {
        collide(state.players[i], state.players[j]);
      }
    }
  }

  function collide(a, b) {
    if (a.falling || b.falling || a.eliminated || b.eliminated) return;
    const localA = a.local, localB = b.local;
    if (!localA && !localB) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    const min = a.r + b.r;
    if (dist >= min) return;

    const nd = dist || 0.001;
    const nx = dx / nd;
    const ny = dy / nd;
    const overlap = min - nd;

    // Shield absorbs the hit entirely: no separation, no impulse, no knockback.
    const shieldA = a.effect && a.effect.type === 'shield';
    const shieldB = b.effect && b.effect.type === 'shield';
    if (shieldA || shieldB) {
      if (shieldA) a.effect = null;
      if (shieldB) b.effect = null;
      state.shake = Math.min(18, state.shake + 2);
      Sound.shield();
      spawnBurst((a.x + b.x) / 2, (a.y + b.y) / 2, '#ffffff', 6, 120 * (R0 / 300), 2);
      return;
    }

    const mA = massOf(a);
    const mB = massOf(b);
    const imA = 1 / mA;
    const imB = 1 / mB;
    const tot = imA + imB;
    const wA = localA ? (localB ? imA / tot : 1) : 0;
    const wB = localB ? (localA ? imB / tot : 1) : 0;
    if (localA) { a.x -= nx * overlap * wA; a.y -= ny * overlap * wA; }
    if (localB) { b.x += nx * overlap * wB; b.y += ny * overlap * wB; }

    const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (vn <= 0) return;

    const e = 1.08;
    const j = (-(1 + e) * vn) / tot;
    if (localA) { a.vx += j * imA * nx; a.vy += j * imA * ny; }
    if (localB) { b.vx -= j * imB * nx; b.vy -= j * imB * ny; }
    if (state.online) {
      const send = (target, dvx, dvy) => {
        if (target.local || target.falling || target.eliminated) return;
        window.sumoNet?.writePush?.(target.uid, dvx, dvy);
      };
      if (!localA && localB) send(a, j * imA * nx, j * imA * ny);
      if (!localB && localA) send(b, -j * imB * nx, -j * imB * ny);
    }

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

  function eliminate(p) {
    if (p.eliminated) return false;
    p.eliminated = true;
    p.falling = true;
    p.fallT = 0;
    p.effect = null;
    state.fallenMask |= (1 << p.slot);
    const dx = p.x - cx;
    const dy = p.y - cy;
    const d = Math.hypot(dx, dy) || 1;
    p.vx += (dx / d) * 70;
    p.vy += (dy / d) * 70;
    spawnBurst(p.x, p.y, p.cfg.color, 24, 250, 3);
    Sound.fall();
    return true;
  }

  function checkFalls() {
    if (state.mode !== 'playing') return;
    const fallen = [];
    for (const p of state.players) {
      if (p.eliminated || p.falling) continue;
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d > state.arena.r + p.r * 0.25) {
        if (eliminate(p)) fallen.push(p);
      }
    }
    if (!fallen.length) return;
    state.shake = Math.min(20, state.shake + 10);
    evaluateRound(fallen);
  }

  function evaluateRound(fallen) {
    if (state.mode !== 'playing') return;
    const alive = state.players.filter((p) => !p.eliminated);
    const last = fallen[fallen.length - 1];

    if (state.gameMode === 'ffa') {
      if (alive.length > 1) {
        if (last) state.banner = {
          text: last.name.toUpperCase() + ' OUT', sub: 'ROUND ' + state.round,
          color: last.cfg.color, t: 0, dur: 1.05,
        };
        updateHUD();
        return;
      }
      state.mode = 'roundEnd';
      state.endT = 2.15;
      if (alive.length === 1) {
        const winner = alive[0];
        state.scores[winner.uid] = scoreOf(winner.uid) + 1;
        state.roundWinner = winner.uid;
        state.doubleOut = false;
        state.banner = {
          text: winner.name.toUpperCase() + ' SCORES', sub: 'ROUND ' + state.round,
          color: winner.cfg.color, t: 0, dur: 1.7,
        };
        spawnBurst(winner.x, winner.y, winner.cfg.color, 18, 180, 2.5);
        Sound.score();
      } else {
        state.roundWinner = '';
        state.doubleOut = true;
        state.banner = {
          text: 'DOUBLE OUT', sub: 'NO POINT — REPLAY',
          color: '#ffd166', t: 0, dur: 1.7,
        };
      }
      awardSurvivors();
      updateHUD();
      return;
    }

    const aliveA = alive.filter((p) => p.team === 'a');
    const aliveB = alive.filter((p) => p.team === 'b');
    if (aliveA.length > 0 && aliveB.length > 0) {
      if (last) state.banner = {
        text: last.name.toUpperCase() + ' OUT', sub: 'ROUND ' + state.round,
        color: last.cfg.color, t: 0, dur: 1.05,
      };
      updateHUD();
      return;
    }

    state.mode = 'roundEnd';
    state.endT = 2.15;
    if (aliveA.length === 0 && aliveB.length === 0) {
      state.roundWinner = '';
      state.doubleOut = true;
      state.banner = {
        text: 'DOUBLE OUT', sub: 'NO POINT — REPLAY',
        color: '#ffd166', t: 0, dur: 1.7,
      };
    } else {
      const team = aliveA.length > 0 ? 'a' : 'b';
      state.teamScores[team] += 1;
      state.roundWinner = team;
      state.doubleOut = false;
      state.banner = {
        text: TEAM_NAMES[team] + ' SCORES', sub: 'ROUND ' + state.round,
        color: TEAM_COLORS[team], t: 0, dur: 1.7,
      };
      spawnBurst(cx, cy, TEAM_COLORS[team], 24, 220, 2.8);
      Sound.score();
    }
    awardSurvivors();
    updateHUD();
  }

  function timeoutRound() {
    const alive = state.players.filter((p) => !p.eliminated);
    if (!alive.length) return;
    const dist = (p) => Math.hypot(p.x - cx, p.y - cy);

    if (state.gameMode === 'ffa') {
      let winner = alive[0];
      for (const p of alive) if (dist(p) < dist(winner)) winner = p;
      for (const p of alive) if (p !== winner) eliminate(p);
      state.mode = 'roundEnd';
      state.endT = 2.15;
      state.scores[winner.uid] = scoreOf(winner.uid) + 1;
      state.roundWinner = winner.uid;
      state.doubleOut = false;
      state.banner = {
        text: 'TIME UP', sub: winner.name.toUpperCase() + ' TAKES THE ROUND',
        color: winner.cfg.color, t: 0, dur: 1.7,
      };
      state.shake = Math.min(20, state.shake + 8);
      Sound.score();
      awardSurvivors();
      updateHUD();
      return;
    }

    const best = (team) => {
      const list = alive.filter((p) => p.team === team);
      return list.length ? Math.min(...list.map(dist)) : Infinity;
    };
    const team = best('a') <= best('b') ? 'a' : 'b';
    for (const p of alive) if (p.team !== team) eliminate(p);
    state.mode = 'roundEnd';
    state.endT = 2.15;
    state.teamScores[team] += 1;
    state.roundWinner = team;
    state.doubleOut = false;
    state.banner = {
      text: 'TIME UP', sub: TEAM_NAMES[team] + ' TAKES THE ROUND',
      color: TEAM_COLORS[team], t: 0, dur: 1.7,
    };
    state.shake = Math.min(20, state.shake + 8);
    Sound.score();
    awardSurvivors();
    updateHUD();
  }

  function hasWinner() {
    const need = winsNeeded();
    if (state.gameMode === 'team') return state.teamScores.a >= need || state.teamScores.b >= need;
    return state.players.some((p) => scoreOf(p.uid) >= need);
  }

  function advanceRound() {
    if (state.doubleOut) {
      state.doubleOut = false;
      beginRound();
      return;
    }
    if (hasWinner()) { finishMatch(); return; }
    state.round += 1;
    beginRound();
  }

  function finishMatch(forcedWinner = null) {
    if (state.matchOver) return;
    state.matchOver = true;
    state.mode = 'matchEnd';
    state.banner = null;
    state.winner = '';
    if (forcedWinner) {
      state.winner = forcedWinner;
    } else if (state.gameMode === 'team') {
      if (state.teamScores.a > state.teamScores.b) state.winner = 'a';
      else if (state.teamScores.b > state.teamScores.a) state.winner = 'b';
    } else {
      const top = Math.max(...state.players.map((p) => scoreOf(p.uid)), 0);
      const leaders = state.players.filter((p) => scoreOf(p.uid) === top);
      if (leaders.length === 1) state.winner = leaders[0].uid;
    }
    showEnd();
    updateHUD();
  }

  function settle(dt) {
    for (const p of state.players) {
      if (!p.local) continue;
      if (p.falling) {
        p.fallT += dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const f = Math.exp(-1.4 * dt);
        p.vx *= f;
        p.vy *= f;
      } else if (!p.eliminated) {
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
    if (state.powerups && state.pickup) drawPickup(t);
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

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.shadowColor = rim;
    ctx.shadowBlur = 26 + pulse * 3;
    ctx.strokeStyle = rgba('#ffffff', 0.05);
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();

    const fg = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.08, cx, cy, r);
    fg.addColorStop(0, '#14283d');
    fg.addColorStop(0.55, '#0c1a2b');
    fg.addColorStop(1, '#081220');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = fg;
    ctx.fill();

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

    if (Date.now() < state.slipperyUntil) {
      const sg = 0.5 + 0.5 * Math.sin(t * 6);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 4;
      ctx.shadowColor = '#ffd166';
      ctx.shadowBlur = 12 + sg * 10;
      ctx.setLineDash([14, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, r + 10, 0, TAU);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.setLineDash([]);
      ctx.restore();
    }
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
    const list = state.players.slice().sort((a, b) => (a.falling ? 1 : 0) - (b.falling ? 1 : 0));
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

    if (p.effect && Date.now() < p.effect.until) {
      const ecolors = { heavy: '#ff5d8f', quick: '#5eead4', shield: '#7cf29b', slippery: '#ffd166' };
      const ecolor = ecolors[p.effect.type];
      const total = p.effect.type === 'heavy' ? 4000 : p.effect.type === 'quick' ? 60000 : p.effect.type === 'shield' ? 15000 : 3000;
      const prog = 1 - (p.effect.until - Date.now()) / total;
      const glow = r * (1.5 + 0.5 * Math.sin(t * 6));
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.35 + 0.15 * Math.sin(t * 8);
      const egrad = ctx.createRadialGradient(0, 0, r * 0.5, 0, 0, glow);
      egrad.addColorStop(0, rgba(ecolor, 0.5));
      egrad.addColorStop(1, rgba(ecolor, 0));
      ctx.fillStyle = egrad;
      ctx.beginPath();
      ctx.arc(0, 0, glow, 0, TAU);
      ctx.fill();
      ctx.restore();
      if (p.effect.type === 'shield') {
        ctx.save();
        ctx.strokeStyle = '#7cf29b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.35, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (p.bracing && !p.falling && state.mode === 'playing') {
      ctx.save();
      ctx.rotate(t * 0.8 + p.slot);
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

    const blink = Math.sin(t * 1.6 + p.slot * 4.2) > 0.965;
    const ex = Math.cos(p.aim) * r * 0.07;
    const ey = Math.sin(p.aim) * r * 0.05;
    const eyeR = r * 0.22;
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
        ctx.save();
        ctx.shadowColor = 'rgba(255,255,255,0.7)';
        ctx.shadowBlur = r * 0.22;
        ctx.fillStyle = '#f8feff';
        ctx.beginPath();
        ctx.arc(x, y, eyeR, 0, TAU);
        ctx.fill();
        ctx.restore();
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
    ctx.fillText('P' + (p.slot + 1), p.x, p.y - p.r * 1.7);
    ctx.restore();
  }

  function drawPickup(t) {
    const pp = pickupPos(state.pickup);
    const pulse = 0.6 + 0.4 * Math.sin(t * 4);
    const colors = { heavy: '#ff5d8f', quick: '#5eead4', shield: '#7cf29b', slippery: '#ffd166' };
    const color = colors[state.pickup.type] || '#ffffff';
    const glow = Math.max(12, PICKUP_R * pulse * 1.6);
    ctx.save();
    ctx.translate(pp.x, pp.y);
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, glow);
    grad.addColorStop(0, rgba(color, 0.5));
    grad.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, glow, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, PICKUP_R * pulse, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-PICKUP_R * 0.5, 0);
    ctx.lineTo(PICKUP_R * 0.5, 0);
    ctx.moveTo(0, -PICKUP_R * 0.5);
    ctx.lineTo(0, PICKUP_R * 0.5);
    ctx.stroke();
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

  /* ---------------- Results, overlays ---------------- */

  function confetti() {
    const colors = state.players.length ? state.players.map((p) => p.cfg.color) : [FFA_COLORS[0], FFA_COLORS[1]];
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
        color: colors[Math.floor(Math.random() * colors.length)],
        drag: 0.4, g: 100,
        rot: Math.random() * TAU,
        spin: (Math.random() - 0.5) * 10,
      });
    }
    if (particles.length > 1000) particles.splice(0, particles.length - 1000);
  }

  function updateRematchControl() {
    const enoughPlayers = state.players.length >= 2;
    if (!state.online) {
      if (el.rematchBtn) { el.rematchBtn.disabled = !enoughPlayers; el.rematchBtn.textContent = 'REMATCH'; }
      if (el.rematchNote) el.rematchNote.textContent = enoughPlayers ? '' : 'A rematch needs at least 2 players.';
      return;
    }
    const total = state.players.length;
    const count = state.players.filter((p) => p.rematch).length;
    const me = state.players.find((p) => p.local);
    const voted = !!me?.rematch;
    if (el.rematchBtn) {
      el.rematchBtn.disabled = !enoughPlayers;
      el.rematchBtn.textContent = voted ? `REMATCH ✓ (${count}/${total})` : 'REMATCH';
      el.rematchBtn.classList.toggle('is-voted', voted);
    }
    if (el.rematchNote) el.rematchNote.textContent = enoughPlayers
      ? `Rematch: ${count}/${total} ready`
      : 'A rematch needs at least 2 players.';
    if (el.resultsBody && state.matchOver) el.resultsBody.innerHTML = resultsHTML();
    if (state.online.isHost && state.matchOver && enoughPlayers && count === total) rematchMatch();
  }

  function showEnd() {
    const teamWin = state.winner === 'a' || state.winner === 'b';
    const winner = !teamWin && state.winner
      ? state.players.find((p) => p.uid === state.winner)
      : null;
    if (el.endTitle) {
      el.endTitle.textContent = teamWin
        ? TEAM_NAMES[state.winner] + ' WINS'
        : winner ? winner.name.toUpperCase() + ' WINS' : 'DRAW';
      const color = teamWin ? TEAM_COLORS[state.winner] : winner ? winner.cfg.color : '#ffd166';
      el.endTitle.style.color = color;
      el.endTitle.style.textShadow = `0 0 50px ${rgba(color, 0.55)}`;
    }
    if (el.resultsBody) el.resultsBody.innerHTML = resultsHTML();
    if (el.rematchBtn) el.rematchBtn.textContent = 'REMATCH';
    if (el.againBtn) el.againBtn.textContent = state.online ? 'LEAVE ROOM' : 'MAIN MENU';
    updateRematchControl();
    show(el.end);
    hide(el.pause);
    Sound.win();
    confetti();
    state.shake = 8;
    if (state.online) window.dispatchEvent(new CustomEvent('sumo:finished'));
  }

  function resultsHTML() {
    if (state.gameMode === 'team') {
      return ['a', 'b'].map((team) => {
        const list = state.players.filter((p) => p.team === team)
          .sort((a, b) => b.survived - a.survived || a.name.localeCompare(b.name));
        const rows = list.map((p) => `<div class="result-team-player${state.online && p.local ? ' is-local' : ''}">
          <span>${esc(p.name)}${state.online && p.local ? ' (YOU)' : ''}${state.online && p.rematch ? ' <span class="result-vote">✓</span>' : ''}</span>
          <span>${p.survived} round${p.survived === 1 ? '' : 's'} survived</span>
        </div>`).join('');
        return `<div class="result-team" style="--team:${TEAM_COLORS[team]}">
          ${TEAM_NAMES[team]}<span class="result-team-score">${state.teamScores[team]}</span>
        </div>${rows}`;
      }).join('');
    }
    const rows = state.players.slice().sort((a, b) =>
      scoreOf(b.uid) - scoreOf(a.uid) || b.survived - a.survived || a.name.localeCompare(b.name));
    return rows.map((p, i) => `<div class="result-row${state.online && p.local ? ' is-local' : ''}${state.winner === p.uid ? ' is-win' : ''}">
      <span class="result-rank">${i + 1}</span>
      <span class="lb-dot" style="color:${p.cfg.color};background:${p.cfg.color}"></span>
      <span class="result-name">${esc(p.name)}${state.online && p.local ? ' (YOU)' : ''}${state.online && p.rematch ? ' <span class="result-vote">✓</span>' : ''}<small>${p.survived} round${p.survived === 1 ? '' : 's'} survived</small></span>
      <span class="result-score">${scoreOf(p.uid)}</span>
    </div>`).join('');
  }

  /* ---------------- Remote snapshots ---------------- */

  function applyState(all) {
    if (!state.online || !all) return;
    for (const p of state.players) {
      if (p.local) continue;
      const v = all[p.uid];
      if (!v) continue;
      const snap = {
        x: Number(v.x), y: Number(v.y), vx: Number(v.vx), vy: Number(v.vy),
        a: Number(v.a), d: !!v.d, b: !!v.b, e: Number(v.e) || 0, t: performance.now(),
      };
      p.snap.prev = p.snap.next || snap;
      p.snap.next = snap;
      const netEffect = netToEffect(snap.e);
      if (netEffect) p.effect = netEffect;
      else if (!p.effect || Date.now() >= p.effect.until) p.effect = null;
      p.pc = v.pc || null;
    }
  }

  function interpRemotes() {
    if (!state.online) return;
    const now = performance.now();
    const count = Math.max(1, state.players.length);
    const stateEvery = count <= 4 ? 33 : count <= 7 ? 50 : 66;
    const t = now - clamp(stateEvery * 1.25, 45, 90);
    for (const p of state.players) {
      if (p.local || p.falling || p.eliminated) continue;
      const s = p.snap.next;
      if (!s) continue;
      const prev = p.snap.prev || s;
      const a = s.t > prev.t ? clamp((t - prev.t) / (s.t - prev.t), 0, 1) : 1;
      const lerp = (lo, hi) => lo + (hi - lo) * a;
      p.x = fromNetPos(lerp(prev.x, s.x), cx);
      p.y = fromNetPos(lerp(prev.y, s.y), cy);
      p.vx = fromNet(s.vx);
      p.vy = fromNet(s.vy);
      p.aim = lerp(prev.a, s.a);
      p.dashT = s.d ? 0.12 : 0;
      p.bracing = s.b;

      if (s.d && now - p.lastTrailAt >= 18) {
        p.lastTrailAt = now;
        particles.push({
          kind: 'trail', x: p.x - p.vx * 0.004, y: p.y - p.vy * 0.004,
          vx: -p.vx * 0.1 + (Math.random() - 0.5) * 40,
          vy: -p.vy * 0.1 + (Math.random() - 0.5) * 40,
          life: 0.3, max: 0.3, size: p.r * 0.55,
          color: p.cfg.light, drag: 2,
        });
      }
    }
  }

  function applyRoster(list) {
    if (!state.online || !Array.isArray(list)) return;
    const nextUids = new Set(list.map((p) => p.uid));
    const removed = state.players.filter((p) => !nextUids.has(p.uid));
    for (const p of removed) {
      state.fallenMask |= (1 << p.slot);
      delete state.scores[p.uid];
      p.eliminated = true;
      p.falling = true;
      p.fallT = 0;
    }
    setRoster(list, state.online.me?.uid, true);
    if (authority() && !state.matchOver && ['countdown', 'playing', 'roundEnd'].includes(state.mode)) {
      if (state.gameMode === 'team') {
        const hasA = state.players.some((p) => p.team === 'a');
        const hasB = state.players.some((p) => p.team === 'b');
        if (!hasA && !hasB) finishMatch();
        else if (!hasA) finishMatch('b');
        else if (!hasB) finishMatch('a');
      } else if (state.players.length <= 1) {
        finishMatch(state.players[0]?.uid || null);
      }
    }
    if (state.matchOver) updateRematchControl();
    updateHUD();
  }

  function applyMatch(m) {
    if (!state.online || state.online.isHost || !m || state.mode === 'paused') return;
    const prev = state.mode;
    const incomingRound = Number(m.r) || state.round;
    const enteringCountdown = m.m === 'countdown' && (prev !== 'countdown' || incomingRound !== state.round);

    state.scores = {};
    for (const [uid, value] of Object.entries(m.scores || {})) state.scores[uid] = Number(value) || 0;
    state.teamScores = { a: Number(m.teamScores?.a) || 0, b: Number(m.teamScores?.b) || 0 };
    state.arena.shrink = clamp(Number(m.k) || 0, 0, 1);
    state.arena.r0 = R0;
    state.arena.r = R0 * (1 - 0.58 * state.arena.shrink);
    state.winner = typeof m.w === 'string' ? m.w : '';

    if (state.powerups) {
      if (m.p) state.pickup = m.p;
      else if (state.pickup) { state.pickup = null; state.pickupClaim = null; state.pickupClaimT = 0; }
      if (m.pw && m.pw.id !== state.lastPwId) {
        state.lastPwId = m.pw.id;
        const target = state.players.find((p) => p.uid === m.pw.uid);
        if (target) applyEffect(target, m.pw.type);
        if (target && target.local) { bannerPickup(m.pw.type, target.name); Sound.powerup(); }
      }
      if (m.s != null) state.slipperyUntil = Number(m.s);
    }

    if (enteringCountdown) {
      const newMatch = state.matchOver;
      state.matchOver = false;
      state.winner = '';
      state.roundWinner = '';
      if (newMatch) {
        for (const p of state.players) p.survived = 0;
        window.sumoNet?.setRematch?.(false);
      }
      state.round = incomingRound;
      hide(el.end);
      hide(el.pause);
      beginRound();
    } else {
      state.round = incomingRound;
      state.mode = m.m;
      const mask = Number(m.f) || 0;
      state.fallenMask = mask;
      for (const p of state.players) {
        if ((mask & (1 << p.slot)) && !p.eliminated) {
          p.eliminated = true;
          p.falling = true;
          p.fallT = 0;
          const dx = p.x - cx, dy = p.y - cy, d = Math.hypot(dx, dy) || 1;
          p.vx += (dx / d) * 70;
          p.vy += (dy / d) * 70;
          spawnBurst(p.x, p.y, p.cfg.color, 24, 250 * (R0 / 300), 3);
          Sound.fall();
          state.shake = Math.min(20, state.shake + 10);
        }
      }

      if (m.m === 'roundEnd' && prev !== 'roundEnd') {
        awardSurvivors();
        const w = state.winner;
        const teamWin = w === 'a' || w === 'b';
        const winner = !teamWin ? state.players.find((p) => p.uid === w) : null;
        const color = teamWin ? TEAM_COLORS[w] : winner?.cfg.color || '#ffd166';
        const label = teamWin ? TEAM_NAMES[w] : winner?.name || 'PLAYER';
        if (m.n === 'D') {
          state.banner = { text: 'DOUBLE OUT', sub: 'NO POINT — REPLAY', color: '#ffd166', t: 0, dur: 1.7 };
          state.shake = Math.min(20, state.shake + 8);
        } else if (m.n === 'T') {
          state.banner = { text: 'TIME UP', sub: label.toUpperCase() + ' TAKES THE ROUND', color, t: 0, dur: 1.7 };
          Sound.score();
        } else {
          state.banner = { text: label.toUpperCase() + ' SCORES', sub: 'ROUND ' + m.r, color, t: 0, dur: 1.7 };
          if (winner) spawnBurst(winner.x, winner.y, winner.cfg.color, 18, 180 * (R0 / 300), 2.5);
          Sound.score();
        }
      }
      if (m.m === 'matchEnd' && !state.matchOver) {
        awardSurvivors();
        state.matchOver = true;
        showEnd();
      }
    }
    updateHUD();
  }

  /* ---------------- Overlays, input, loop ---------------- */

  function resumeCountdown() {
    state.resumeCount = true;
    state.mode = 'countdown';
    state.countT = 2.25;
    state.countNum = 4;
    hide(el.pause);
  }

  function updatePauseControl() {
    const fab = el.pauseMobile;
    if (!fab) return;
    const lock = !!state.online && !state.online.isHost;
    fab.disabled = lock;
    fab.style.opacity = lock ? '0.45' : '';
    fab.style.pointerEvents = lock ? 'none' : '';
  }

  function togglePause() {
    if (state.online) {
      if (!state.online.isHost) return;
      if (state.mode === 'playing' || state.mode === 'countdown') window.sumoNet?.setPause?.(true);
      else if (state.mode === 'paused') window.sumoNet?.setPause?.(false);
      return;
    }
    if (state.mode === 'playing' || state.mode === 'countdown') {
      state.pausedFrom = state.mode;
      state.mode = 'paused';
      state.pauseStart = Date.now();
      if (el.resumeBtn) el.resumeBtn.disabled = false;
      show(el.pause);
    } else if (state.mode === 'paused') {
      shiftExpiry(Date.now() - state.pauseStart);
      state.pauseStart = 0;
      resumeCountdown();
    }
  }

  function toggleMute() {
    Sound.init();
    const m = Sound.toggle();
    if (el.mute) el.mute.textContent = m ? 'SOUND OFF' : 'SOUND ON';
    if (el.pauseSound) el.pauseSound.textContent = m ? 'SOUND OFF' : 'SOUND ON';
  }

  function isTouchFirst() {
    return window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 900;
  }

  async function lockLandscapeIfMobile() {
    if (!isTouchFirst()) return;
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      await screen.orientation?.lock?.('landscape');
    } catch {
      // Ignore if not supported/allowed.
    }
  }

  function setupTouchControls() {
    const touchFirst = window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 900;
    if (!touchFirst) return;
    const controls = document.createElement('div');
    controls.className = 'touch-controls';
    controls.setAttribute('aria-label', 'Mobile game controls');
    controls.innerHTML = `
      <div class="touch-joystick" aria-label="Move joystick">
        <div class="joystick-base"><div class="joystick-knob"></div></div>
      </div>
      <div class="touch-actions">
        <button class="dash" data-code="Space" aria-label="Dash">DASH</button>
      </div>`;
    el.game.appendChild(controls);

    const joystick = controls.querySelector('.touch-joystick');
    const knob = controls.querySelector('.joystick-knob');

    const setKnob = (dx, dy) => {
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    };
    const resetJoystick = () => {
      touchInput.x = 0;
      touchInput.y = 0;
      setKnob(0, 0);
    };
    const updateJoystick = (event) => {
      const rect = joystick.getBoundingClientRect();
      const jx = rect.left + rect.width / 2;
      const jy = rect.top + rect.height / 2;
      let dx = event.clientX - jx;
      let dy = event.clientY - jy;
      const radius = rect.width * 0.34;
      const dist = Math.hypot(dx, dy) || 1;
      if (dist > radius) { dx = dx / dist * radius; dy = dy / dist * radius; }
      setKnob(dx, dy);
      const mag = Math.min(1, Math.hypot(dx, dy) / (radius * 0.2));
      const inv = 1 / (Math.hypot(dx, dy) || 1);
      touchInput.x = dx * inv * mag;
      touchInput.y = dy * inv * mag;
    };
    joystick.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      joystick.setPointerCapture?.(event.pointerId);
      updateJoystick(event);
    });
    joystick.addEventListener('pointermove', (event) => {
      if (!joystick.hasPointerCapture?.(event.pointerId)) return;
      updateJoystick(event);
    });
    joystick.addEventListener('pointerup', resetJoystick);
    joystick.addEventListener('pointercancel', resetJoystick);
    joystick.addEventListener('lostpointercapture', resetJoystick);

    for (const button of controls.querySelectorAll('[data-code]')) {
      const code = button.dataset.code;
      const release = () => window.dispatchEvent(new KeyboardEvent('keyup', { code }));
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture?.(event.pointerId);
        window.dispatchEvent(new KeyboardEvent('keydown', { code }));
      });
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    }
  }

  function queueDashForLocal(second) {
    if (state.online) {
      const me = state.players.find((p) => p.local);
      if (me) me.dashQueued = true;
      return;
    }
    const list = state.players.filter((p) => p.local).sort((a, b) => a.slot - b.slot);
    const p = list[second ? 1 : 0];
    if (p) p.dashQueued = true;
  }

  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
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
      if (c === 'Space' || c === 'Enter') startLocal();
      return;
    }
    if (state.mode === 'matchEnd') {
      if (state.online) { if (c === 'Space' || c === 'Enter') window.sumoLeave?.('Match over.'); }
      else if (c === 'Space' || c === 'Enter' || c === 'KeyR') startLocal();
      return;
    }
    if (state.mode === 'paused') {
      if (c === 'Space' || c === 'Enter') togglePause();
      return;
    }
    if (c === 'KeyR') { if (!state.online) startLocal(); return; }

    if (state.mode === 'playing') {
      if (c === 'Space') queueDashForLocal(false);
      if (!state.online && (c === 'Enter' || c === 'ShiftRight')) queueDashForLocal(true);
    }
  });

  window.addEventListener('keyup', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    keys.delete(e.code);
  });

  const resetTouchJoystick = () => {
    touchInput.x = 0; touchInput.y = 0;
    const knob = document.querySelector('.joystick-knob');
    if (knob) knob.style.transform = 'translate(-50%, -50%)';
  };

  window.addEventListener('blur', () => {
    keys.clear();
    resetTouchJoystick();
    if (state.mode === 'playing' || state.mode === 'countdown') togglePause();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetTouchJoystick();
    if (document.hidden && (state.mode === 'playing' || state.mode === 'countdown')) togglePause();
  });

  el.startBtn?.addEventListener('click', (e) => { e.currentTarget.blur(); if (!state.online) startLocal(); });
  el.againBtn?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (state.online) window.sumoLeave?.('Match over.');
    else location.href = 'index.html';
  });
  el.rematchBtn?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (!state.online) {
      startLocal();
      return;
    }
    const me = state.players.find((p) => p.local);
    if (state.matchOver && me) window.sumoNet?.setRematch?.(!me.rematch);
  });
  el.pauseMobile?.addEventListener('click', (e) => { e.currentTarget.blur(); togglePause(); });
  el.pauseSound?.addEventListener('click', (e) => { e.currentTarget.blur(); toggleMute(); });
  el.resumeBtn?.addEventListener('click', (e) => { e.currentTarget.blur(); togglePause(); });
  el.restartBtn?.addEventListener('click', (e) => {
    e.currentTarget.blur();
    state.online ? window.sumoLeave?.('You left the match.') : startLocal();
  });
  el.mute?.addEventListener('click', (e) => { e.currentTarget.blur(); toggleMute(); });
  window.addEventListener('resize', () => { resize(); });
  setupTouchControls();

  function bannerCode() {
    if (!state.banner) return '';
    if (state.banner.text === 'DOUBLE OUT') return 'D';
    if (state.banner.text === 'TIME UP') return 'T';
    return 'S';
  }

  window.addEventListener('sumo:start', (e) => startConfigured(e.detail));
  window.addEventListener('sumo:match', (e) => applyMatch(e.detail));
  window.addEventListener('sumo:state', (e) => applyState(e.detail));
  window.addEventListener('sumo:roster', (e) => applyRoster(e.detail?.players));
  window.addEventListener('sumo:pushes', (e) => {
    if (!state.online) return;
    const me = state.players.find((p) => p.local);
    if (!me || me.falling || me.eliminated) return;
    const pushes = e.detail || {};
    let best = null, bestT = -1;
    for (const [from, v] of Object.entries(pushes)) {
      const t = Number(v?.t) || 0;
      if (t > bestT) { bestT = t; best = { from, ...v }; }
    }
    if (!best || !Number.isFinite(best.vx) || !Number.isFinite(best.vy)) return;
    if (bestT <= (me.push?.t || 0)) return;
    me.push = { t: bestT, from: best.from };
    me.vx += clamp(Number(best.vx), -2000, 2000);
    me.vy += clamp(Number(best.vy), -2000, 2000);
    window.sumoNet?.clearPush?.(me.uid, best.from);
  });

  window.addEventListener('sumo:pause', (e) => {
    if (!state.online) return;
    const pause = e.detail;
    if (pause && (state.mode === 'playing' || state.mode === 'countdown')) {
      state.pausedFrom = state.mode;
      state.mode = 'paused';
      state.pauseStart = Date.now();
      const pausedByMe = pause.by === state.online.role;
      if (el.pauseNote) el.pauseNote.textContent = pausedByMe
        ? 'You paused the match. Press P to resume for everyone.'
        : 'The host paused the match.';
      if (el.resumeBtn) el.resumeBtn.disabled = !state.online.isHost;
      show(el.pause);
    } else if (!pause && state.mode === 'paused') {
      shiftExpiry(Date.now() - state.pauseStart);
      state.pauseStart = 0;
      resumeCountdown();
      if (el.pauseNote) el.pauseNote.innerHTML = state.online.isHost ? 'Press <kbd>P</kbd> to resume.' : 'Only the host can pause or resume.';
      if (el.resumeBtn) el.resumeBtn.disabled = !state.online.isHost;
    }
  });

  window.addEventListener('sumo:stop', () => {
    state.online = null;
    state.local = false;
    state.mode = 'lobby';
    state.matchOver = false;
    state.players = [];
    state.scores = {};
    state.teamScores = { a: 0, b: 0 };
    state.banner = null;
    hide(el.start);
    hide(el.end);
    hide(el.pause);
    if (el.rematchBtn) el.rematchBtn.disabled = false;
    if (el.rematchNote) el.rematchNote.textContent = '';
    if (el.resumeBtn) el.resumeBtn.disabled = false;
    if (el.pauseNote) el.pauseNote.innerHTML = 'Press <kbd>P</kbd> to resume.';
    updatePauseControl();
    if (el.netLatency) { el.netLatency.textContent = ''; el.netLatency.classList.add('hidden'); }
    el.game.classList.add('menu-open');
    particles.length = 0;
    updateHUD();
  });

  window.addEventListener('sumo:opponent-left', () => {
    if (!state.online) return;
    state.mode = 'lobby';
  });

  let lastTime = performance.now();
  let lastStateWrite = 0, lastMatchWrite = 0;

  function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    if (state.mode !== 'paused') {
      state.time += dt;
      for (const p of state.players) if (p.falling && !p.local) p.fallT += dt;
      if (state.online) interpRemotes();
      update(dt);
    }

    if (state.online && state.mode !== 'paused' && window.sumoNet) {
      const count = Math.max(1, state.players.length);
      const stateEvery = count <= 4 ? 33 : count <= 7 ? 50 : 66;
      const matchEvery = count <= 7 ? 100 : 150;
      const live = state.mode === 'countdown' || state.mode === 'playing' || state.mode === 'roundEnd' || state.mode === 'matchEnd';
      const me = state.players.find((p) => p.local);
      if (me && now - lastStateWrite >= stateEvery) {
        lastStateWrite = now;
        window.sumoNet.writeOwn({
          x: toNetPos(me.x, cx), y: toNetPos(me.y, cy),
          vx: toNet(me.vx), vy: toNet(me.vy),
          a: +me.aim.toFixed(2), d: me.dashT > 0, b: me.bracing, e: effectToNet(me.effect),
          ...(state.pickupClaim ? { pc: { id: state.pickupClaim, t: Date.now() } } : {}),
        });
      }
      if (el.netLatency) {
        const rtt = window.sumoNet.getRtt?.();
        el.netLatency.textContent = rtt != null ? `${rtt} ms` : '-- ms';
        el.netLatency.classList.toggle('hidden', false);
      }
      if (state.online.isHost && live && now - lastMatchWrite >= matchEvery) {
        lastMatchWrite = now;
        const scores = {};
        for (const p of state.players) scores[p.uid] = scoreOf(p.uid);
        window.sumoNet.writeMatch({
          m: state.mode, r: state.round, scores,
          teamScores: { a: Math.round(state.teamScores.a), b: Math.round(state.teamScores.b) },
          k: +state.arena.shrink.toFixed(3), f: state.fallenMask,
          w: (state.mode === 'matchEnd' ? state.winner : state.roundWinner) || '', n: bannerCode(),
          ...(state.powerups && state.pickup ? { p: state.pickup } : {}),
          ...(state.powerups && state.pickupAward ? { pw: state.pickupAward } : {}),
        });
        if (state.pickupAward) state.pickupAward = null;
      }
    }
    render(state.time);
    requestAnimationFrame(frame);
  }

  if (document.getElementById('lobbyUi')) {
    state.mode = 'lobby';
    hide(el.start);
    el.game.classList.add('menu-open');
  } else {
    el.game.classList.add('menu-open');
  }
  resize();
  updateHUD();
  requestAnimationFrame(frame);
})();
