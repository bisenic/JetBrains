# Agent instructions: Syntax Brawl

Booth party game for a JetBrains hackathon. Phones are web controllers, the big screen is a Three.js arena,
and a Node server is authoritative. Read these first:

- `docs/GAME_DESIGN.md`: rules, characters, attacks, modes
- `docs/PROTOCOL.md`: the network contract (**do not change it without human approval**)
- `docs/TASKS.md`: your task card

## Layout

```
packages/shared   protocol types, $Q recognizer, glyph helpers, data loaders (used by ALL apps)
apps/server       Node 22 + Express + Socket.IO, 20 Hz simulation, serves built clients
apps/controller   phone UI (Vite + TS + Canvas, no framework)
apps/screen       big screen (Vite + Three.js)
apps/admin        operator panel (Vite)
data/             characters.json, attacks.json, modes.json, pickups.json, event.json, tips.json, templates/
assets/models/    .glb characters (optional, placeholders if missing)
scripts/          bots, start helpers
```

## Rules

- TypeScript strict. No `any` in `packages/shared`.
- **The server is the single source of truth.** Clients render what they are told and send only intents.
- Game numbers (damage, speed, charges, timings) live in `data/*.json`, never hard-coded.
- One effect = one small function in `apps/server/src/effects/`, registered by effect id, with a unit test.
- Don't add a dependency unless it clearly saves time. Say why in your summary.
- Stay inside your task's folders. If you must touch `packages/shared` or another app, keep it minimal and call it out.
- Must work on **iOS Safari** and **Android Chrome**. No native APIs that iOS lacks (vibration is optional, Android only).
- Before you finish: `pnpm typecheck && pnpm test` must pass. End with a short summary: what you did, what is left,
  and anything a human should review.

## Commands

```
pnpm i          install
pnpm dev        server + all apps with hot reload
pnpm build      production build
pnpm start      build + serve on one port (prints LAN URL + QR)
pnpm typecheck
pnpm test       Vitest
```
