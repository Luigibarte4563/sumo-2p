# Sumo Arena

A two-player sumo game that runs in any modern browser. No install, no server, no internet — just open `index.html`.

## Play

Double-click `index.html` (or drag it into Chrome / Edge / Firefox).

| | Player 1 (Cyan) | Player 2 (Pink) |
|---|---|---|
| Move | `W` `A` `S` `D` | Arrow keys |
| Dash / shove | `Space` | `Enter` (or right `Shift`) |

Other keys: `P` pause · `M` mute · `R` restart match.

## Rules

- Both players stand in a circular ring that slowly shrinks.
- Slam into your rival to knock them around. Dashing makes you heavier and faster for a moment.
- **Brace:** stand still (no movement key) to gain weight and stop quickly. A dashed ring shows you are braced.
- Get pushed off the ring and the round goes to your opponent.
- First player to **5 round wins** takes the match.
- If nobody falls within 33 seconds, the player farther from the center loses the round.

## Features

- Local 2-player, one keyboard, one screen
- Shrinking ring, dash cooldowns, bracing, knockback physics
- Procedural sound effects (Web Audio) — no asset files
- Particle effects, screen shake, round announcements, match stats
- Single folder, zero dependencies, works offline
