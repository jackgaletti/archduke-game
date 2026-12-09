# Archduke

A private, synchronous 2–6-player card game: React/TypeScript/Vite, Express/Socket.IO, one authoritative Node process, four rounds. Uses the supplied card artwork and the confirmed [house rules](RULES.md).

## Run locally

```sh
nvm install
nvm use
npm ci
cp .env.example .env
# .env defaults work for local development.
npm run dev
```

Open **http://localhost:5173**. After server-code changes, restart `npm run dev`; its server process does not hot-reload. For `npm start` on port 3000, run `npm run build` and restart `npm start` so both client and server use the same build. Enter a display name and click **Start** to create a room immediately as its host. Creation and invitation entry lead to the persistent room lobby. Use **Invite** there to copy the current site’s `/room/CODE` link. The six-character code also works in the Join field, in any letter case, and stays with the room across games. Opening the link lets friends join by name and returning players reconnect to their existing seat. On the landing page, **Join** accepts either the link or the code and uses the name already entered. Once all players are ready, the host clicks **Start Game** (2–6 players). Set PUBLIC_ORIGIN to exactly the origin browsers use (no trailing slash).

Pinned runtime: Node **24.18.1**, an installed Node 24 LTS version. Node 20.15.1 is too old for this Vite build. Node LTS status: [official release schedule](https://nodejs.org/en/about/previous-releases). Build requirements: [Vite guide](https://vite.dev/guide/).

On this workstation, if nvm is unavailable:

```sh
export PATH="/Users/jackgaletti/.local/share/dating-app-backend/runtime/node-v24.18.1-darwin-arm64/bin:$PATH"
```

## Table interface

Opponents retain their cyclic order in the top strip. The pending and shared piles use larger 5:7 cards below. Expanded own hands use a reserved 30% wider footprint; Cards opens a safe slot inspector. A navy nameplate marks the current turn. A crown marks the caller. The plate clears after the last other player finishes their turn. See [TABLE_INTERFACE.md](TABLE_INTERFACE.md).

## Independent players and reconnect

Use separate browser profiles or isolated Playwright contexts for distinct players. Two normal tabs with the same room cookie control the SAME seat: the newest takes over, and the old tab displays a takeover message. Session cookies are HttpOnly and room-scoped. Never put session credentials into an invitation.

Refresh reconnects to your seat. A confirmed disconnect freezes the round; once everyone returns, the round resumes automatically after the short restart delay. Grace is 60 seconds, with no automatic strategic moves. Administrative host passes clockwise if needed. New arrivals during a game wait in the same room’s lobby without joining its active roster or receiving private game state. Active participants reconnect to their existing match. Lobby disconnects reset readiness and hold eligibility for the existing 60-second reconnection grace; after that, disconnected participants wait for the next match. During play, host **Exit** returns the room to the lobby. After round four, **Next** opens the round scoreboard with hand totals and cumulative scores. A second **Next** opens the overall scores and places. **New Game** closes the results for that player. Other players can keep reading or refresh and resume where they left off. The host’s Start deals round one immediately. The last Ready deals each later round. Click any two cards in your hand to peek, or press Space to reveal the bottom two together. Each card stays face up for two seconds. Click a revealed card again to hide it early, or press Space after both choices to hide any still showing. Play opens once everyone has viewed two cards and all cards are face down. Space also activates Ready, the host’s Start Game, and the between-round Next controls. After the final discard and any required effects, players have a three-second matching countdown before the hands are revealed and scored. After a turn-ending discard lands on the next player’s screen, the server waits 0.8 seconds on a computer or 0.9 seconds on a phone or tablet before allowing a draw from either pile. Players can match or call Archduke while eligible during the wait. Matching also remains available after the draw.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Node server + Vite proxy at localhost:5173 |
| `npm run assets` | Validate all originals; regenerate aspect-preserving web derivatives/manifest |
| `npm run typecheck` | Strict TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Pure engine and actual socket/integration tests |
| `npm run build` | Validate art, typecheck, build client and Node server |
| `npm start` | Serve built application and WebSockets on PORT |
| `npm run validate:deployment` | Validate Render YAML against its checked-in official schema |
| `npm run test:e2e` | Playwright production-build interaction scenarios; build first |
| `npm run verify` | Lint, types, tests, production build, deployment schema, browser gate |

Install test browser once with `npx playwright install chromium` (Linux CI: `npx playwright install --with-deps chromium`). Tests create their own local servers on ports 3100/3101; sockets need local network permission. Fixtures inject randomness in test-only code; production has no test endpoints.

To inspect the built app locally, set `.env` PUBLIC_ORIGIN to `http://localhost:3000`, run `npm run build && npm start`, and open that URL. Production deployment additionally sets NODE_ENV=production and requires a public HTTPS origin, which enables Secure cookies.

## Persistence and operations

Default `PERSISTENCE=memory`: a process restart/deploy loses active rooms; old links show **This game is no longer available**. UI displays this mode. Abandoned rooms expire after two hours; finished rooms expire after 30 minutes without connected players. Expiration deletes the snapshot and all credential verifiers.

Optional `PERSISTENCE=sqlite`, `DATA_DIR=./data`: stores full authoritative state and hashed session mapping using Node's SQLite adapter. Every gameplay/reconnect commit is saved before acknowledgement/broadcast. Failure preserves previous committed state. Restart restores active games paused, all connections disconnected, private interactions and acknowledgement records intact. Timers resume automatically after all seats reconnect. Database contains hidden game information: keep it private; it is not a static asset.

## Architecture

- `src/engine`: pure injected-clock/randomness engine, invariant checker and recipient projection.
- `src/shared`: strict runtime command schemas, public protocol and explicit artwork manifest.
- `src/server`: one serialized queue per room, HTTP invitation/session checks, socket controller ownership, memory/SQLite store.
- `src/client`: artwork-backed table, canonical slot coordinates, timed movement, private interactions, responsive focused grids, keyboard controls and reduced motion.
- `tests`: rule/race, transport/restart, and browser acceptance scenarios.

Card files in `assets/source-cards` remain unchanged. `public/cards` contains web derivatives. The optional reference PDF stays out of static assets. No account system, public room directory, bots, chat, or analytics.

## Troubleshooting

- Cannot connect: use the exact PUBLIC_ORIGIN, enable WebSockets, and check the server is running. Production serves frontend and sockets from one origin.
- Stale/late action: stale slot/window commands resynchronize without penalty; each distinct card attempted after the next draw receives its own unknown penalty card.
- Reconnecting forever: room loss is terminal and should show a readable error; return home and create/join a new room.
- No cards available: host may redeal only this round; prior placements survive.
- Do not run multiple production instances: memory state and SQLite snapshots are designed for one authority.

See [deployment instructions](DEPLOYMENT.md) and [actual verification status](IMPLEMENTATION_STATUS.md). Deploy-ready and externally hosted are separate states.

### Landing assets

The landing uses the original 21-frame `public/graphics/graphic_1.gif` at a restrained size. Reduced-motion users see its first frame instead. Dela Gothic One is bundled locally in `public/fonts`, with the approved logo subset and the complete regular face for game controls and names, with its SIL Open Font License; no runtime font service or Downloads path is needed.

## Minimal table and direct cards

See [current table behavior](TABLE_INTERFACE.md) for the player-relative 2–6-seat layouts, player-triggered opening flips, direct special peeking/drawing/replacement, invitation feedback, and motion/privacy rules. Each viewer is alone at the bottom. Existing oversized saved rooms retain their state and show an explicit incompatibility message; create a new six-player room to play.
