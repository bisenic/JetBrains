# JetBrains Air log

One line per significant agent task. This is the source for the Air walkthrough in the demo.

| Time | Task | Agent / model | What the agent did | What we reviewed / changed | Screenshot |
|------|------|---------------|--------------------|----------------------------|------------|
| Dec 5, 14:30 | T0 | Claude (Fable 5.2), worktree `../sb-T0`, branch `feat/T0-scaffold` | pnpm monorepo; shared typed WS client (reconnect 1/2/4/5 s, ping/pong, silence watchdog); Express + `ws` server with `/ws?role=`, heartbeat, `/qr.png`, LAN URL + ASCII QR; hello controller + admin; fake screen script; empty Godot project. 16 tests. | _(human: review the diff in Air, quote line comments here)_ | _(add)_ |
| Dec 5, 14:45 | T1 | Claude (Fable 5.2), worktree `../sb-T1`, branch `feat/T1-shared-contract` | Full `protocol.ts` per PROTOCOL.md (types, event maps, `Ev` name constants); glyph helpers (normalize, resample, quantize, encode/decode, validate); zod schemas + loaders for `data/*.json` with cross-file checks; phone payload validators; all six data files from GAME_DESIGN §4–§10; server refuses to start on bad data. 47 tests. | _(human: line-by-line review of `protocol.ts` and `data/*.json`, quote comments here)_ | _(add)_ |
| Dec 5, 15:00 | T3 | Claude (Fable 5.2), worktree `../sb-T3`, branch `feat/T3-server-core` | Authoritative server: phases attract → (vote) → pick → playing → results → tip → loop; resume token + 30 s grace; unique colours; 3-character offers with auto-pick; late join; 20 Hz fixed-step `World` (movement, obstacles, FIFO loaded queue, stack/burst, tap / hold / drag-aim firing, projectiles, KO + respawn shield); effects `boomerang`, `knockback`, `homing_poison`, `steal` as one function + test each; `snapshot` 20/s, `me` on change ≤ 10/s. Full 120 s round with 2 bots runs in a unit test. 93 tests. | _(human: review in Air, quote line comments here)_ | _(add)_ |
| | T4 | Claude (Sonnet), worktree `../sb-T4`, branch `feat/T4-phone-controller` | | | |
| Dec 5, 15:00 | T2 | Claude (Opus), worktree `../sb-T2`, branch `feat/T2-recognizer` | | | |
| Dec 5, 15:00 | T2 | Junie Lite, worktree `../sb-T2-junie`, branch `feat/T2-recognizer-junie` | | | |
| Dec 5, 15:00 | T5 | Claude (Opus) in Rider, worktree `../sb-T5`, branch `feat/T5-godot-screen` | | | |

## Milestones

### Base structure (Dec 5, ~14:45)

- **Built:** T0 (monorepo, shared WS client, Express + `ws` server, hello controller/admin, fake screen, empty Godot
  project) and T1 (full protocol types, glyph helpers, validated `data/*.json`). Phone → server → screen works end to end.
- **How:** one agent, Claude (Fable 5.2), one worktree per task (`../sb-T0`, `../sb-T1`), merged with `--no-ff` after
  the human tested on a phone (T0) and approved (T1). No subagents: the contract had to come from one head.
- **Key decisions:** `shared` is consumed as TS source (no build step; server runs through `tsx`); validation with zod
  lives in `@sb/shared/data` / `validate` / `node` so the phone bundle stays tiny (3 kB); every data object is strict,
  and the server exits with a list of problems on bad data; glyphs are scaled uniformly so drawings keep their proportions.
- **Human reviewed / changed:** _(add: line comments from the Air review, screenshot)_
- **Open:** three type narrowings proposed for PROTOCOL.md (`pickups[].type`, `traps[].type`, `stats.top` row);
  numbers in `attacks.json` / `event.json` not given by the design are first guesses; shortcuts in `tips.json` unverified.
- **Split (approved by the human, Dec 5):** T3 server core = Fable (merged 15:06); T2 recognizer = Claude Opus vs
  Junie Lite (comparison); T5 Godot screen = Opus in Rider; T4 controller = Sonnet. Handoff notes for T2, T4 and T5
  are in `docs/TASKS.md` under each card.

## Agent comparison: T2 recognizer

| | Claude | Junie Lite / Codex |
|-|--------|--------------------|
| Tests passed | | |
| Accuracy on our templates | | |
| ms per call | | |
| Code quality notes | | |
| **Picked** | | |
