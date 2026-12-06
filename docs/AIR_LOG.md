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
| Dec 5, 17:53 | Kodee model | Claude (Opus 5.5), Air chat in the main checkout | Kodee character modelled in Blender from a build script. | Committed later with the items work (`3bb1d72`). _(human: add screenshot)_ | _(add)_ |
| Dec 5, 19:18 | Playtest tuning | Claude (Opus 5.5), Air chat, branch `feat/playtest-tuning` | Phone: drawing pad full stage height next to FIRE, score curve `scoring.ease` (0.7) lifts rough blind drawings, aim sent every 25 ms. Server: Ferris `&` became Borrow Bomb (slow throw, explodes where it stops, 20-30 dmg in 2.2 m; new `onEnd` hook + `explode` effect), x3 shots per drawing, auto-aim and homing ignore enemies behind obstacles, snake homing only sees a 100° view. Godot rebuilds the server when the build is older than the code and the server exits with the screen (`--parent-pid`). | Every change came from the human's playtest: draw without looking at the screen, `&` too weak, server not starting with the game, snake shooting through walls, aim lag. Human asked for commit, merge into `main` (`5ad5d10`, 20:27) and deleting the branch. _(human: add line comments)_ | _(add)_ |
| Dec 5, 20:30 | Items + Bug Swarm scaling | Claude (Fable 5.2), Air chat in the main checkout | 11 stacking items in `data/items.json` (human's list and numbers: knife +10% dmg, shield +7% resist, apple +15% HP, heal orbs...); per-player drop counter (an item after 5-7 bug kills flies to that player), drop rate slows as waves grow (`drops.spawnScaling`); bugs +15% HP and +7% dmg per minute, each 10-20% faster or slower. 349 tests, a headless round with 3 bots + Godot. | Committed at 22:56 in `3bb1d72`. Not seen on a real phone. _(human: add screenshot)_ | _(add)_ |
| Dec 5, 20:47 | Terrain models | Claude (Fable 5.2) lead + **16 Opus 5.5 subagents** (one per model variant), Air chat | Rocks (also big 3x3, 4x3, 5x4), trees, bushes, hills and walls built by Blender scripts, placed in the Godot arena as cover, edge stones from the same set. Screenshot of the arena after every step. | Human reviewed the first rock and tree before the rest ("tree a bit softer", different heights), asked for variants, moved the work from C: to D: (disk full), stopped idle agents because the PC slowed down, and asked for trees as cover. Committed in `3bb1d72`. _(human: add screenshot)_ | _(add)_ |
| Dec 5, 22:32 | Bug Swarm endless | Claude (Fable 5.2), Air chat | No timer: the round ends when every player is down at the same moment; respawn 15 s, +15% per full minute. | Agent flagged tests that failed because another agent changed the map in `data/event.json` meanwhile (a new hill on the test lane). Committed in `3bb1d72`. | _(add)_ |
| Dec 5, 22:54 | Merge remote into `main` | Claude (Fable 5.2), Air chat | Committed items, modes, terrain and Kodee (`3bb1d72`), merged `origin/main` (laser, slash, Air character, nature style; conflicts in `types.ts`, `world.ts`, `PROTOCOL.md`, both sides kept) and `feat/character-rigs` (`2eee72a`). | Human asked to merge everything from the remote. | |
| Dec 5, 23:06 | Idea `\|\|` + snake bounce | Claude (Fable 5.2), Air chat | Idea's laser is drawn as `\|\|` (shape id stays `bang`, so no protocol change); Py's snake lives 5 s and bounces from target to target, at most 5 times. 382 tests. | Landed in `957ffc8`. Open: synthetic `\|\|` templates (record real ones at `/calibrate`), APK rebuild. | _(add)_ |
| Dec 5, 23:10 | Lobby + character select | Claude (Fable 5.2), Air chat | No auto-start: phone lobby grid of fighters on pedestals (stylized name, two-word description, "Taken"), READY / Change fighter; big-screen lobby with each player's live 3D fighter that cheers when ready; Esc → START GAME, then the mode vote, then the round; results wait for Play again. 397 tests. | Human designed the flow in two messages. Committed unfinished as `957ffc8` (00:13). Later replaced in part by the lobby countdown (Lazar, `041eac3`). _(human: add screenshot)_ | _(add)_ |
| Dec 5, 23:48 | Playground | Claude (Fable 5.2), Air chat, parallel to other agents | 🧪 panel on the phone: switch fighter, restart in another mode, spawn bugs, heal / boost / exit. Server checked live with a fake phone and screen. | Human asked three times why the server did not start with the game. Went into `957ffc8`, then became the dev sandbox. | |
| Dec 6, 00:07 | Developer mode | Claude (Opus 5.5) chat first, then the same prompt to Claude (Fable 5.2), Air, worktree `D:\JetBrains-devmode`, branch `feat/dev-mode` | `DEV_MODE` switch (on by default), round D button on the phone, sandbox with 3 practice dummies that come back after a KO, no two players on the same fighter (`c0c7054`). | Human tested on the branch. Leftover folder `D:\JetBrains-devmode` could not be deleted. | _(add)_ |
| Dec 5, 23:54 | Map border models | Claude (Opus 5.5), Air chat | 20 Blender models: maze cliffs and edge mountains for three sides, shore and water for the bottom edge; camera pitch tried at 75°. | Human: remove the rounded bits on top and the thin strips over the cliffs, add a shore. Committed at 02:05 (`dcb2123`) from a desktop session. _(human: add screenshot)_ | _(add)_ |
| Dec 6, 00:28 | Phone control sprites + merge | Claude (Opus 5.5), Air chat, branch `feat/phone-sprites` | Kenney Mobile Controls on the phone: joystick pad, FIRE grey when empty and red when loaded, draw pad as a 9-slice frame (`cdb03ba`). Then merged dev mode, phone sprites and `origin/main` into `main` (`83a3fb8`, one conflict in `main.gd`, both lines kept). | Human: "make a new branch, don't touch mine", then "merge everything into main, the agents are waiting". The old UI on the phone was a cached `index.html` (fixed in `1e57e31`). | _(add)_ |
| Dec 5, 22:19 | Character rigs | Claude (Opus 5.5), teammate Lazar Bisenic, tool not recorded on this machine | KayKit Mage rig + shared animation library, 7 Meshy characters rigged on it with 32 clips each, Blender scripts (`14dea75`). | _(teammate: add)_ | _(add)_ |
| Dec 5, 22:32 | Lasers, slash, character Air, nature style | Claude (Opus 5.5), teammate DunJik005, tool not recorded on this machine | Idea eye lasers, Gopher slash, new character Air (`@` tornado, `∞` bigger pulling tornado), recognizer templates for how people really draw (`f62ba7e`); nature style for every attack (`e30380d`). | _(teammate: add)_ | _(add)_ |
| Dec 6, 00:44 | Screen sound | Claude (Opus 5.5), teammate DunJik005, tool not recorded on this machine | `sound_layer.gd` listens to fx and snapshots: 43 clips for attacks, hits, footsteps, bugs, round start / end (`f0653a1`); later hold-to-fire laser and tornado, footsteps, heat-ray, louder attacks (`57e28a9`, `094c148`, `92c1677`). | _(teammate: add)_ | _(add)_ |
| Dec 6, 02:15 | Recognizer decoys | Claude (Opus 5.5), teammate DunJik005, tool not recorded on this machine | Look-alike drawings (mirrored λ, X, straight line for `~`, `( )` for `{ }`, `[` for Σ) now fizzle; steadier `<-` (`94ed014`). | Came from playtest reports. _(teammate: add)_ | _(add)_ |
| Dec 6, 04:16 | Screen look + lobby countdown | Claude (Opus 5.5), teammate Lazar Bisenic, tool not recorded on this machine | Moving sun, toon grass, forest, cartoon water, outlines, faster render (`b859972`); lobby auto-start countdown, BEGIN MATCH, pedestal line-up, new fonts (`041eac3`, merged in `62da0b3`). | _(teammate: add)_ | _(add)_ |
| Dec 6, 00:53 | Polish on this laptop after Air | Claude (Fable 5.2, Opus 5.5 for the first fix) in the **Claude Code desktop app, not Air** | Phones no longer load an old controller after a rebuild (`1e57e31`); short `\|\|` bars score (`f3fa74a`); wider cliff arena in a hollow with beach, sea, grass, water and wind (`10209aa`, `dcb2123`); bomb explosions and Borrow Bomb -30% (`a91fa2c`, `89a9b8c`); sword-slash crescent (`c0e6af2`); new laser (`28a16de`); Grip ground slam with knock-up (`2a7aa82`); Storm chain lightning + new tornado (`a4fbdab`, `a6d2084`); Py snake as a summon with its own HP (`bbdd68a`, adds `snapshot.summons`); QR is a public Cloudflare link that works from any network (`2f7bfa0`). | Every task came from the human playing (crash on death, tornado colour, "only my phone gets in"). Protocol additions `chain` fx and `snapshot.summons` approved by the human. Not tried on mobile data with a real phone. | _(add)_ |
| Dec 6, 06:05 | Work in progress | Claude (Fable 5.2) in the Claude Code desktop app, not Air | HUD cleanup (kill count with a skull in the middle, name arrow over fighters, QR hidden in the round); new Meshy bug models, game renamed to "jetpit", music, hit impact effects, only Deathmatch and Bug Swarm kept. | **Not committed** at the time of this entry. | |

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
- **Open:** Godot export presets are not done (no export templates installed). Persistence (T9) does not exist yet,
  so "save state on exit" is only the shutdown path it will hook into.
- **Human reviewed / changed:** approved two protocol changes after the READY message: `shape` on
  `snapshot.players[].loaded[]` (a screen that connects mid-round now knows the next attack) and the new wording of
  the firing rules in PROTOCOL.md. Then asked for the merge into `main` and the push. _(add: phone test notes)_

### JetPit: new bugs, 7 characters, 2 modes, music, hit effects (Dec 6, ~07:30)

- **Built:** the game is renamed **JetPit** everywhere (app id `dev.jetpit.controller`, `jetpit.apk`, window and
  page titles, docs). Bug Swarm has three new bugs from Meshy models: the tick walks up and bites, the mosquito
  flies and spits, the titan charges (30 % chance of a second charge). Only ticks for the first 30 s, then
  mosquitoes, then titans; count, HP and damage grow with time (`data/modes.json`). All motion is procedural
  (`bug_rig.gd`); a dead bug breaks into thousands of tiny black shards (`bug_crumble.gdshader`). Gopher and Py
  (the two characters without a custom model) are removed with their attacks, effects, shapes, portraits and
  sounds: 7 characters, 14 shapes. Production Bug and Merge Conflict are scrapped: 2 modes, Deathmatch and Bug
  Swarm. The screen plays music (three tracks, -12 dB in the lobby, -22 dB in a round) and shows an impact effect
  when a player is hit (`impact_view.gd`, `impact_star.gdshader`).
- **How:** one long session in the main checkout, lead Claude (Fable 5.2). Two Claude (Opus, medium effort)
  subagents did the mechanical parts: the shared recognizer data and tests after the four shapes went away, and
  the removal of the two modes. The lead did the bug models (the titan symmetrized, exported to glb), the
  server AI and spawn schedule, the Godot rigs and shaders, the character removal in the server and screen, the
  music, the impact effect and the rename.
- **Key decisions:** the generic server primitives stay even though their only users are gone (homing, bounces,
  poison, wall traps, teams, fighter `scale`) and are tested on synthetic data (`seekerData`); music lives in
  `assets/music`, outside the sound manifest check, and its levels are data (`sounds.json` → `music`); a shard is
  one triangle, bisected on its longest edge until it is small, so nothing reads as a sliver.
- **Protocol (asked for by the human, confirmed by the human on Dec 6):** added `enemies[].kind` / `act` and projectile kind
  `spit`; removed `summons`, `snake_trap`, `spot` geometry, the ids `gopher`, `py`, `chan`, `go`, `tilde`, `at`,
  `production_bug`, `merge_conflict` and the champion fields.
- **Checked by the agent:** `pnpm typecheck`, 412 tests; a Bug Swarm round and a Deathmatch round on the Godot
  screen with bots (144 FPS, screenshots); music levels measured headless; the Android APK builds under the new
  name.
- **Not checked:** real phones; the music by ear in the hall; balance of the bugs (numbers are estimates). One
  recognizer test limit was loosened from 0.06 to 0.065 (the synthetic samples shift with the shape list).
- **Human reviewed / changed:** asked for tiny black bits instead of grey smoke on bug death. _(add: play notes)_

### Playtest, content and arena (Dec 5 18:30 → Dec 6 ~06:00)

- **Built:** playtest tuning (easier blind drawing, Borrow Bomb, server synced with the Godot screen), items and Bug
  Swarm scaling, endless Bug Swarm, lobby with character select, dev mode with a practice sandbox, Kenney phone controls,
  terrain and border models from Blender, a cliff arena with beach and sea, sound, lasers / slash / tornado / chain
  lightning / ground slam, Py's snake as a summon, and a public join link so phones get in from any network.
- **How:** on this laptop 13 Air chats (WebStorm, Claude agent) from 19:18 to 01:36, mostly Fable 5.2, some Opus 5.5;
  one chat ran 16 Opus subagents in parallel for Blender models (the human stopped idle ones because the PC slowed
  down). Several chats ran at the same time on the same checkout, so agents saw each other's edits (a changed map broke
  one agent's tests). From ~00:50 the work on this laptop moved to the Claude Code desktop app (Fable 5.2), outside Air.
  Teammates committed rigs, sound, recognizer decoys, the screen look and the lobby countdown with Claude Opus 5.5; which
  tool they used is not recorded on this machine.
- **Key decisions:** shapes keep their ids when the drawing changes (Idea `||` is still `bang`) to avoid protocol
  changes; unfinished work in the main checkout was committed as one WIP snapshot (`957ffc8`) before merging branches;
  the QR now carries a Cloudflare quick-tunnel address and falls back to the LAN address.
- **Human reviewed / changed:** every task came from a playtest note or a request by the human; the human approved the
  `chain` fx and `snapshot.summons` protocol additions. _(add: line comments from the Air review, screenshots)_
- **Open:** public link not tried on mobile data with a real phone; synthetic `||` templates; APK rebuild; the HUD,
  "jetpit" rename, music, impact effects and the cut to two modes were not committed when this entry was written.

## Agent comparison: T2 recognizer

| | Claude | Junie Lite / Codex |
|-|--------|--------------------|
| Tests passed | | |
| Accuracy on our templates | | |
| ms per call | | |
| Code quality notes | | |
| **Picked** | | |
