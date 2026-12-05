# JetBrains Air log

One line per significant agent task. This is the source for the Air walkthrough in the demo.

| Time | Task | Agent / model | What the agent did | What we reviewed / changed | Screenshot |
|------|------|---------------|--------------------|----------------------------|------------|
| Dec 5, 14:30 | T0 | Claude (Fable 5.2), worktree `../sb-T0`, branch `feat/T0-scaffold` | pnpm monorepo; shared typed WS client (reconnect 1/2/4/5 s, ping/pong, silence watchdog); Express + `ws` server with `/ws?role=`, heartbeat, `/qr.png`, LAN URL + ASCII QR; hello controller + admin; fake screen script; empty Godot project. 16 tests. | _(human: review the diff in Air, quote line comments here)_ | _(add)_ |
| Dec 5, 14:45 | T1 | Claude (Fable 5.2), worktree `../sb-T1`, branch `feat/T1-shared-contract` | Full `protocol.ts` per PROTOCOL.md (types, event maps, `Ev` name constants); glyph helpers (normalize, resample, quantize, encode/decode, validate); zod schemas + loaders for `data/*.json` with cross-file checks; phone payload validators; all six data files from GAME_DESIGN §4–§10; server refuses to start on bad data. 47 tests. | _(human: line-by-line review of `protocol.ts` and `data/*.json`, quote comments here)_ | _(add)_ |

## Agent comparison: T2 recognizer

| | Claude | Junie Lite / Codex |
|-|--------|--------------------|
| Tests passed | | |
| Accuracy on our templates | | |
| ms per call | | |
| Code quality notes | | |
| **Picked** | | |
