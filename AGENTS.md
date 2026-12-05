# Agent instructions: Syntax Brawl

Booth party game for a JetBrains hackathon. Phones are controllers: a web page for iOS, plus the same page
wrapped as an Android app with Capacitor. The big screen is a **Godot 4** 3D arena. A Node server is authoritative,
and everything talks over plain WebSocket + JSON. Read these first:

- `docs/GAME_DESIGN.md`: rules, characters, attacks, modes
- `docs/PROTOCOL.md`: the network contract (**do not change it without human approval**)
- `docs/TASKS.md`: your task card

## Layout

```
packages/shared   protocol types, $Q recognizer, glyph helpers, data loaders (used by ALL apps)
apps/server       Node 22 + Express + ws, 20 Hz simulation, serves controller/admin/apk
apps/controller   phone UI (Vite + TS + Canvas, no framework) + Capacitor Android wrapper (android/)
apps/screen       big screen: Godot 4 project (GDScript), a pure renderer/WebSocket client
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
- Godot screen (`apps/screen`): GDScript, typed where possible. It only renders snapshots and fx and never simulates game logic.
  Keep event names in one `protocol.gd` autoload that mirrors `docs/PROTOCOL.md`.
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
