# JetPit: Game Design

> Working title. Booth party game for the JetBrains Air hackathon.
> Phones are controllers, one big screen is the stage, a round lasts at most 2 minutes.

## 1. One-line pitch

**Draw code symbols on your phone to cast them as attacks in a 3D arena.** Draw a `λ` and it flies across
the big screen as a boomerang, exactly as you drew it. Draw it sloppily and you get a red
**`Syntax error!`** instead.

## 2. Core loop (what a player does)

1. Scan the QR code on the big screen. No app, no account.
2. Pick 1 of 3 random characters (characters are unique within a match).
3. Vote for a game mode (both modes that can start with the players, 10 s; skipped when only one can).
4. Play a round of at most 120 s: move, draw, fire.
5. Results, plus a 5 s "Did you know?" card with a real JetBrains IDE tip. Then the next round.

## 3. Phone controller (landscape)

```
┌──────────────────────────────────────────────────────────────┐
│  [HP ███████░░]   Kodee        λ x2           ⏱ 1:12         │
│                                                              │
│   ( joystick )     ┌──────── draw area ────────┐   ( FIRE )  │
│      left          │        faint hint: λ      │    right    │
│      thumb         │  draw ANYWHERE in the box │   grey when │
│                    └───────────────────────────┘    empty    │
└──────────────────────────────────────────────────────────────┘
```

- **Left:** virtual joystick (movement). The character faces its movement direction.
- **Center:** empty drawing square. A **faint hint** of the current target shape sits in the middle.
  The shape may be drawn anywhere and at any size inside the square, because recognition normalizes
  position and scale. After each drawing the canvas clears and the score pops up (`87!`).
- **Right:** FIRE button.
  - Grey: nothing loaded.
  - **STACK** attacks show `x3`.
  - **BURST** attacks show an ammo strip (`▶ ▶ ▷`) that empties shot by shot.
  - **Two ways to fire, one button:**
    - **Tap = auto-attack.** Soft auto-aim (see below). STACK fires one charge per tap. BURST fires one shot
      per tap, and **tap-and-hold** (finger down longer than `holdMs` without dragging) auto-fires one shot every
      `intervalMs` with auto-aim while held.
    - **Drag = aimed shot** (Brawl Stars style). Press FIRE and drag past a small dead zone (`aimDeadZonePx`):
      the drag direction is the shot direction. **Release fires** in that direction, with no auto-aim snapping.
      STACK fires one charge. BURST fires the whole remaining clip at `intervalMs` in the locked direction.
      Dragging back into the dead zone returns to auto-aim mode (release = a normal tap-style auto-attack).
    - The drag direction is relative to the **big screen**: drag up = the top of the screen. The phone is
      landscape and the camera is fixed, so no rotation maths is needed.
    - Drag distance does not change range (one number less to think about). Only direction counts.
    - **Feel rules** (numbers in `data/event.json` `fire`): the whole right side of the screen is the FIRE area
      and the drag is measured from where the thumb landed. The dead zone grows with the screen
      (`aimDeadZonePct` of the shorter side, at least `aimDeadZonePx`). A quick tap that slides a little is still
      a tap (`tapMs`). The shot leaves on release with no added delay, in the direction of the drag at its fullest
      (a thumb rolling as it lifts does not bend it). A shot asked for while the attack is cooling down is kept
      for `bufferMs` and fires as soon as it can, so quick taps are never swallowed. The button flashes and the
      phone ticks when a shot is sent.
  - On the phone the FIRE button stays plain: while dragging, a small nub follows the thumb inside the button.
    Nothing big. Players are looking at the TV.
- **Auto-aim (tap):** the shot goes to the nearest enemy the attack can reach inside `autoAimConeDeg` (360 = all around) around the facing direction,
  and straight ahead if there is none. Players look at the phone while drawing, so this must be forgiving.
- **Aim indicator (on the big screen):** everyone sees everyone's indicator, so it must be **subtle**:
  - Only while a player is dragging. It never shows for tap shots.
  - It shows the attack that fires next (the head of the loaded queue) at its **real size**: a faint band in the
    player's colour as long as the attack's real range and as wide as its real hit width, with a thin dashed
    centre line, fading in/out in 100 ms. It is never longer, shorter or narrower than the real shot.
  - Fan and cone attacks (Linter, Storm) also show two faint edge ticks at the real angle, as long as the range.
  - Idea's lasers show their real band (9 m x 0.9 m). Air's tornado is all around Air, so it shows no line.
  - Attacks that do not travel (heal, reflect, wall) show nothing.
  - A thin line also tells opponents which way you will shoot. That is accepted: it is a skill trade-off.
  - If the server stops getting `aim` updates for `aimTimeoutMs`, the indicator disappears.
  - The sizes come from the attack's `geometry` in `data/attacks.json`, the same numbers the server simulates
    with. Only opacity, dashes and the fade time are style and live in `data/event.json` (`aim` block).
- **iOS:** can't lock orientation from a web page, so show a "rotate your phone" overlay. Can't vibrate.
  Audio starts only after a tap. Disable pinch-zoom and pull-to-refresh.

## 4. Drawing rules

- **Every shape takes at most 2 strokes.** (`>>>` is the only exception: it is a boost shape with 3 tiny
  strokes, and you can drop it if it plays badly.)
- **More complex shape = stronger attack.** Each shape has a complexity tier:

| Tier | What | Damage range (per hit, before accuracy) |
|------|------|------------------------------------------|
| T1 | 1 simple stroke (`Σ`, `✓`) | 8 – 14 |
| T2 | 1 complex stroke or 2 simple ones (`λ`, `&`, `{}`, `||`, `@`) | 12 – 20 (lasers and tornadoes: per tick, less) |
| T3 | 2 complex strokes (boost shapes: `?.`, `$`, `∅`, `∞`...) | 16 – 28 |

- **Accuracy 0–100** comes from the shape recognizer (see §8).
  - `< 40` → **fizzle**: nothing is loaded and `Syntax error!` pops over the character on the big screen.
  - `40–100` → damage = `lerp(min, max, (acc − 40) / 60)`.
  - `100` (≥ 95) → `0 warnings!` pop + small bonus (+10% dmg).
- The thresholds are configurable per event (`difficulty: kids | normal | hard`).

## 5. Attack types

| Type | One drawing gives | FIRE button | Example |
|------|-------------------|-------------|---------|
| **STACK** | 1 charge. Draw again to stack up to `maxStack`. | Shows `xN`. One tap = one charge. | `λ x3` |
| **BURST** | N projectiles at once (an ammo clip). | Ammo strip empties per shot. Hold = auto-fire. | `>>` → 2 × `>` |

- **Ammo per drawing (playtest switch):** `event.drawing.ammoMultiplier` multiplies the numbers in the table
  below. At `3` (the current booth setting) one STACK drawing gives 3 charges and holds up to 3× its max,
  and one BURST drawing gives a 3× clip. Set it to `1` for the original, draw-more pacing.
- **Auto-aim and homing never target an enemy behind an obstacle or a placed wall.**
- Loaded attacks form a **FIFO queue** per player, capped at `maxLoaded` per character.
  A boost shape and the base shape can sit in the queue together.
- Every attack does **some damage + one bonus effect**. Each effect must be understandable after seeing it once.

## 6. Characters

All characters are **chibi humanoids** (big head, short body) on **one shared skeleton**, so they share
one animation set (idle, run, cast, hit, death, victory). Each one is clearly recognizable through
silhouette, colours and props. A colored ring under the feet and a floating name tag identify each player.

> Licensing: **Ferris** is CC0 (public domain). **Kodee** follows the official Kotlin mascot guidelines (assets on kotlinlang.org).
> The other characters are original designs inspired by the JetBrains IDE they represent.

Stats are starting values: tune them in `data/characters.json`, not in code.

---

### 6.1 Kodee: Kotlin / IntelliJ IDEA (all-rounder)
HP 100 · speed 1.0 · maxLoaded 3

| | Shape | Strokes / tier | Type | Damage | Effect |
|-|-------|----------------|------|--------|--------|
| Base | `λ` **Lambda Boomerang** | 2 / T2 | STACK ×3 | 12–20 per pass | Thrown fast, **brakes** toward max range, then **speeds up** on the way back to Kodee (an upside-down parabola), hitting on the way out **and** back. On the return pass it pulls the enemy ~1 m toward Kodee. |
| Boost | `?.` **Safe Call** | 2 / T3 | STACK ×1 | 16–28 | Boomerang. If it hits, Kodee gets a **shield** that absorbs the next hit (3 s). |

3D morph: purple `λ` spinning flat like a boomerang, with a trail.
Tip card: *"Kotlin lambdas: IntelliJ IDEA can convert anonymous classes to lambdas with Alt+Enter."*

### 6.2 Rusty: Rust / RustRover (tank)
HP 150 · speed 0.8 · maxLoaded 2

| | Shape | Strokes / tier | Type | Damage | Effect |
|-|-------|----------------|------|--------|--------|
| Base | `&` **Borrow Bomb** | 1 / T2 | STACK ×2 | 14–21 | A **slow thrown bomb** (8 m/s, half the speed of most shots). It **explodes** where it stops: on a hit, at max range (10 m) or against an obstacle, and every enemy within 2.2 m takes the full damage. Easy to dodge, so it is best into a crowd. |
| Boost | `?` **Try Operator** | 2 / T3 | STACK ×1 | 0 + reflect | For 2 s, the **next projectile that hits Rusty is reflected** back to its owner at full damage. |

3D morph: orange `&` becomes a snapping crab claw.
Tip: *"RustRover shows inferred types inline, so you can see what the borrow checker sees."*

### 6.3 Leo: C/C++ / CLion (pusher)
HP 100 · speed 1.0 · maxLoaded 2 clips

| | Shape | Strokes / tier | Type | Damage | Effect |
|-|-------|----------------|------|--------|--------|
| Base | `>>` **Bit Shift** | 2 / T2 | BURST ×2 | 8–14 each | Each `>` **shifts** (knocks back) the target 1.5 m. |
| Boost | `>>>` **Unsigned Shift** | 3 / T3 | BURST ×3 | 10–16 each | Same, with 2.5 m knockback. Pushing someone into a wall stuns them for 0.5 s. |

3D morph: small glowing chevrons (`>`) flying in a line.
Tip: *"CLion: Shift+F6 renames a symbol across the whole project."*

### 6.4 Storm: JS/TS / WebStorm (rapid fire)
HP 85 · speed 1.15 · maxLoaded 1 clip

| | Shape | Strokes / tier | Type | Damage | Effect |
|-|-------|----------------|------|--------|--------|
| Base | `{}` **Callback Bolts** | 2 / T2 | BURST ×6, hold = 150 ms | 4–7 each | **Chain lightning.** Each bolt strikes the nearest enemy in a 40° cone, 8 m, at once (no projectile), then jumps to **every** enemy within 3 m of that target for half damage. Rock and walls block it. |
| Boost | `$` **Template Storm** | 2 / T3 | BURST ×10, hold = 120 ms | 5–8 each | Bigger bolts: 9 m, and they jump 3.5 m. |

3D morph: cyan `{ }` crackling lightning.
Tip: *"WebStorm: Alt+Enter on a string → convert to template literal."*

### 6.5 Linter: SQL / DataGrip (ground slam + walls)
HP 110 · speed 0.95 · maxLoaded 2

| | Shape | Strokes / tier | Type | Damage | Effect |
|-|-------|----------------|------|--------|--------|
| Base | `Σ` **SELECT SUM()** | 1 / T1 | STACK ×2, 1 s apart | 18–28 | **Ground slam**: he strikes the ground and it breaks open in a 5 m, 50° cone in front of him. Everyone on it is hit and **knocked up** for 0.2 s (cannot move or fire). A wave of rock spikes bursts out, and the fissures stay visible for 4 s. |
| Boost | `∅` **TRUNCATE Wall** | 2 / T3 | STACK ×1 | 10 on spawn | Raises a **wall** (a 3 m "table") in front of Linter for 5 s that blocks projectiles. |

3D morph: fissures tear through the ground and rock spikes burst out of it; the wall is a spreadsheet-like slab.
Tip: *"DataGrip: Ctrl+Enter runs the statement under the caret."*

### 6.6 Idea: IntelliJ IDEA inventor, lightbulb head (support / control)
HP 95 · speed 1.0 · maxLoaded 2

| | Shape | Strokes / tier | Type | Damage | Effect |
|-|-------|----------------|------|--------|--------|
| Base | `\|\|` **Inspection Laser** | 2 / T2 | STACK ×2 | 6–9 per tick, 3 ticks | Idea **holds two eye lasers** side by side for 0.9 s: 9 m long, together 0.9 m wide, stopping at the first obstacle. It hits everyone on the line 3 times (at once, then every 0.3 s). The beam follows Idea. **Hold FIRE** and drag to steer it (it turns slowly, up to 110°/s); while FIRE is held the next charge takes over when one ends. A quick tap fires one charge in a fixed direction. |
| Boost | `✓` **Quick-Fix** | 1 / T3* | STACK ×1 | 0 | **Heals 25 HP** to Idea (and to teammates within 3 m in team modes). |

\* treated as T3 for its effect value.
3D morph: two thin eye lasers in Idea's colour that pulse on every tick and cast shadows, and a green checkmark burst for the heal.
Tip: *"Alt+Enter is the most useful shortcut in every JetBrains IDE: it shows quick-fixes."*

### 6.7 Air: AI agents / JetBrains Air (tornado)
HP 105 · speed 1.05 · maxLoaded 2

| | Shape | Strokes / tier | Type | Damage | Effect |
|-|-------|----------------|------|--------|--------|
| Base | `@` **Agent Whirlwind** | 1 / T2 | STACK ×2 | 5–8 per tick, 6 ticks | Air spins into a **tornado** 2.6 m around itself for about 2 s. It hits everyone inside at once and then every 0.34 s, shoving them 0.3 m out each time. It moves with Air; no other shot until it ends. **Holding FIRE** spins out every loaded tornado back to back. |
| Boost | `∞` **Agent Loop** | 1 / T3 | STACK ×1 | 6–9 per tick, 7 ticks | A bigger tornado (3.4 m, about 2.3 s, a hit every 0.33 s) that **pulls** enemies 0.5 m in on every tick instead. |

3D morph: a spinning funnel of wind rings, streaks and debris; the real radius glows on the floor.
Tip: *"Search Everywhere (Shift Shift) finds any file, symbol, action or setting."*

---

**Optional 10th, if time allows:** *Rider* (C#/.NET, game-dev knight). Base `C` sword-arc melee with
knockback, boost `[]` "Attribute" shield wall.

### Character selection
- With 7 characters and at most 6 players per match, each new player is offered **3 random characters
  not taken yet** in that match. Pick within 10 s or one is auto-picked.
- A late joiner gets 3 from the remaining pool. If fewer than 3 are free, show what is left.

## 7. Arena boosts (pickups)

Glowing IDE icons spawn every ~15 s at random spots. Walking over one gives the effect:

| Pickup | Effect |
|--------|--------|
| **Refactor** | Your target shape switches to your **boost shape** for 15 s (the hint on the phone changes). |
| **Code Completion** | For your next 2 drawings the shape is **half pre-drawn**, and accuracy gets a +20 floor. |
| **Multi-cursor** | Your next shot fires **×3** in a small fan. |
| **Ctrl+Z** | Undo all damage you took in the last 3 s. |
| **Debugger** | Reveals HP bars of all enemies and shows the lowest-HP target with a red marker for 8 s. |

On pickup, the big screen shows the real shortcut (*"Multi-cursor: Alt+Click in any JetBrains IDE"*).

## 8. Shape recognition

- **Algorithm:** `$Q` / `$P` point-cloud recognizer (Vatavu, Anthony, Wobbrock).
  - It is multistroke, and stroke order and direction don't matter.
  - Resampling plus translate-to-centroid plus scale normalization give **position and size invariance**.
  - It is **not** rotation invariant (good: `<-` ≠ `->`, `>>` ≠ `<<`).
- **Score:** distance to the player's **current target template** → 0–100 via a calibrated curve.
  If the drawing is closer to *another* shape of the same character, cap the score at 50.
- **Rejections:** bounding box < 15% of the canvas, too many strokes (> 3), or too few points.
- **Templates:** each team member draws each shape 5–10× on a phone in the `/calibrate` page.
  The results are saved as JSON in `data/templates/`.
- The **same TypeScript module** runs on the phone (instant feedback) and on the server (authoritative score).

## 9. Drawn glyph → big screen → 3D

1. The phone sends the strokes **normalized to 0–1 within the drawing's bounding box**, resampled to
   ~32 points per stroke and quantized to 0–255 (about 100 bytes per glyph).
2. The server stores it as a `glyph` and sends it **once** to the screen. Projectiles in the snapshots
   only reference `glyphId`.
3. **MVP:** the screen renders the glyph **exactly as drawn** as a glowing neon line in the player's
   colour. While loaded it floats above the character's head (`x2`); when fired it flies as the projectile.
4. **Polish (phase 3, documented now, built later):** right after firing, the neon glyph **morphs into a
   3D object** (dissolve + particles, about 0.2 s): `λ` → boomerang, `&` → crab claw,
   `>` → chevrons, `{}` → lightning. **On hit:** an impact effect (sparks, a damage number, a short
   camera shake on big hits). **At max range:** the projectile fades and dissolves. No hit effect.

## 10. Game modes (vote between the ones that can start; max 120 s each, except Bug Swarm, which is endless)

| Mode | Players | Late join | Win condition |
|------|---------|-----------|---------------|
| **Deathmatch** | 2–6 FFA | ✅ (2 s spawn shield) | Most KOs when time runs out. Respawn after 3 s. |
| **Bug Swarm** | 1–6 co-op | ✅ | Survive waves of bug enemies, with a shared team score. **No timer:** the round ends when every player is knocked out at the same moment. Good for kids and strangers. |

**The vote.** The server offers every enabled mode (`data/event.json` → `enabledModes`) that can start with the
ready players (`minPlayers` in `data/modes.json`), in random order. With 2+ players that is both modes and
everyone gets 10 s to vote; the most votes wins, a tie (or no votes) is settled at random. With one player only
Bug Swarm can start, so the vote is skipped and the round begins right away.

### Bug Swarm: items and scaling (`data/items.json`, `data/modes.json`)

- **Items.** Every player has their own kill count: after **5–7 squashed bugs** a bug drops an item that flies
  to that player (nobody else can take it). As the waves grow, the next item takes more kills
  (`drops.spawnScaling`). Items stack, last the whole round (also through a KO) and show as chips at the top of
  the phone.

  | Item | One copy gives |
  |------|----------------|
  | 🔪 Knife | +10% damage |
  | 🛡️ Shield | +7% damage resist (copies multiply) |
  | 🍎 Apple | +15% max HP |
  | 🍀 Clover | 20% chance a bug you squash leaves a healing orb (20 HP + 1% max HP, anyone hurt can take it) |
  | ⛺ Tent | stand still 1.5 s → heal 5 HP every 0.5 s |
  | 🧛 Vampire Fangs | heal 7% of the damage you deal |
  | 🏏 Baseball Bat | every hit deals +7% of the enemy's max HP |
  | 👟 Winged Boots | +10% move speed |
  | 🥊 Boxing Gloves | +10% attack speed |
  | 🚀 Rocket | auto-fires a rocket at the nearest bug: 3 damage to every enemy it flies through |
  | 📦 Cardboard Box | 5% chance an item drop is two items |

- **Three bugs** (all numbers in `data/modes.json` → `bug_swarm.params`, prefixed `tick…`, `mosquito…`, `titan…`):

  | Bug | What it does |
  |-----|--------------|
  | 🕷️ **Tick** | Small and weak. Walks up to the nearest player and bites. The only bug in the first 30 s. |
  | 🦟 **Mosquito** | Flies (over rocks and water). Keeps its distance, strafes, and **spits venom**: a slow glob you can dodge. Backs off when you come close. Low HP. |
  | 🪲 **Titan** | Big, slow and tough. When it gets within 5 m it paws the ground (a red lane shows where it will go), then **charges** in a straight line: everyone in the way is hit and thrown aside. **30% of the time it charges a second time** right after. Then it rests for a moment: that is when to hit it. A stun or root breaks the wind-up; a rock stops the dash. |

- **Who comes when.** The first 30 s are ticks only. Then a wave has the odd mosquito (`mosquitoFromMs`), and
  after 75 s the odd titan (`titanFromMs`). Their share of each wave grows every minute (`…SharePerMin`) up to
  a cap (`…ShareMax`); ticks fill the rest.

- **Scaling.** Bugs spawned later are tougher: **+15% HP and +7% damage per minute** (compound, from the
  round clock). Each wave is bigger than the last, and the limit of bugs alive at once also grows
  (`maxBugs` + `maxBugsPerMin` per minute, up to `maxBugsCap`). Every bug moves **10–20% faster or slower**
  than its base speed, so a wave spreads out instead of arriving as one blob.

- **On the screen.** The bugs have no baked animations: walking, running and wing beats are procedural
  (`apps/screen/scripts/bug_rig.gd`), driven by how far the bug really moved, so feet never slide. A squashed
  bug chars, crumbles into shards and blows away as black dust.

- **Endless, slow respawn.** The round has no time limit (`"endless": 1`); the screen clock counts up. A
  knocked-out player comes back after **15 s** (`respawnMs`), and that wait grows by **15% at every full minute**
  of the round (`respawnPerMin`, compound: 15 s, 17.3 s, 19.8 s, ...). If nobody is standing, the round is over.

- **Queue:** players who can't join yet see their position and a countdown, plus a **practice mode**
  where they draw their character's shapes and see their scores.
- **Lobby.** After scanning the QR code a player lands in the lobby: they pick a fighter from the ones still free
  (portrait on a pedestal, name, two-word tagline), tap **READY**, and can change the fighter any time before the
  start. The big screen shows every player's fighter standing on a pedestal in the fighter's colour: the player's
  name above, the attack below, and who is ready.
- **Start.** Once everybody in the lobby is ready, a 10 s countdown runs on the big screen and on every phone, and the
  round starts by itself (anyone un-readying, changing fighter or joining stops it). **BEGIN MATCH** on the big
  screen (or **Enter**) starts it right away with the ready players. They go to the vote (10 s, skipped with one
  mode) and straight into the round; whoever is not ready sits it out.
- **After a round** the results stay until the players decide: **PLAY AGAIN** (same mode, same fighters, starts when
  every player asked for it) or **RETURN TO LOBBY** (one player is enough, e.g. to let someone else swap in).
- **Esc** on the big screen is the operator menu: RETURN TO LOBBY outside the lobby, QUIT GAME always. Pressed during a round it pauses the round for everyone (phones show PAUSED) until RESUME / Esc.

## 11. Booth / operator features

- One command or double-click starts everything (`start.command` / `start.bat`): the Node server, then the
  **Godot screen build** in fullscreen with a big QR code.
- **Phones:** scan the QR code and play in the browser (iOS + Android). Android users can also install the app
  (`/app.apk`, a few MB): fullscreen, landscape lock, haptics, screen stays awake. iOS gets a PWA now and the App Store later.
- **Attract mode:** while nobody is playing, the screen loops bots fighting, shows the QR code and the
  rule in one line: *"Scan · Draw code · Smash"*.
- `/admin` (PIN):
  - event name, difficulty, round length, enabled modes and characters, prize thresholds;
  - **Reset** (soft = end round, hard = wipe the leaderboard);
  - live stats: players today, rounds, average accuracy, top 10;
  - CSV export (nickname, best score, optional email for the raffle).
- The state survives crashes. The server snapshots to disk every 2 s and on round end, and restores on start.
  Phones auto-reconnect with their token.
- **Offline mode:** everything runs on the booth laptop over its own hotspot. No internet needed.
- **Hit feedback (built):** when a player takes damage the screen shows a spiky star burst and sparks on the body,
  a ring in the fighter's colour on the floor and a short white flash of the model. A heavy hit (about 17 damage
  or more) also shakes the picture for a moment. All of it is sized by the damage. Bugs keep their own dust puff.
- **Music:** the screen plays the tracks in `assets/music` in random order (never the same one twice in a row):
  moderate in the lobby (`lobbyDb`), quieter during a round (`gameDb`), with a soft fade between the two. The
  levels and the track list live in `assets/sounds/sounds.json` → `music`. `M` or `--mute` silences everything.
