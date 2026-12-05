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

## Fable lead workflow (main agent)

1. **Fable 5.2 builds the whole base structure first, alone.** That means T0 (monorepo scaffold) and T1 (shared
   contract + data), plus whatever skeleton the other tasks need to start without guessing: server, controller, admin
   and Godot screen apps that connect end to end. No other agent starts until this is merged into `main`.
2. **Then Fable assesses.** It writes down what is done, what is left, and how to split the rest: which tasks go to
   which agent and model, and which can run in parallel without touching the same folders. Example: 2–3 **Opus**
   agents for the 3D models and Godot work (T13, T14), each in its own worktree. The human approves the split before
   anything starts.
3. **Fable keeps the hard parts** (networking, server simulation, T3, T8, the final review). Later in development it
   uses **Opus subagents (effort medium or higher)** for simple, well-defined work: data files, small UI screens,
   tests, docs and refactors.
   **Minimum model rule:** never use an agent or subagent weaker than **Opus at medium effort**. No Sonnet, no Haiku,
   no Junie Lite, and no Opus at low effort. When spawning a subagent, set `model: "opus"` explicitly (and effort
   `medium` or higher) so it never falls back to a cheaper default.
4. **Fable logs how it worked, but only after a major milestone** (base structure done, M1, M2, feature freeze,
   demo-ready). It does not log every small step. Add a short entry to `docs/AIR_LOG.md`: what was built, how (key
   decisions, which agents and models did what), what the human reviewed or changed, and what is next.
5. **Tell the humans as soon as a milestone works and can be tested.** Stop and post one clear message that starts
   with `✅ READY TO TEST: <milestone>`. Do not bury it inside a long summary. It must contain:
   - the exact commands to run (`git pull`, `pnpm i`, `pnpm dev` or `pnpm start`, and how to open the Godot screen);
   - the URLs (LAN URL / QR for phones, `/admin`) and the devices to try (iPhone Safari, Android Chrome, the APK);
   - a short checklist of what to test and what "working" looks like;
   - known issues and anything not finished yet.
   Only announce it when `pnpm typecheck && pnpm test` pass on `main` and you have run the app yourself. Then wait for
   the humans' feedback before starting the next milestone.

## Commands

```
pnpm i          install
pnpm dev        server + all apps with hot reload
pnpm build      production build
pnpm start      build + serve on one port (prints LAN URL + QR)
pnpm typecheck
pnpm test       Vitest
```
