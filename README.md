# Sumo Arena

A neon browser sumo brawler for **2–10 players online**, plus a local two-player mode on one keyboard. `index.html` is the landing page, `play.html` is the online lobby and match, and `local.html` is the shared-keyboard mode. Everything is built with Vite; online play uses Firebase Realtime Database, the modular SDK v10, and anonymous auth. `lobby.html` redirects old invite links to `play.html`.

## Play locally

Choose **Local 2-player** on the landing page. Player 1 moves with **WASD** and dashes with **Space**; Player 2 moves with the **arrow keys** and dashes with **Enter**. Holding still braces, which softens a hit but does not make a player immovable — dashes still shove hard. Local mode supports free-for-all or a 1v1 team match and 1-10 rounds. No Firebase connection is needed.

On touch devices the online match shows an on-screen joystick, **Dash**, a top-right **Pause** button, and a live **Ping** badge for the local player. The pause menu includes sound and, on touch devices, an orientation control. When you are knocked out in a 3+ player match, your touch controls dim and stop responding while your sumo fades from the ring. Each online player should join from their own device; the joystick only controls slot 0 in local two-player mode.

## Set up Firebase (once)

1. In the Firebase console, open **Authentication → Sign-in method** and enable **Anonymous**.
2. Open **Project settings → General → Your apps → Web app** and copy the config values.
3. Create `.env` from `.env.example` and fill in the `VITE_FIREBASE_*` values. `.env` is ignored by git.
4. Publish [database.rules.json](database.rules.json): **Realtime Database → Rules**, paste the JSON contents (the `rules` object), and **Publish**. With Firebase CLI: `firebase deploy --only database`.
5. Run `npm install`, then `npm run dev`.

Firebase web config values are public by design; they identify the project and are embedded in the built JavaScript. Protect the project with Authentication, database rules, and API-key restrictions instead of trying to hide the key.

## Build and deploy

Run `npm run build`. Deploy the generated `dist/` folder to Firebase Hosting, Netlify, GitHub Pages, or any static host. Invite links use the current page URL automatically.

## Play online

1. Open the URL printed by `npm run dev` (or the deployed site), enter a name (1–16 letters, numbers, space, `-` or `_`), then choose **Host** or **Join**.
2. **Host:** create a room, set **Max players** (2–10), **Rounds** (1–10), and **Game mode** (free-for-all or team), then copy the invite link (`#CODE`) and send it to your friends.
3. **Join:** open the invite link, or enter the 5-character room code. The code is prefilled when you arrive from an invite.
4. Everyone clicks **Ready**. The host can start once at least 2 players have joined and every joined player is ready.
5. A room is full when the joined-player count reaches **Max players**. Extra players see “Room is full”. A team match also needs at least one player on each team before it can start.

Host settings can only be changed while the room is **waiting**. Guests see a read-only summary such as `Team match · Players 3/6 · 5 rounds`. At most **5 rooms** can run at once; a full lobby shows “All 5 rooms are in use.”

Online, move with **WASD**; hold still to brace; **Space** dashes. **P** or **Escape** pauses or resumes the match for everyone, and **M** mutes locally. Only the host can pause or resume an online match; guests see the host's pause screen and wait for the host. Touch devices get a top-right **Pause** button instead of relying on a keyboard; the pause menu also holds **Sound** and **Orientation** controls. The ping badge beside the pause button shows the round-trip time to the room.

## Modes

- **Free-for-all:** each player has a unique color and an evenly spaced spawn. The last player standing scores a round point. If everyone falls, the round is replayed with no point.
- **Team match:** **Team A** is cyan and **Team B** is pink, with shade variations per teammate. New players are auto-balanced, players can switch their own team, and the host can move anyone while the room is waiting. Teams stay within one player of each other when possible. Teams spawn on opposite sides, teammates collide normally, and a round ends when every member of one team is out; the surviving team scores a point. The final result lists the winning team and how many rounds each player survived.

After the configured rounds, tied scores go to sudden death. Local two-player mode supports free-for-all or 1v1 teams.

## Data layout

```
rooms/{code}/settings      { maxPlayers, rounds, mode }        // host-only, "waiting" only
rooms/{code}/status        "waiting" | "playing"
rooms/{code}/players/{uid} { name, ready, color, host, team } // team is "a", "b", or null
rooms/{code}/state/{uid}   { x, y, vx, vy, a, d, b, e }       // own player, ~20 Hz
rooms/{code}/state/match   { m, r, scores, teamScores, k, f, w, n } // host-only, ~10 Hz
rooms/{code}/state/pause   { by, at }                            // host-only
slots/{0..4}               { uid, code }                      // max 5 active rooms
```

`players/{uid}` is written by that player; the host may also write another player's node only while the room is waiting (for team changes). `state/{uid}` is written only by that player. `state/match` is written only by the host.

Positions and velocities are normalized to a fixed 300-unit ring, so different screen sizes work. Numbers are rounded before writing. Each client writes only its own state at roughly 20 Hz; the host writes match state at roughly 10 Hz. Write rates drop as the room grows. No match history is stored.

`state/match` fields: `m` phase (`countdown`, `playing`, `roundEnd`, `matchEnd`), `r` round, `scores` a uid-to-score map, `teamScores` `{ a, b }`, `k` arena shrink 0–1, `f` fallen-player bitmask over fixed slots (`0–1023`), `w` winning uid or `"a"`/`"b"`, and `n` a short banner code.

Each client simulates only its local player; remote players are interpolated from per-player snapshots. The host arbitrates falls, round results, and match state. Fixed slots are assigned when the match starts and are preserved when players leave.

## Events for the game

`play.html` dispatches these on `window`:

- `sumo:start` — detail `{ code, role, me, players, settings, statePath }`. `role` is `"host"` or `"guest"`, `me` is `{ uid, name }`, `players` is the **full joined player list**, `settings` includes `{ maxPlayers, rounds, mode }`, and `statePath` is `rooms/{code}/state`.
- `sumo:match` — the host's latest match snapshot (used by guests).
- `sumo:state` — the latest map of player uid → state snapshot for remotes.
- `sumo:roster` — the updated player list when someone joins or leaves during a match.
- `sumo:pause` — the current pause record, or `null` when resumed. Only the host writes this; guests can only display it.
- `sumo:ping` — the latest round-trip time in milliseconds, or `null` if the measurement failed.
- `sumo:finished` — the match ended; suppresses leave-cleanup noise.
- `sumo:stop` — return the canvas to the lobby.
- `sumo:opponent-left` — a player slot or the room disappeared.

`window.sumoLeave(message?)` cleans up the room (the host removes the room and its slot; a guest removes only their player and state), cancels `onDisconnect` handlers, and returns to the lobby. The online results screen offers **REMATCH** and **LEAVE ROOM**. The host can press **REMATCH** to restart a fresh match with the same room, roster, mode, and round settings without anyone reconnecting; guests see the host's new countdown automatically. A rematch needs at least two players in the room.

## Cleanup

`onDisconnect().remove()` is registered for the host's room and room slot, and for each guest's player and state nodes, so closed tabs and dropped connections clean up on their own. Manual leaves delete their nodes first, then cancel the handlers; if a delete fails, the handler stays armed as a fallback. If the room disappears while you are in it, you return to the menu with a message.

If a player leaves mid-match, they are removed from the roster and the match continues when possible. A free-for-all ends when only one player remains; a team match ends when only one team remains. If the host leaves, the room closes.

## Security rules

The rules deny by default and:

- require auth to read a room and validate the 5-character code;
- validate names, colors, ready flags, team values, settings, and match snapshots;
- allow the host to change settings, status, and match state;
- allow players to write only their own player and state nodes;
- let only the host move another player's team, and only while waiting;
- enforce `maxPlayers` in a transaction and block new joins after the match starts;
- allow a player to remove themselves at any time, including mid-match;
- limit active rooms to the five `slots/{0..4}` entries.

## Spark plan notes

Payloads are tiny (rounded numbers, no history, no chat) and connections last one match. The five-room cap also bounds active state writes, and per-player write rates decrease as the player count grows.
