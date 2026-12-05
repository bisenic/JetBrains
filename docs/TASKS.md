# Agent task cards

Each card = one Air session = one git worktree/branch (`feat/<id>-<slug>`).
Paste the **Prompt** into the agent. Before finishing, every agent must run `pnpm typecheck && pnpm test`.
A human reviews the diff in the IDE, comments on lines, and merges to `main`. Then add a line to `docs/AIR_LOG.md`.

Legend: **Owner** A = lead (Max/Fable), B = screen/3D, C = phone/content · **Model** = recommended (minimum is Opus at medium effort; never Sonnet, Haiku or Junie Lite).

---

## Phase 0: foundation

### T0: Monorepo scaffold · Owner A · Model Fable 5.2
**Prompt:**
> Read `AGENTS.md`, `docs/GAME_DESIGN.md` and `docs/PROTOCOL.md`. Create a pnpm-workspaces TypeScript monorepo
> with this layout: `packages/shared`, `apps/server` (Node 22, Express + `ws` on the same port, path `/ws`,
> JSON envelope `{t, d}` per PROTOCOL.md), `apps/controller` and `apps/admin` (Vite apps), and an empty
> **Godot 4** project in `apps/screen` (do not touch it beyond creating `project.godot` + a placeholder main scene).
> In `packages/shared`, add a tiny typed WebSocket client (`connect(role)`, auto-reconnect with backoff, `on(event)`,
> `send(event, data)`, ping/pong) that the controller and admin use.
> Root scripts: `pnpm dev` (server + Vite dev servers with a proxy to the server), `pnpm build`, `pnpm start`
> (build + serve the controller and admin from one port), `pnpm typecheck`, `pnpm test` (Vitest).
> The server prints the LAN URL and an ASCII QR code on start. The controller "hello" page connects and shows
> `connected`. Also add `scripts/ws-echo-screen.ts`, a fake screen client that logs every message (used to
> test until Godot is ready). TS strict everywhere. Keep dependencies minimal.

**Done when:** `pnpm i && pnpm dev` works. A phone on the same Wi‑Fi opens the controller and the fake screen logs it.

### T1: Shared contract + data · Owner A · Model Fable 5.2 (human reviews line by line!)
**Prompt:**
> Implement `packages/shared` exactly per `docs/PROTOCOL.md`: all types, event name constants,
> typed event maps (phone→server, server→phone, server→screen, admin) for the `{t, d}` WebSocket envelope.
> Create `data/characters.json` and `data/attacks.json` from `docs/GAME_DESIGN.md` §4–§6 (every character,
> base + boost shape, kind stack/burst, charges, intervalMs, dmg min/max, tier, speed, range, effect id + params),
> `data/pickups.json` (§7), `data/modes.json` (§10), `data/event.json` (event name, difficulty, round length,
> enabled modes/characters, prizes, admin PIN), `data/tips.json` (one tip per character/pickup, Win + Mac shortcut).
> Add zod (or hand-written) validation and typed loaders. Add glyph helpers: normalize strokes to their
> bounding box, resample to N points, quantize to uint8, and the inverse.

**Done when:** loaders are unit-tested, and a bad JSON fails loudly on server start.

---

## Phase 1: MVP (parallel)

### T2: Shape recognizer + calibration · Owner C · **run in TWO agents and compare** (Claude vs Junie Lite/Codex)
**Prompt:**
> In `packages/shared/src/recognizer/` implement the $Q point-cloud recognizer (multistroke; translation + scale
> invariant, NOT rotation invariant). API: `score(glyph, targetShape, characterShapes, difficulty) → { score: 0..100, fizzle }`
> per `docs/GAME_DESIGN.md` §4 and §8: lerp damage thresholds, fizzle below 40, cap at 50 if closer to another
> shape of the same character, reject tiny drawings / >3 strokes / too few points.
> Templates load from `data/templates/<shape>.json` (multiple samples per shape).
> Add a `/calibrate` page (in the controller app, dev only): pick a shape, draw it, save the sample via a server
> endpoint into `data/templates/`, and show the live score against the existing templates.
> Vitest: synthetic templates, translated and scaled copies must score > 90, other shapes < 50, and runtime < 2 ms per call.

**Done when:** tests pass, and the human picks the better of the two implementations and writes why in AIR_LOG.

**Notes from the lead (Dec 5, after T0/T1/T3 merged):**
- Export exactly this from `packages/shared/src/recognizer/index.ts` (the server and the controller code against it):
  ```ts
  export type TemplateSet = Partial<Record<ShapeId, Glyph[]>>;
  export interface ScoreOptions { fizzleBelow: number; otherShapeCap: number }
  export interface ScoreResult { score: number; fizzle: boolean }   // score 0..100
  export interface Recognizer {
    score(glyph: Glyph, targetShape: ShapeId, characterShapes: readonly ShapeId[], options: ScoreOptions): ScoreResult;
  }
  export function createRecognizer(templates: TemplateSet): Recognizer;
  ```
- The wire glyph is already normalized, so "bounding box < 15% of the canvas" is a separate exported helper the
  phone calls on raw strokes before `encodeGlyph`. Numbers come from `data/event.json` (`scoring`, `drawing`).
- Templates: `data/templates/<shape>.json` = `{ "shape": ShapeId, "samples": Glyph[] }`, zod schema in
  `@sb/shared/data`, Node loader in `@sb/shared/node`. Commit a few starter samples per shape.
- `/calibrate` is a **separate Vite entry** (`apps/controller/calibrate.html` + `src/calibrate.ts`); the save endpoint is
  a **new file** `apps/server/src/calibrate.ts` registered with one line in `app.ts`. Touch nothing else in
  `apps/server` or `apps/controller`. The Junie/Codex run does the recognizer + tests only (no page, no endpoint).
- **Done (Dec 5):** the server re-scores with the recognizer (`recognizerScorer` in `apps/server/src/scorer.ts`, wired in
  `index.ts`, which refuses to start if an enabled character's shape has no templates). `trustPhoneScorer` is tests only.

### T3: Server core · Owner A · Model Fable 5.2
**Prompt:**
> Implement the authoritative game server in `apps/server` per `docs/PROTOCOL.md` and `docs/GAME_DESIGN.md`.
> Phases: attract → vote → pick → playing → results → tip → loop. Join with a resume token, a unique colour
> per player, an offer of 3 random untaken characters, and auto-pick after 10 s. A 20 Hz fixed-step simulation:
> movement on a circular arena with a few obstacles, a loaded-attack FIFO queue (stack vs burst, maxLoaded),
> `draw` → re-score with the shared recognizer → `drawResult` + `glyph` to the screen, `fireDown`/`aim`/`fireUp` with
> tap = auto-attack (soft auto-aim, nearest enemy within a 60° cone), drag = aimed shot in the `angle` sent with `fireUp`,
> tap-and-hold = burst auto-fire at `intervalMs`, an aimed burst fires its whole clip in the locked direction,
> `aim` stored per player (expires after `aimTimeoutMs`) and exposed in `snapshot`, projectiles with speed/range,
> collisions, damage, KO + 3 s respawn, a 120 s round timer, `snapshot` 20/s to the screen, `me` on change to the phone.
> Implement Deathmatch only, and only the effects of Kodee (boomerang return + pull), Leo (knockback), Py (homing +
> poison) and Ferris (borrow/steal + slow). Keep each effect as a small function in `effects/` registered by effect id.

**Done when:** a Vitest simulation test runs 2 bots through a round. Manual: 2 phones + screen play a round.

### T4: Phone controller · Owner C · Model Opus
**Prompt:**
> Implement `apps/controller` per `docs/GAME_DESIGN.md` §3 and `docs/PROTOCOL.md`. Landscape layout: left joystick
> (pointer events, multitouch safe), centre drawing canvas (draw anywhere, faint hint of the current target shape in
> the middle, max 3 strokes, auto-submit 350 ms after the last stroke, clear + show the score popup), right FIRE
> button (grey when empty, `xN` for stack, an ammo strip for burst). FIRE has two modes: a tap = `fireDown` +
> `fireUp` (auto-attack), a drag past `aimDeadZonePx` = send `aim { angle }` ≤ 20/s and `fireUp { angle }` on release
> (drag up = top of the big screen; dragging back into the dead zone cancels aim mode). Only a small nub follows the
> thumb inside the button, with no big indicator on the phone. Also the screens for
> name entry, character pick (3 cards), mode vote, queue + practice mode, round results + tip, and a "rotate your phone"
> overlay. Persist the token in localStorage and auto-reconnect. Disable pinch zoom, double-tap zoom and pull-to-refresh.
> Send input ≤ 20/s (fire-and-forget). Must work in iOS Safari and Android Chrome.

**Done when:** tested on a real iPhone and a real Android phone. The token survives a locked screen and a reload.

**Notes from the lead (Dec 5, after T0/T1/T3 merged):**
- Branch `feat/T4-phone-controller`, worktree `../sb-T4`. The current `apps/controller` is only a hello page: replace it.
  Do not touch `calibrate.html` / `src/calibrate.ts` if T2 has added them.
- Use `connect<ServerToPhone, PhoneToServer>('phone')` from `@sb/shared` (reconnect, ping/pong built in), the `Ev`
  constants for event names, and `encodeGlyph(strokes)` from `@sb/shared` to build the `draw` payload. After every
  `connected` status, resend `join { name, token }` (token in localStorage key `sb.token`).
- **Axes are in PROTOCOL.md ("Axes and the fixed screen mapping"):** `input.y` is positive **down**; a FIRE drag
  `(dx, dy)` is `angle = atan2(dy, dx)`.
- The server is real (T3). Flow a phone sees: `welcome` → `phase` → (`voteStart`) → `offer` → send `pickCharacter` →
  `phase: playing` → `me` on change → `drawResult` after each `draw` → `roundEnd` → `phase: results` → `tip` → loop.
  A player who cannot get in receives `queue`. `fireDown` / `fireUp` may be sent with `{}`.
- Game data for the UI (character names and colours, each shape's `symbol` for the hint, `fire.aimDeadZonePx`,
  `fire.holdMs`, `drawing.autoSubmitMs`, `drawing.maxStrokes`): import the JSON from `data/` through Vite and type
  it with the types from `@sb/shared` (`Character`, `Attack`, `EventConfig`). Do not import `@sb/shared/data` or
  `@sb/shared/node` in the phone bundle (zod, Node APIs).
- **Recognizer:** if `packages/shared/src/recognizer` exists (T2 merged), use `createRecognizer(templates).score(...)`
  for the instant local score. If not, send a placeholder `localScore` and leave one clearly marked function to swap:
  the server currently trusts `localScore`, so the game is playable either way.
- Testing: `pnpm dev`, phone on the same Wi-Fi at the printed URL. Only Kodee, Leo, Py and Ferris are enabled, and
  Deathmatch needs 2 players: for a one-phone test set `minPlayers` to 1 in `data/modes.json` (do not commit that).
  `pnpm screen:echo` shows what the big screen receives, and `pnpm bots -- --count 2` adds two bot opponents.

### T5: Big screen MVP (Godot 4) · Owner B · Model Opus
**Prompt:**
> Implement the Godot 4 project in `apps/screen` (GDScript) per `docs/GAME_DESIGN.md` §9–§11 and `docs/PROTOCOL.md`.
> It is a pure renderer: no game logic. A `Net` autoload with `WebSocketPeer` connects to `ws://<host>/ws?role=screen`
> (host from `screen_config.json` next to the executable, default `127.0.0.1:3000`), auto-reconnects with backoff,
> answers ping, and emits Godot signals per event. A `protocol.gd` autoload holds event names.
> A fixed Camera3D at ~40° looking down (Brawl Stars style) framing the whole arena, with a slight zoom to fit the
> players. The arena is a floor and obstacles in JetBrains gradient colours, with WorldEnvironment glow enabled.
> Placeholder characters: a capsule + a sphere head in the player colour, a ring under the feet, a Label3D name tag.
> Snapshot interpolation (render 100 ms behind). Glyphs: on a `glyph` event, build a glowing neon line mesh
> (ImmediateMesh or a thin tube, emissive in the player colour) from the strokes. While loaded it floats above the
> owner's head with `xN`; projectiles render their glyph flying, facing their direction. `fx` events: floating
> damage numbers, `Syntax error!` (red) and `0 warnings!` (green) pops.
> **Aim indicator:** when a snapshot player has `aim`, draw one thin dashed line from the feet in the player colour
> (~3 m, ~30% opacity, 100 ms fade; two faint edge ticks for cone attacks). It must stay subtle because all players
> see all indicators; values come from `data/event.json`.
> HUD: timer, scoreboard, and a big join QR + URL in the corner (QR as an image served by the server at
> `/qr.png`). Lobby / vote / pick / results screens readable from 10 m (huge text). Fullscreen by default, F11 toggles.

**Done when:** it runs at 60 fps on the booth laptop with 6 players + 30 projectiles, and it reconnects by itself after a server restart.

**Notes from the lead (Dec 5, after T0/T1/T3 merged):**
- Branch `feat/T5-godot-screen`, worktree `../sb-T5`, Godot 4.7, stay inside `apps/screen`.
- Exact payload shapes: `packages/shared/src/protocol.ts` (`ServerToScreen`, `Snapshot`, `FxPayload`); event names:
  its `Ev` constant. Mirror them in `apps/screen/protocol.gd`, the only place event names live.
- **Axes are in PROTOCOL.md ("Axes and the fixed screen mapping"):** camera on the +z side looking towards −z, +x on
  the right, so the top of the screen is −z. `rot` and `aim` are `atan2(z, x)`.
- Glyph strokes are uint8 pairs `[x0, y0, x1, y1, ...]` in 0..255, y pointing **down**, already scaled uniformly into
  their bounding square (`decodeGlyph` in `packages/shared/src/glyph.ts`).
- The real server now sends everything (T3): on connect `config`, `phase`, `lobby`; during a round `snapshot` 20/s,
  `glyph` once per drawing, `fx` (`hit` with `value`, `ko`, `perfect` and `fizzle` with `text`, `stun`); then
  `roundEnd`. `pickups` and `traps` are always empty until T6/T7. A loaded entry's `glyphId` is its next shot.
- Arena radius, obstacles and the `aim` indicator numbers are in `data/event.json`: read that file, do not hard-code.
- To get a live round without phones: `pnpm dev`, then `pnpm bots -- --count 2` in a second terminal (bots that
  pick, move, draw and fire: `scripts/bots.ts`, T12).

**Visual direction (human, Dec 5, after testing the merged T5):** the neon / glow look is NOT what the team wants.
Target: a small **low-poly arena that looks like nature** (grass, rocks, trees), with a JetBrains Air theme. The restyle of
the arena, obstacles and environment is a separate task in `apps/screen` and waits for a reference image from the human.
Do not add more neon. Open question: whether the drawn glyphs keep glowing in the player colour for readability.

---

## Phase 2: full game

### T6: Remaining characters · Owner A (delegate) · Model Opus
> Implement the effects for Gopher (pull to self; `go` mini-gopher burst), Storm (chain lightning bolts, burst with hold),
> Grip (shotgun cone + knockback; `∅` wall that blocks projectiles), Idea (cone blind → the target's phone greys out FIRE via
> `me.blindedUntil`; `✓` heal), and the boost effects of Kodee (`?.` shield), Ferris (`?` reflect), Leo (`>>>`, wall stun)
> and Py (`@` trap with root). Each effect is one function plus a unit test.

### T7: Pickups · Owner A (delegate) · Model Opus
> Pickups per GAME_DESIGN §7: spawning, pickup on overlap, effects (Refactor → the target shape becomes the boost shape
> for 15 s, Code Completion, Multi-cursor, Ctrl+Z damage undo with a 3 s damage history, Debugger reveal).
> Send `fx: pickup` with the tip text so the screen shows the real shortcut.

### T8: Modes, vote, late join, queue · Owner A · Model Fable 5.2
> The mode framework per GAME_DESIGN §10: a vote of 3 random enabled modes (ties = random), and Production Bug (last
> winner is the Bug: 2× scale, +60% HP, max 3 reigns → Hall of Fame), Merge Conflict (2 teams, colours, friendly fire
> off), Bug Swarm (co-op waves of simple AI bugs, team score). Late join where the mode allows it (2 s spawn shield).
> Otherwise a queue with position + countdown, and practice mode for queued players.

### T9: Persistence + crash recovery · Owner A (delegate) · Model Opus
> Atomic JSON snapshot of players/tokens/leaderboard/stats every 2 s and on round end (`data/runtime/state.json`).
> Restore on boot. An interrupted round goes back to the lobby without losing players. Test: kill -9 mid-round, restart,
> and the phones reconnect into the same identity.

### T10: Admin panel · Owner C · Model Opus
> `apps/admin`: PIN login. Edit `event.json` live (event name, difficulty, round length, enabled modes/characters,
> prizes). Soft reset / hard reset with confirmation. Live stats (players today, rounds, avg accuracy, top 10),
> CSV export. A big friendly UI for non-technical staff.

### T11: One-click start + offline · Owner C · Model Opus
> `start.command` (macOS) and `start.bat` (Windows): check Node, install if needed, build once, start the server, wait
> for it to be ready, then launch the exported Godot screen build (`dist/screen/`) fullscreen. Add the Godot export
> presets (macOS + Windows) and `pnpm screen:export`. Pick the LAN IP of the active interface (prefer a hotspot interface).
> Document the hotspot setup in the README (macOS Internet Sharing / Windows Mobile Hotspot). No internet required at runtime.

### T12: Bots + load test · Owner A (delegate) · Model Opus
> `scripts/bots.ts`: N headless WebSocket clients that join, pick, vote, move randomly, submit template glyphs with noise,
> and fire. Report the server tick time and the snapshot size. Also use the bots for the attract mode demo on the screen.

### T13: Models + animations (Godot) · Owner B · Model Opus
> Import the `.glb` characters into `apps/screen/characters/` (fallback to placeholders if missing). Use one shared
> AnimationTree/AnimationPlayer setup on the common skeleton (idle/run/cast/hit/death/victory, blend 0.15 s), drive the
> animations from the snapshot state and the fx events, and add a player-colour rim/outline shader.

---

## Phase 3: polish

### T14: Glyph → 3D morph + FX · Owner B · Model Opus
> Per GAME_DESIGN §9 step 4: after firing, the neon glyph dissolves into a 3D projectile object for its shape
> (snake, boomerang, crab claw, chevrons, lightning, pellets...) in 0.2 s with particles. Impact effect on hit,
> fade/dissolve at max range, camera shake on big hits, sounds (AudioStreamPlayer3D, GPUParticles3D for the effects).

### T16: Android app + iOS web app · Owner C · Model Opus
> Wrap `apps/controller` with **Capacitor** into an Android app (`apps/controller/android`), with the controller
> bundled inside the APK (a few MB, it uses the system WebView). App-only extras: landscape lock, immersive
> fullscreen, keep screen awake, haptics on hit/fire, and a first screen that **scans the booth QR** (Capacitor
> barcode/ML Kit plugin) or accepts a typed IP. Allow cleartext `ws://`/`http://` to LAN addresses
> (network security config). The server serves the signed release APK at `/app.apk`, and the web controller shows an
> "Android app" button on Android only. For iOS: a PWA manifest + icons + `apple-mobile-web-app-capable`, plus an
> "Add to Home Screen" hint. Document the APK build (`pnpm android:build`) in the README.

**Done when:** the APK installs on a real Android phone, joins via a QR scan, and plays a full round. The iPhone runs the same page from the home screen.

### T15: Booth juice · Owner C · Model Opus
> Tip cards between rounds from `data/tips.json`, the Hall of Fame wall, an attract-mode loop with bots + a giant QR +
> the one-line rule "Scan · Draw code · Smash", and an event name banner.
