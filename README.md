# Syntax Brawl

**Scan · Draw code · Smash.** A booth party game for the JetBrains hackathon: phones are controllers,
the big screen is a 3D arena. Draw code symbols (`λ`, `&`, `>>`, `~`...) on your phone and they fly
across the screen exactly as you drew them. Accuracy = power. Rounds last at most 2 minutes.

Built with **JetBrains Air** in WebStorm. See [`docs/AIR_LOG.md`](docs/AIR_LOG.md).

- 🎮 Game design: [`docs/GAME_DESIGN.md`](docs/GAME_DESIGN.md)
- 🔌 Protocol: [`docs/PROTOCOL.md`](docs/PROTOCOL.md)
- 🗓 24h plan (SR): [`docs/PLAN.md`](docs/PLAN.md)
- 🤖 Agent tasks: [`docs/TASKS.md`](docs/TASKS.md) · rules: [`AGENTS.md`](AGENTS.md)
- 🛠 Setup + Air + `/orchestrate`: [`docs/SETUP.md`](docs/SETUP.md)

## Run

Needs Node 22+ and pnpm (`npm i -g pnpm`).

```bash
pnpm i
pnpm dev           # server :3000 + controller :5173 + admin :5174/admin/ with hot reload; prints the LAN URL + QR
pnpm screen:echo   # fake big screen: logs every message the server sends (until the Godot screen is ready)
pnpm bots -- --count 4   # headless bots (6 by default): test without phones, and the attract-mode demo
pnpm bots -- --count 30 --seconds 60   # load test: snapshots/s, snapshot size, tick jitter every 5 s (more flags: --url --seed --fire-ms --draw-ms)
pnpm start         # build + serve everything on :3000; then start the Godot screen (apps/screen) on the big display
pnpm typecheck && pnpm test
```

Phones must be on the same Wi-Fi as the laptop. If the printed address is wrong (VPN, several adapters),
set `SB_HOST=<laptop ip>` before starting. The first run may show a firewall prompt for Node: allow it.

Booth staff: double-click `start.command` (macOS) or `start.bat` (Windows). The operator panel is at `/admin`.

## Credits

- Go gopher by Renee French, CC BY 4.0.
- Ferris the Rustacean by Karen Rustad Tölva, CC0.
- Kodee: the Kotlin mascot by JetBrains, used per the Kotlin mascot guidelines.
