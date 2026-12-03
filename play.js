import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getDatabase, ref, set, update, get, onValue, runTransaction, onDisconnect, remove,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { firebaseConfig } from "./config.js";
import QRCode from "qrcode";

const db = getDatabase(initializeApp(firebaseConfig));
const auth = getAuth();
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const $ = (id) => document.getElementById(id);

const FFA_COLORS = [
  "#38e1ff", "#ff5d8f", "#ffd166", "#7cf29b", "#c4b5fd",
  "#fb923c", "#5eead4", "#f472b6", "#a3e635", "#93c5fd",
];
const TEAM_COLORS = { a: "#38e1ff", b: "#ff5d8f" };
const MODE_LABEL = { ffa: "Free-for-all", team: "Team match" };
const BEST_OF = [1, 3, 5, 7, 9];
const DEFAULT_SETTINGS = { maxPlayers: 2, bestOf: 3, mode: "ffa", powerups: true };
const validBestOf = (value) => BEST_OF.includes(Number(value)) ? Number(value) : 3;
const ROOM_IDLE_MS = 15 * 60 * 1000;

const ui = {
  lobby: $("lobbyUi"), intro: $("introView"), play: $("playBtn"),
  landingIntro: $("landingIntroBtn"), landingMenu: $("landingMenuBtn"),
  menuView: $("menuView"), roomView: $("roomView"),
  name: $("nameInput"), code: $("codeInput"), joinFields: $("joinFields"),
  hostMode: $("hostModeBtn"), joinMode: $("joinModeBtn"),
  create: $("createBtn"), join: $("joinBtn"),
  roomCode: $("roomCode"), roomCount: $("roomCount"), statusText: $("roomStatusText"),
  settingsControls: $("settingsControls"), settingsSummary: $("settingsSummary"),
  maxPlayers: $("maxPlayersSelect"), bestOf: $("bestOfSelect"), mode: $("modeSelect"), powerups: $("powerupsSelect"),
  playerList: $("playerList"), ready: $("readyBtn"), start: $("startBtn"),
  exit: $("exitBtn"), startNote: $("startNote"),
  inviteRow: $("inviteRow"), inviteLink: $("inviteLink"), copy: $("copyBtn"),
  qrWrap: $("qrWrap"), qrCanvas: $("qrCanvas"),  error: $("lobbyError"),
};

let user = null, code = "", role = "";
let roomRef = null, playersRef = null, statusRef = null, settingsRef = null;
let myPlayerRef = null, stateRef = null, slotRef = null;
let unsubs = [], disconnectRoom = null, disconnectSlot = null;
let disconnectPlayer = null, disconnectState = null;
let leaving = false, starting = false, inGame = false, myReady = false;
let signedIn = false, finished = false, selectedMode = "host";
let lastActivity = Date.now();
let roomSettings = { ...DEFAULT_SETTINGS }, playersData = null, statusData = null;

const showError = (text = "") => { ui.error.textContent = text; };
const markActive = () => { lastActivity = Date.now(); };
const validName = (n) => /^[A-Za-z0-9 _-]{1,16}$/.test(n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const readName = () => {
  const n = ui.name.value.trim();
  if (!validName(n)) { showError("Use 1–16 letters, numbers, space, - or _."); return null; }
  showError();
  return n;
};
const newCode = () => Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
const remember = (name) => localStorage.setItem("sumoName", name);

function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) * (1 - t) + ((pb >> 16) & 255) * t);
  const g = Math.round(((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t);
  const bl = Math.round((pa & 255) * (1 - t) + (pb & 255) * t);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}
const shade = (hex, t) => (t >= 0 ? mixHex(hex, "#ffffff", t) : mixHex(hex, "#000000", -t));

function entries() {
  return Object.entries(playersData || {})
    .map(([uid, p]) => ({ uid, ...p }))
    .sort((a, b) => a.uid.localeCompare(b.uid));
}

function isHost() {
  return !!playersData?.[user?.uid]?.host;
}

function clearWaitingVotes() {
  if (!playersData || statusData !== "waiting") return;
  const voted = entries().filter((p) => p.rematch);
  if (!voted.length) return;
  if (isHost()) {
    Promise.all(voted.map((p) => update(ref(db, `rooms/${code}/players/${p.uid}`), { rematch: false }))).catch(() => {});
  } else if (playersData[user.uid]?.rematch && myPlayerRef) {
    update(myPlayerRef, { rematch: false }).catch(() => {});
  }
}

function teamSizes(list = entries()) {
  let a = 0, b = 0;
  for (const p of list) {
    if (p.team === "a") a++;
    else if (p.team === "b") b++;
  }
  return { a, b };
}

function displayColor(player, list = entries()) {
  if (roomSettings.mode !== "team" || !player.team) return player.color || FFA_COLORS[0];
  const members = list.filter((p) => p.team === player.team).sort((a, b) => a.uid.localeCompare(b.uid));
  const i = Math.max(0, members.findIndex((p) => p.uid === player.uid));
  const n = members.length;
  const t = n <= 1 ? 0 : (i / (n - 1) - 0.5) * 0.56;
  return shade(TEAM_COLORS[player.team], t);
}

function nextColor(list) {
  const used = new Set(Object.values(list || {}).map((p) => p.color));
  return FFA_COLORS.find((c) => !used.has(c)) || FFA_COLORS[Object.keys(list || {}).length % FFA_COLORS.length];
}

function nextTeam(list) {
  const { a, b } = teamSizes(Object.entries(list || {}).map(([uid, p]) => ({ uid, ...p })));
  return a <= b ? "a" : "b";
}

function selectMode(mode) {
  selectedMode = mode === "join" ? "join" : "host";
  const joining = selectedMode === "join";
  ui.hostMode.classList.toggle("active", !joining);
  ui.joinMode.classList.toggle("active", joining);
  ui.joinFields.classList.toggle("hidden", !joining);
  ui.create.classList.toggle("hidden", joining);
  ui.join.classList.toggle("hidden", !joining);
  enableButtons();
  if (joining) ui.code.focus();
}

async function takeSlot(roomCode) {
  for (let i = 0; i < 5; i++) {
    const slot = ref(db, `slots/${i}`);
    const res = await runTransaction(slot, (current) =>
      current === null || current.uid === user.uid ? { uid: user.uid, code: roomCode } : current);
    const v = res.snapshot.val();
    if (res.committed && v && v.uid === user.uid && v.code === roomCode) return slot;
  }
  return null;
}

function enableButtons(force = false, keepError = false) {
  const ok = signedIn && !leaving && !role && validName(ui.name.value.trim());
  ui.create.disabled = force || !ok || selectedMode !== "host";
  ui.join.disabled = force || !ok || selectedMode !== "join";
  if (ok && !force && !keepError) showError();
}

function showMenu(message) {
  if (inGame) window.dispatchEvent(new CustomEvent("sumo:stop"));
  inGame = false;
  for (const un of unsubs) un();
  unsubs = [];
  if (!leaving) {
    for (const od of [disconnectRoom, disconnectSlot, disconnectPlayer, disconnectState]) od?.cancel?.().catch?.(() => {});
  }
  roomRef = playersRef = statusRef = settingsRef = myPlayerRef = stateRef = slotRef = null;
  disconnectRoom = disconnectSlot = disconnectPlayer = disconnectState = null;
  roomSettings = { ...DEFAULT_SETTINGS };
  playersData = statusData = null;
  starting = myReady = finished = false;
  role = "";
  ui.lobby.classList.remove("hidden");
  ui.intro.classList.add("hidden");
  ui.menuView.classList.remove("hidden");
  ui.roomView.classList.add("hidden");
  ui.qrWrap.classList.add("hidden");
  ui.code.readOnly = false;
  ui.ready.disabled = true;
  selectMode("host");
  enableButtons();
  $("game").classList.add("menu-open");
  showError(message || "");
}

function setSettingsInputs() {
  const count = entries().length;
  const settings = roomSettings;
  ui.maxPlayers.value = String(Math.max(count, Number(settings.maxPlayers) || 2));
  ui.bestOf.value = String(validBestOf(settings.bestOf));
  ui.mode.value = settings.mode === "team" ? "team" : "ffa";
  ui.powerups.value = String(!!settings.powerups);
  for (const option of ui.maxPlayers.options) option.disabled = Number(option.value) < count;
}

function renderRoom() {
  markActive();
  if (!playersData || !statusData || !settingsRef) return;
  const host = isHost();
  const waiting = statusData === "waiting";
  const list = entries();
  const count = list.length;
  const max = Math.max(2, Math.min(10, Number(roomSettings.maxPlayers) || 2));
  const mode = roomSettings.mode === "team" ? "team" : "ffa";
  const teamMode = mode === "team";

  ui.roomCode.textContent = code;
  ui.roomCount.textContent = `${count} / ${max}`;
  ui.statusText.textContent = waiting
    ? "Waiting for players. The host starts the match."
    : "Match in progress.";
  ui.settingsSummary.textContent = `${MODE_LABEL[mode]} · Players ${count}/${max} · Best of ${validBestOf(roomSettings.bestOf)} · Power-ups ${roomSettings.powerups ? "on" : "off"}`;
  ui.settingsControls.classList.toggle("hidden", !(host && waiting));
  ui.settingsSummary.classList.toggle("hidden", host && waiting);
  ui.inviteRow.classList.toggle("hidden", !host);
  ui.ready.classList.toggle("hidden", !waiting);
  ui.start.classList.toggle("hidden", !host || !waiting);

  if (host && waiting) setSettingsInputs();
  ui.maxPlayers.disabled = !(host && waiting);
  ui.bestOf.disabled = !(host && waiting);
  ui.mode.disabled = !(host && waiting);
  ui.powerups.disabled = !(host && waiting);

  ui.playerList.innerHTML = list.map((p) => {
    const color = displayColor(p, list);
    const canPick = waiting && teamMode && (host || p.uid === user.uid);
    const teamPicks = canPick
      ? `<div class="team-picks" aria-label="Choose team">
          <button type="button" data-uid="${p.uid}" data-team="a" class="${p.team === "a" ? "active team-a" : ""}">A</button>
          <button type="button" data-uid="${p.uid}" data-team="b" class="${p.team === "b" ? "active team-b" : ""}">B</button>
        </div>`
      : "";
    const teamBadge = teamMode && p.team ? `<span class="badge team-${p.team}">${p.team.toUpperCase()}</span>` : "";
    return `<div class="player-row${p.uid === user.uid ? " is-me" : ""}">
      <span class="player-dot" style="color:${color};background:${color}"></span>
      <div class="player-main">
        <div class="player-name">${esc(p.name)}${p.host ? ' <span class="badge">HOST</span>' : ""}${teamBadge}</div>
        <div class="player-sub">${p.ready ? "READY" : "NOT READY"}${teamMode && p.team ? ` · TEAM ${p.team.toUpperCase()}` : ""}</div>
      </div>
      ${teamPicks}
    </div>`;
  }).join("");

  const mine = playersData[user.uid];
  myReady = !!mine?.ready;
  ui.ready.textContent = myReady ? "Not ready" : "Ready";
  ui.ready.disabled = !waiting;

  const sizes = teamSizes(list);
  const allReady = list.length > 0 && list.every((p) => p.ready);
  const teamsAssigned = !teamMode || list.every((p) => p.team === "a" || p.team === "b");
  const canStart = waiting && host && count >= 2 && allReady && teamsAssigned && (!teamMode || (sizes.a >= 1 && sizes.b >= 1));
  ui.start.disabled = !canStart;

  if (!host) ui.startNote.textContent = "The host sets the rules and starts the match.";
  else if (count < 2) ui.startNote.textContent = "Waiting for at least one more player.";
  else if (!allReady) ui.startNote.textContent = "Every joined player must be Ready before the match can start.";
  else if (teamMode && !teamsAssigned) ui.startNote.textContent = "Assign every player to Team A or Team B.";
  else if (teamMode && (sizes.a < 1 || sizes.b < 1)) ui.startNote.textContent = "Team match needs at least one player on each team.";
  else ui.startNote.textContent = "All set — start when you are ready.";

  if (statusData === "playing") beginGame();
}

function watchRoom() {
  unsubs.push(onValue(statusRef, (snap) => {
    if (leaving) return;
    if (!snap.exists()) {
      if (!finished) showMenu("The host left the match.");
      return;
    }
    statusData = snap.val();
    clearWaitingVotes();
    renderRoom();
  }));
  unsubs.push(onValue(settingsRef, (snap) => {
    if (leaving) return;
    roomSettings = { ...DEFAULT_SETTINGS, ...(snap.val() || {}) };
    renderRoom();
  }));
  unsubs.push(onValue(playersRef, (snap) => {
    if (leaving) return;
    playersData = snap.val() || {};
    clearWaitingVotes();
    if (inGame) {
      window.dispatchEvent(new CustomEvent("sumo:roster", { detail: { players: entries() } }));
    }
    renderRoom();
  }));
}

function beginGame() {
  if (inGame || !playersData || !statusData) return;
  const list = entries();
  if (!list.length) return;
  const mine = list.find((p) => p.uid === user.uid);
  if (!mine) return;
  inGame = true;
  starting = false;
  const statePath = `rooms/${code}/state`;
  const playerStateUnsubs = new Map();
  const syncPlayerStateListeners = (playerList) => {
    const next = new Set((playerList || []).map((p) => p.uid).filter((uid) => uid && uid !== user.uid));
    for (const [uid, un] of playerStateUnsubs) {
      if (next.has(uid)) continue;
      un();
      playerStateUnsubs.delete(uid);
    }
    for (const uid of next) {
      if (playerStateUnsubs.has(uid)) continue;
      playerStateUnsubs.set(uid, onValue(ref(db, `${statePath}/${uid}`), (snap) => {
        if (inGame) window.dispatchEvent(new CustomEvent("sumo:state", { detail: { [uid]: snap.val() } }));
      }));
    }
  };
  const onRoster = (event) => syncPlayerStateListeners(event.detail?.players || []);
  window.addEventListener("sumo:roster", onRoster);
  unsubs.push(() => window.removeEventListener("sumo:roster", onRoster));
  unsubs.push(() => { for (const un of playerStateUnsubs.values()) un(); playerStateUnsubs.clear(); });
  syncPlayerStateListeners(list);

  unsubs.push(onValue(ref(db, `${statePath}/match`), (snap) => {
    if (!inGame || !snap.exists()) return;
    const match = snap.val();
    if (match && match.m === "countdown") finished = false;
    window.dispatchEvent(new CustomEvent("sumo:match", { detail: match }));
  }));
  unsubs.push(onValue(ref(db, `${statePath}/pause`), (snap) => {
    if (inGame) window.dispatchEvent(new CustomEvent("sumo:pause", { detail: snap.val() }));
  }));
  unsubs.push(onValue(ref(db, `${statePath}/push/${user.uid}`), (snap) => {
    if (inGame) window.dispatchEvent(new CustomEvent("sumo:pushes", { detail: snap.val() || {} }));
  }));

  let lastRtt = null;
  window.sumoNet = {
    statePath,
    writeOwn: (data) => {
      markActive();
      const t0 = performance.now();
      return set(ref(db, `${statePath}/${user.uid}`), data).then(() => {
        lastRtt = Math.round(performance.now() - t0);
      }).catch(() => {});
    },
    writeMatch: (data) => set(ref(db, `${statePath}/match`), data),
    setPause: (paused) => paused
      ? set(ref(db, `${statePath}/pause`), { by: role, at: Date.now() })
      : remove(ref(db, `${statePath}/pause`)),
    resetMatch: () => {
      finished = false;
    },
    setRematch: (voted) => myPlayerRef
      ? update(myPlayerRef, { rematch: !!voted })
      : Promise.resolve(),
    clearRematchVotes: () => Promise.all(entries()
      .filter((p) => p.rematch)
      .map((p) => update(ref(db, `rooms/${code}/players/${p.uid}`), { rematch: false })))
      .catch(() => {}),
    writePush: (target, vx, vy) => set(ref(db, `${statePath}/push/${target}/${user.uid}`), { vx: +vx.toFixed(1), vy: +vy.toFixed(1), t: Date.now() }),
    clearPush: (target, from) => remove(ref(db, `${statePath}/push/${target}/${from}`)),
    getRtt: () => lastRtt,
  };

  ui.lobby.classList.add("hidden");
  $("game").classList.remove("menu-open");
  window.dispatchEvent(new CustomEvent("sumo:start", {
    detail: {
      code,
      role,
      me: { uid: user.uid, name: mine.name },
      players: list.map((p) => ({
        uid: p.uid, name: p.name, color: p.color || FFA_COLORS[0],
        team: p.team || null, host: !!p.host, ready: !!p.ready, rematch: false,
      })),
      settings: { ...roomSettings },
      statePath,
    },
  }));
}

window.sumoLeave = (message = "Match over.") => {
  if (leaving) return;
  leaving = true;
  const oldRole = role, oldRoom = roomRef, oldSlot = slotRef;
  const oldPlayer = myPlayerRef, oldState = stateRef;
  for (const un of unsubs) un();
  unsubs = [];
  const cleanup = oldRole === "host"
    ? Promise.all([oldRoom ? remove(oldRoom) : null, oldSlot ? remove(oldSlot) : null])
    : oldRole === "guest"
      ? Promise.all([oldPlayer ? remove(oldPlayer) : null, oldState ? remove(oldState) : null])
      : Promise.resolve();
  const handlers = oldRole === "host"
    ? [disconnectRoom, disconnectSlot, disconnectState]
    : [disconnectPlayer, disconnectState];
  cleanup.then(() => {
    for (const od of handlers) od?.cancel?.().catch?.(() => {});
  }).catch(() => {}).then(() => {
    leaving = false;
    enableButtons(false, true);
  });
  showMenu(message);
};

setInterval(() => {
  if (role && Date.now() - lastActivity >= ROOM_IDLE_MS) window.sumoLeave("Room closed after 15 minutes of inactivity.");
}, 60_000);

async function createRoom() {
  const name = readName();
  if (!name) return;
  remember(name);
  enableButtons(true);
  let made = "", madeSlot = null, madeRoomOd = null, madeSlotOd = null;
  try {
    for (let tries = 0; tries < 20 && !made; tries++) {
      const candidate = newCode();
      const slot = await takeSlot(candidate);
      if (!slot) { showError("All 5 rooms are in use. Try again later."); break; }
      const slotOd = onDisconnect(slot);
      try {
        let fresh = false;
        const candidateRef = ref(db, `rooms/${candidate}`);
        const res = await runTransaction(candidateRef, (current) => {
          fresh = current === null;
          return fresh
            ? {
                settings: { ...DEFAULT_SETTINGS },
                status: "waiting",
                players: {
                  [user.uid]: { name, ready: false, color: FFA_COLORS[0], host: true, team: null, rematch: false },
                },
              }
            : current;
        });
        if (!fresh || !res.committed) {
          await remove(slot).catch(() => {});
          slotOd.cancel().catch(() => {});
          continue;
        }
        const roomOd = onDisconnect(candidateRef);
        made = candidate; madeSlot = slot; madeRoomOd = roomOd; madeSlotOd = slotOd;
      } catch (e) {
        await remove(slot).catch(() => {});
        slotOd.cancel().catch(() => {});
        throw e;
      }
    }
  } catch (e) {
    showError("Could not create a room. Check your connection.");
  }
  if (!made) {
    enableButtons(false);
    if (!ui.error.textContent) showError("Could not make a room. Try again.");
    return;
  }

  code = made; role = "host"; markActive();
  roomRef = ref(db, `rooms/${code}`);
  playersRef = ref(db, `rooms/${code}/players`);
  statusRef = ref(db, `rooms/${code}/status`);
  settingsRef = ref(db, `rooms/${code}/settings`);
  myPlayerRef = ref(db, `rooms/${code}/players/${user.uid}`);
  stateRef = ref(db, `rooms/${code}/state/${user.uid}`);
  slotRef = madeSlot;
  disconnectRoom = madeRoomOd;
  disconnectSlot = madeSlotOd;
  await Promise.all([disconnectRoom.remove(), disconnectSlot.remove()]).catch(() => {});
  disconnectState = onDisconnect(stateRef);

  ui.inviteLink.value = `${location.origin}${location.pathname}#${code}`;
  QRCode.toCanvas(ui.qrCanvas, ui.inviteLink.value, { width: 180, margin: 1, color: { dark: "#0a1423", light: "#ffffff" } }).catch(() => {});
  ui.qrWrap.classList.remove("hidden");
  ui.code.readOnly = true;
  ui.menuView.classList.add("hidden");
  ui.roomView.classList.remove("hidden");
  showError(`Room ${code} created. Send the invite link to your friends.`);
  watchRoom();
}

async function joinRoom() {
  const name = readName();
  if (!name) return;
  remember(name);
  const candidate = ui.code.value.trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{5}$/.test(candidate)) { showError("Codes are 5 characters, without 0, O, 1 or I."); return; }
  enableButtons(true);
  try {
    const snap = await get(ref(db, `rooms/${candidate}`));
    const v = snap.val();
    if (!v || !v.players) { showError("Room not found."); enableButtons(false); return; }
    if (v.status !== "waiting") { showError("That room has already started."); enableButtons(false); return; }
    const settings = { ...DEFAULT_SETTINGS, ...(v.settings || {}) };
    const existing = v.players || {};
    const count = Object.keys(existing).length;
    if (count >= Number(settings.maxPlayers) && !existing[user.uid]) {
      showError("Room is full"); enableButtons(false); return;
    }

    const res = await runTransaction(ref(db, `rooms/${candidate}/players`), (current) => {
      const list = current || {};
      if (list[user.uid]) return current;
      if (Object.keys(list).length >= Number(settings.maxPlayers)) return;
      return {
        ...list,
        [user.uid]: {
          name,
          ready: false,
          color: nextColor(list),
          host: false,
          team: settings.mode === "team" ? nextTeam(list) : null,
          rematch: false,
        },
      };
    });
    const joined = res.snapshot.val()?.[user.uid];
    if (!res.committed || !joined) {
      showError("Room is full"); enableButtons(false); return;
    }

    code = candidate; role = "guest"; markActive();
    roomRef = ref(db, `rooms/${code}`);
    playersRef = ref(db, `rooms/${code}/players`);
    statusRef = ref(db, `rooms/${code}/status`);
    settingsRef = ref(db, `rooms/${code}/settings`);
    myPlayerRef = ref(db, `rooms/${code}/players/${user.uid}`);
    stateRef = ref(db, `rooms/${code}/state/${user.uid}`);
    disconnectPlayer = onDisconnect(myPlayerRef);
    await disconnectPlayer.remove().catch(() => {});
    disconnectState = onDisconnect(stateRef);
    await disconnectState.remove().catch(() => {});
    ui.code.readOnly = true;
    ui.menuView.classList.add("hidden");
    ui.roomView.classList.remove("hidden");
    showError();
    watchRoom();
  } catch (e) {
    showError("Could not join. Check your connection.");
  }
  enableButtons(false);
}

async function saveSettings(patch) {
  if (!isHost() || statusData !== "waiting" || !settingsRef) return false;
  try {
    await update(settingsRef, patch);
    return true;
  } catch {
    showError("Could not update the room settings.");
    renderRoom();
    return false;
  }
}

async function changeMode(mode) {
  if (!isHost() || statusData !== "waiting" || !playersRef) return;
  if ((roomSettings.mode === "team" ? "team" : "ffa") === mode) return;
  const ok = await saveSettings({ mode });
  if (!ok) return;
  const list = entries().slice().sort((a, b) => a.uid.localeCompare(b.uid));
  try {
    await Promise.all(list.map((p, i) => update(ref(db, `rooms/${code}/players/${p.uid}`), {
      team: mode === "team" ? (i % 2 === 0 ? "a" : "b") : null,
    })));
  } catch {
    showError("Could not balance the teams.");
  }
  renderRoom();
}

async function switchTeam(uid, team) {
  if (!isHost() && uid !== user.uid) return;
  if (statusData !== "waiting" || roomSettings.mode !== "team") return;
  const list = entries();
  const player = list.find((p) => p.uid === uid);
  if (!player || player.team === team) return;
  const sizes = teamSizes(list);
  if (player.team === "a") sizes.a--;
  if (player.team === "b") sizes.b--;
  if (team === "a") sizes.a++;
  if (team === "b") sizes.b++;
  if (Math.abs(sizes.a - sizes.b) > 1) {
    showError("Keep the teams within one player of each other.");
    return;
  }
  try {
    await update(ref(db, `rooms/${code}/players/${uid}`), { team });
    showError();
  } catch {
    showError("Could not change teams.");
  }
}

window.addEventListener("sumo:finished", () => { finished = true; });

const hideIntro = () => {
  ui.intro.classList.add("hidden");
  ui.menuView.classList.remove("hidden");
};
ui.play.addEventListener("click", () => { ui.play.blur(); hideIntro(); ui.name.focus(); });
const goToLanding = () => { location.href = "index.html"; };
ui.landingIntro.addEventListener("click", goToLanding);
ui.landingMenu.addEventListener("click", goToLanding);
ui.hostMode.addEventListener("click", () => { ui.hostMode.blur(); selectMode("host"); });
ui.joinMode.addEventListener("click", () => { ui.joinMode.blur(); selectMode("join"); });
ui.name.addEventListener("input", () => enableButtons());
ui.code.addEventListener("input", () => { ui.code.value = ui.code.value.toUpperCase(); enableButtons(); });
ui.create.addEventListener("click", () => { ui.create.blur(); createRoom(); });
ui.join.addEventListener("click", () => { ui.join.blur(); joinRoom(); });
ui.copy.addEventListener("click", async () => {
  ui.copy.blur();
  try { await navigator.clipboard.writeText(ui.inviteLink.value); showError("Link copied."); }
  catch { ui.inviteLink.select(); showError("Select and copy the link above."); }
});

ui.exit.addEventListener("click", () => { ui.exit.blur(); window.sumoLeave("You left the room."); });
ui.ready.addEventListener("click", () => {
  ui.ready.blur();
  if (!myPlayerRef) return;
  update(myPlayerRef, { ready: !myReady }).catch(() => showError("Could not update ready state."));
});
ui.start.addEventListener("click", () => {
  ui.start.blur();
  if (!isHost() || statusData !== "waiting" || starting) return;
  const list = entries();
  const sizes = teamSizes(list);
  if (list.length < 2 || !list.every((p) => p.ready)) return;
  if (roomSettings.mode === "team" && (sizes.a < 1 || sizes.b < 1 || !list.every((p) => p.team === "a" || p.team === "b"))) return;
  starting = true;
  set(statusRef, "playing").catch(() => { starting = false; showError("Could not start the match."); });
});
ui.playerList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-team]");
  if (!button) return;
  switchTeam(button.dataset.uid, button.dataset.team);
});
ui.maxPlayers.addEventListener("change", async () => {
  const value = Math.max(2, Math.min(10, Number(ui.maxPlayers.value)));
  if (value < entries().length) {
    showError("Max players cannot be lower than the number already in the room.");
    renderRoom();
    return;
  }
  await saveSettings({ maxPlayers: value });
  renderRoom();
});
ui.bestOf.addEventListener("change", async () => {
  await saveSettings({ bestOf: validBestOf(ui.bestOf.value) });
  renderRoom();
});
ui.mode.addEventListener("change", () => changeMode(ui.mode.value === "team" ? "team" : "ffa"));
ui.powerups.addEventListener("change", async () => {
  await saveSettings({ powerups: ui.powerups.value === "true" });
  renderRoom();
});

function buildSelectors() {
  for (let i = 2; i <= 10; i++) ui.maxPlayers.insertAdjacentHTML("beforeend", `<option value="${i}">${i}</option>`);
}

(async () => {
  buildSelectors();
  try {
    const params = new URLSearchParams(location.search);
    const invited = (params.get("room") || location.hash.slice(1) || "").toUpperCase();
    const requestedMode = params.get("mode");
    const requestedName = params.get("name") || "";
    const notice = params.get("msg");
    if (/^[A-HJ-NP-Z2-9]{5}$/.test(invited)) {
      ui.code.value = invited;
      hideIntro();
      selectMode("join");
    }
    ui.name.value = requestedName || localStorage.getItem("sumoName") || "";
    if (requestedMode === "join" || requestedMode === "host") { hideIntro(); selectMode(requestedMode); }
    enableButtons();
    user = (await signInAnonymously(auth)).user;
    signedIn = true;
    enableButtons();
    if (notice) showError(notice);
  } catch {
    showError("Could not sign in. Check your connection.");
  }
})();
