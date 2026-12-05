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

## Run (once T0 lands)

```bash
pnpm i
pnpm start   # prints the LAN URL + QR; then start the Godot screen build (apps/screen) on the big display
```

Booth staff: double-click `start.command` (macOS) or `start.bat` (Windows). The operator panel is at `/admin`.

## Credits

- Go gopher by Renee French, CC BY 4.0.
- Ferris the Rustacean by Karen Rustad Tölva, CC0.
- Kodee: the Kotlin mascot by JetBrains, used per the Kotlin mascot guidelines.
