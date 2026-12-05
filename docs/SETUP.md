# Setup (Windows, JetBrains Air)

## Tools

| Tool | Version | Needed by |
|------|---------|-----------|
| Node | 22+ (24 works) | everyone |
| pnpm | 10 (`npm i -g pnpm`) | everyone |
| WebStorm 2026.3 + **Air** plugin | | A, C (server, shared, controller, admin) |
| Rider 2026.3 + **Air**, **Godot support** (bundled) | | B (`apps/screen`) |
| Godot | 4.6.x standard (not .NET) | B, T11 export |
| Android SDK (platform 35/36, build-tools) + **JDK 21** | | C, T16 APK |
| Junie (Air agent list) or Codex | | T2 comparison |

In Rider: Settings → Languages & Frameworks → Godot Engine → point it at your `Godot_v4.x-stable_win64.exe`.
Gradle for the Android app needs JDK 21. Set `JAVA_HOME` to it before `pnpm android:build`.

## Air

1. Open the repo folder in WebStorm (or `apps/screen` in Rider).
2. Open Air and pick **Claude Agent** (log in with your Claude account once).
3. Type `/` in the task box. **`/orchestrate`** comes from `.claude/commands/orchestrate.md` in this repo, so it only
   shows up when the project open in the IDE is this repo (or a worktree of it). Pull `main` first if you don't see it.
4. `/orchestrate`: status table and the next batch of tasks.
   `/orchestrate start T0`: worktree + the prompt to paste into a new Air task (run mode **New Local Worktree** or the `../sb-<id>` folder).
   `/orchestrate review T0` → line comments in the Air diff → `/orchestrate merge T0` → `/orchestrate log T0`.
