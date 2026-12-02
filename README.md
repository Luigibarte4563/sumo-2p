# Sumo Arena

Two-player browser sumo game. `index.html` is the public landing page and `play.html` is the online 2-player flow (Firebase Realtime Database, modular SDK v10, anonymous auth) built with Vite. `lobby.html` redirects old invite links to `play.html`.

## Play locally

Choose **Local 2-player** on the landing page to play on one keyboard. Player 1 uses **WASD** + **Space** to dash; Player 2 uses the **arrow keys** + **Enter** to dash. No Firebase connection is needed for local play.

On touch-first devices, the online game shows an on-screen movement joystick, **Dash**, and **Pause** buttons for the local player. For two-player mobile games, each friend should join the same online room from their own device.

## Set up Firebase (once)

1. In the Firebase console, open **Authentication → Sign-in method** and enable **Anonymous**.
2. Open **Project settings → General → Your apps → Web app** and copy the config values.
3. Create `.env` from `.env.example` and fill in the `VITE_FIREBASE_*` values. `.env` is ignored by git.
4. Publish [database.rules.json](database.rules.json): **Realtime Database → Rules**, paste the JSON contents (the `rules` object), and **Publish**. With Firebase CLI: `firebase deploy --only database`.
5. Run `npm install`, then `npm run dev`.

Firebase web config values are public by design; they identify the project and are embedded in the built JavaScript. Protect the project with Authentication, database rules, and API-key restrictions instead of trying to hide the key.

## Build and deploy

Run `npm run build`. Deploy the generated `dist/` folder to Firebase Hosting, Netlify, GitHub Pages, or any static host. Invite links use the deployed page URL automatically.

## Play online

1. Open the URL printed by `npm run dev` (or the deployed site), then choose **Host** or **Join** on the landing page.
2. Enter a name (1–16 letters, numbers, space, `-` or `_`), then **Create room**.
3. Copy the invite link (`#CODE`) and send it to your friend.
4. Your friend opens the link, enters a name and joins. The code is prefilled and Create is hidden.
5. Both click **Ready** (the host's Ready unlocks when the guest joins), then the host starts the match.

At most **5 rooms** can run at once. Each host claims one of five slots; a full lobby shows "All 5 rooms are in use."

Host is Player 1 (cyan), guest is Player 2 (pink). Online, **both** players use `WASD` + `Space` to dash; `P` pauses or resumes the match for both players, and `M` mutes locally.

## Data layout

```
rooms/{code}/host        { uid, name, ready }
rooms/{code}/guest       { uid, name, ready }
rooms/{code}/status      "waiting" | "playing"
rooms/{code}/state/host  { x, y, vx, vy, a, d, b, e } // normalized to a 300-unit ring, ~20 Hz; e triggers one-shot dash FX
rooms/{code}/state/guest { ... }
rooms/{code}/state/match { m, r, a, b, k, f, w, n }  // host-only, ~10 Hz
slots/{0..4}             { uid, code }                // max 5 active rooms
```

Positions/velocities are normalized to a fixed 300-unit ring, so different screen sizes work. Each client writes only its own `state/{role}`; the host alone writes `state/match` (round, scores, shrink, result). The guest interpolates the host's snapshots. No history is stored.

## Events for the game

`index.html` dispatches these on `window`:

- `sumo:start` — detail `{ code, role, me, opponent, statePath }` where `role` is `"host"` or `"guest"`, `me`/`opponent` are `{ uid, name }`, and `statePath` is `rooms/{code}/state`.
- `sumo:match` — host's latest match snapshot (used by the guest).
- `sumo:opponent` — latest opponent `{ x, y, vx, vy, a, d, b }` snapshot.
- `sumo:opponent-left` — the other player's slot or the room disappeared.
- `sumo:finished` — the match ended; suppresses "opponent left" cleanup noise.

`window.sumoLeave()` cleans up the room (host removes the room and its slot, guest removes only its player slot), cancels `onDisconnect` handlers and returns to the menu. Call it at match end.

## Cleanup

`onDisconnect().remove()` is registered for the host's room and room slot, and for the guest's player slot, so closed tabs and dropped connections clean up on their own. Manual leaves delete their nodes first, then cancel the handlers; if a delete fails, the handler stays armed as a fallback. If the room disappears while you are in it, you return to the menu with a message.

The rules deny by default, require auth to read a room, validate the 5-character code and 1–16 character names, allow only one guest via a transaction, restrict `state/match` writes to the host, and limit the five room slots to their owning host.

## Spark plan notes

Payloads are tiny (rounded numbers, no history, no chat) and connections last one match. The five-room cap also bounds active state writes to at most ten players per match set.
