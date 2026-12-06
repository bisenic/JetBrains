# Setup (Windows or macOS, JetBrains Air)

## Tools

| Tool | Version | Needed by |
|------|---------|-----------|
| Node | 22+ (24 works) | everyone |
| pnpm | 10 (`npm i -g pnpm`) | everyone |
| WebStorm 2026.3 + **Air** plugin | | A, C (server, shared, controller, admin) |
| Rider 2026.3 + **Air**, **Godot support** (bundled) | | B (`apps/screen`) |
| Godot | 4.7.x standard (not .NET) | B, T11 export |
| Android SDK (platform 35/36, build-tools) + **JDK 21** | | C, T16 APK |
| Junie (Air agent list) or Codex | | T2 comparison |

In Rider: Settings → Languages & Frameworks → Godot Engine → point it at your `Godot_v4.x-stable_win64.exe`
(macOS: `/Applications/Godot.app`).
Gradle for the Android app needs JDK 21. Set `JAVA_HOME` to it before `pnpm android:build`.

## Air

1. Open the repo folder in WebStorm (or `apps/screen` in Rider).
2. Open Air and pick **Claude Agent** (log in with your Claude account once).
3. Type `/` in the task box. **`/orchestrate`** comes from `.claude/commands/orchestrate.md` in this repo, so it only
   shows up when the project open in the IDE is this repo (or a worktree of it). Pull `main` first if you don't see it.
4. `/orchestrate`: status table and the next batch of tasks.
   `/orchestrate start T0`: worktree + the prompt to paste into a new Air task (run mode **New Local Worktree** or the `../sb-<id>` folder).
   `/orchestrate review T0` → line comments in the Air diff → `/orchestrate merge T0` → `/orchestrate log T0`.

## Playground (testing fighters)

A dev-only round for trying out fighters and attacks: no timer, no player limits, it never ends on its own.
On a server that has it, every joined phone shows a 🧪 button (top right) that opens the tester panel:

- **Fighter**: switch to any fighter, right where you stand (the same fighter may be played twice).
- **Mode**: restart the playground in the other mode (Deathmatch or Bug Swarm).
- **Bugs**: let 1 / 5 / 20 Bug Swarm bugs walk in, in any mode, or clear them.
- **Me**: heal (or respawn now), switch the boost shape on / off, exit to the lobby.

The first action opens the playground from any phase, with everybody who is connected. The big screen needs
nothing special; its Esc menu (pause, to lobby) works as usual.

The server has the playground when it runs with `--dev` (`pnpm dev`), with `--playground` (`pnpm playground`) or
`SB_PLAYGROUND=1`, and when the Godot screen starts it **from the editor**. `pnpm start` and an exported screen
never have it: **the booth must run one of those**, because with the playground any phone can end the round.
It is plain HTTP (`/api/playground`, see `apps/server/src/playgroundApi.ts`), not part of the WebSocket contract.
