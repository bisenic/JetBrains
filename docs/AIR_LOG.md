# JetBrains Air log

One line per significant agent task. This is the source for the Air walkthrough in the demo.

| Time | Task | Agent / model | What the agent did | What we reviewed / changed | Screenshot |
|------|------|---------------|--------------------|----------------------------|------------|
| Dec 5, 14:30 | T0 | Claude (Fable 5.2), worktree `../sb-T0`, branch `feat/T0-scaffold` | pnpm monorepo; shared typed WS client (reconnect 1/2/4/5 s, ping/pong, silence watchdog); Express + `ws` server with `/ws?role=`, heartbeat, `/qr.png`, LAN URL + ASCII QR; hello controller + admin; fake screen script; empty Godot project. 16 tests. | _(human: review the diff in Air, quote line comments here)_ | _(add)_ |
| Dec 5, 14:45 | T1 | Claude (Fable 5.2), worktree `../sb-T1`, branch `feat/T1-shared-contract` | Full `protocol.ts` per PROTOCOL.md (types, event maps, `Ev` name constants); glyph helpers (normalize, resample, quantize, encode/decode, validate); zod schemas + loaders for `data/*.json` with cross-file checks; phone payload validators; all six data files from GAME_DESIGN §4–§10; server refuses to start on bad data. 47 tests. | _(human: line-by-line review of `protocol.ts` and `data/*.json`, quote comments here)_ | _(add)_ |
| Dec 5, 15:00 | T3 | Claude (Fable 5.2), worktree `../sb-T3`, branch `feat/T3-server-core` | Authoritative server: phases attract → (vote) → pick → playing → results → tip → loop; resume token + 30 s grace; unique colours; 3-character offers with auto-pick; late join; 20 Hz fixed-step `World` (movement, obstacles, FIFO loaded queue, stack/burst, tap / hold / drag-aim firing, projectiles, KO + respawn shield); effects `boomerang`, `knockback`, `homing_poison`, `steal` as one function + test each; `snapshot` 20/s, `me` on change ≤ 10/s. Full 120 s round with 2 bots runs in a unit test. 93 tests. | _(human: review in Air, quote line comments here)_ | _(add)_ |
| Dec 5, 15:16 | T4 | Claude (Sonnet) subagent started by the lead (Fable 5.2), worktree `../sb-T4`, branch `feat/T4-phone-controller` | Full phone controller in `apps/controller`: floating joystick, draw pad (max strokes + auto-submit from `event.json`), FIRE tap / drag-to-aim with nub, screens for name, pick, vote, queue + practice, results + tip, rotate overlay; token resume; no zoom / pull-to-refresh. Checked in headless Edge against the real server + bots, not on real phones. | Lead review sent two findings back: FIRE got `disabled` mid-press (`main.ts:223`, release could be lost) → fixed with a class; an aborted press fired a stray shot (`firebutton.ts:39`) → fixed for STACK, the agent showed the lead's proposed delay could not work because the server fires on every `fireUp`. Merged 15:30. _(human: add line comments / screenshot)_ | _(add)_ |
| Dec 5, 15:16 | T2 | Claude (Opus) subagent started by the lead (Fable 5.2), worktree `../sb-T2`, branch `feat/T2-recognizer` | $Q point-cloud recognizer in `packages/shared/src/recognizer` (API from the lead notes, same-character cap, fizzle, stroke-count penalty, dots keep points), 5 synthetic starter templates per shape, zod schema + `loadTemplates`, `checkDrawing` for tiny drawings, dev-only `/calibrate` page + save API. ~0.4 ms per call. 68 new tests. | Lead review: API and dev-only mount OK; open points: templates are synthetic (record real ones at `/calibrate`), tuning numbers live in code (`recognizer/index.ts:61`). Merged 15:30; the lead then swapped the server scorer to the recognizer (`scorer.ts`, `index.ts`) and wired the phone's local score. _(human: add line comments / screenshot)_ | _(add)_ |
| Dec 5, 15:00 | T2 | Junie Lite, worktree `../sb-T2-junie`, branch `feat/T2-recognizer-junie` | | | |
| Dec 5, 15:16 | T5 | Claude (Opus) subagent started by the lead (Fable 5.2), worktree `../sb-T5`, branch `feat/T5-godot-screen` | Godot 4.7 big screen as a pure renderer: `Net` autoload (WebSocketPeer, backoff, ping/pong), `protocol.gd` with all event names, fixed 40° camera, arena + obstacles from `event.json`, placeholder characters, 100 ms snapshot interpolation, neon glyph meshes (overhead `xN` + projectiles), fx pops, dashed aim line, HUD (timer, scoreboard, QR), attract / vote / pick / results / tip screens. Ran in Godot 4.7.2 against the live server + bots, reconnect checked. | Lead ran it against `main` + bots and checked a screenshot. Human tested from the Godot editor: works, but **the neon look is rejected** (wanted: low-poly, nature-like arena with an Air theme); restyle is a separate task once a reference image exists. Open: KO count is tallied on the screen (`hud.gd:195`), two protocol proposals (kos/score in snapshot, arena/aim in `config`). Merged after the human said to go on with the plan. _(human: add screenshot)_ | _(add)_ |
| Dec 5, 16:10 | T8 | Claude (Fable 5.2), worktree `../sb-T8`, branch `feat/T8-modes` | Mode rules in `game/modes.ts` (Deathmatch, Merge Conflict, Production Bug with lives / reigns / Hall of Fame, Bug Swarm with server-driven bugs); teams, body scale and npc fighters in the world; vote between startable modes; queue priority and refresh; clock polled 5x per tick (20.00 snapshots/s measured, was 16.2 on Windows). 18 new tests. | Human approved four optional protocol additions (`players[].team`, `players[].scale`, `snapshot.enemies`, `roundEnd.teams` + `ranking[].team`) before the merge. Lead's own calls, to review: Bug has 3 lives, Bug Swarm runs to the timer. _(human: add screenshot)_ | _(add)_ |
| Dec 5, 16:10 | T12 | Claude (Sonnet) subagent started by the lead, worktree `../sb-T12`, branch `feat/T12-bots` | `scripts/bots.ts`: N typed headless phones (vote, pick, move, draw noisy templates, tap / aimed fire, practice draws in the queue) with a load report every 5 s; pure helpers + tests in `scripts/bots/`; replaces `dev-bots.mjs`. 30 bots for 60 s: no disconnects, snapshots 0.7-1.3 kB. | **Found a real server problem:** 16.2 snapshots/s instead of 20 on Windows (`setInterval(50)` fires every ~62 ms). The lead fixed it in T8 (`bind.ts` polls the clock 5x per tick; measured 20.00/s). Merged after lead review. _(human: add screenshot)_ | _(add)_ |
| Dec 5, 16:40 | T16 | Claude (Sonnet) subagent started by the lead, worktree `../sb-T16`, branch `feat/T16-android` | Capacitor 8 Android wrapper in `apps/controller/android` (landscape, immersive, keep-awake natively; QR scan or typed IP on first screen; haptics), PWA manifest + icons + iOS hint, `/app.apk` served by the server, `pnpm android:build`. Debug APK built on this machine (26 MB). | Lead review + merge. New dependencies: `@capacitor/core`, `android`, `cli`, `haptics`, `@capacitor-mlkit/barcode-scanning`. **Not tested on any phone**; release signing not set up. _(human: test on Android + iPhone, add screenshot)_ | _(add)_ |
| Dec 5, 17:00 | T6 | Claude (Opus) subagent started by the lead, worktree `../sb-T6`, branch `feat/T6-characters` | All eight characters enabled. New effects, one file + test each: `hook`, `mini_gopher`, `chain`, `shotgun`, `wall`, `blind_cone`, `heal`, `boomerang_shield`, `reflect`, `trap`; `onFire` hook for attacks without a projectile; `snapshot.traps` filled; full-round simulation with all 16 shapes. Also fixed: a dropped socket fired a shot (`World.fireUp`). | Lead review + merge. To review by a human: Grip's wall also blocks movement (design only says projectiles); `safe_call.pullM` added. Proposed, not made: `rot`/`lengthM` on `snapshot.traps`, an fx for casts without a projectile. _(human: add screenshot)_ | _(add)_ |
| Dec 5, 17:00 | Screen: modes | Claude (Opus) subagent started by the lead, worktree `../sb-scr2`, branch `feat/screen-modes` | Big screen renders the T8 modes: swarm bugs (`enemy_view.gd`, interpolated like players), the 2x Bug (`set_size`), team-grouped scoreboard with the mode name, vote screen with live counts, team / Bug / swarm result headlines. Only `apps/screen` changed. Checked by the agent in screenshots against its own server with bots. | Lead review + merge. Proposed, not made: `voteStart` to screens (or only offered modes in `lobby.votes`), wave number, live KOs/score, Bug lives left. Known: aim indicator not scaled on the Bug. _(human: add screenshot)_ | _(add)_ |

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

### Feel + one-click start (Dec 5, ~18:30)

- **Built:** (1) one description of every attack's reach: a validated `geometry` block in `data/attacks.json`, typed
  in `packages/shared` (`attackGeometry.ts`), read by the server simulation and by the Godot aim indicator, which now
  draws the next attack at its real range, hit width and cone angle. (2) FIRE on the phone as an explicit state machine
  (`fireGesture.ts`) and buffered shots on the server. (3) Longer, wider attacks (ranges 8-12 m → 12-16 m) and tap
  auto-aim all around. (4) The Godot screen owns the server (`ServerHost` autoload, `--exit-with-screen`), plus
  `start.bat` / `start.command`, the LAN address list and hotspot notes in the README.
- **How:** one agent, Claude (Fable 5.2), no subagents (the human asked for that), branch `feat/attack-shape` in the
  main checkout, four commits, one per step. The old FIRE code was first replayed with scripted thumb gestures to
  write down what was wrong: a tap sliding 21 px fired an aimed shot in a random direction; a fast flick lost its aim;
  the thumb rolling on lift bent the shot by ~30°; a press before `me` arrived was dropped; three quick taps fired one
  shot. Each became a test.
- **Key decisions:** fans, homing and the boomerang's return are flown by the world from the geometry, so an effect
  can no longer disagree with the data (removed: `mini_gopher`, `steer`, the `onTick` / `onExpire` hooks); a shot now
  stops exactly at its range (it overshot by up to one tick, 1 m at 20 m/s); two tests guard the drift: every attack
  is fired at probes just inside and outside the drawn shape, and the real Godot `AimIndicator` is measured headless
  against the same numbers; the server is bundled to one file with esbuild (already in the lockfile through tsx) so
  Godot starts `node` directly and has one process to stop.
- **Checked by the agent:** 324 tests; four rounds with the Godot screen, its own server and 8 bots + a probe phone
  (all eight characters, 525 hits, tap → shot in the next snapshot: 32 ms median); the four start/stop cases on
  Windows (start, quit, hard kill → server gone after 11 s, reuse of `pnpm dev`); `start.bat` end to end.
- **Not checked:** FIRE with a real thumb (no Chrome on this machine for touch emulation, no phone); `start.command`
  on a Mac; boost attacks in live play (nothing gives a boost until pickups, T7).
- **Open for the human:** proposed, not made: `shape` on `snapshot.players[].loaded[]`, so a screen that connects
  mid-round knows the next attack (today it learns it from `glyph`, sent once; until then it draws no indicator);
  PROTOCOL.md wording for the firing rules (buffered shots, `tapMs`) is not updated. Godot export presets are not
  done (no export templates installed). Persistence (T9) does not exist yet, so "save state on exit" is only the
  shutdown path it will hook into.
- **Human reviewed / changed:** _(add)_

## Agent comparison: T2 recognizer

| | Claude | Junie Lite / Codex |
|-|--------|--------------------|
| Tests passed | | |
| Accuracy on our templates | | |
| ms per call | | |
| Code quality notes | | |
| **Picked** | | |
