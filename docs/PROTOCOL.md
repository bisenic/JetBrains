# Network protocol (contract)

> **Source of truth.** `packages/shared/src/protocol.ts` must match this file.
> Agents must NOT change message shapes without a human approving it. Propose the change in the PR description.

Transport: **plain WebSocket + JSON** (Node `ws` library). No Socket.IO: the big screen is a **Godot 4**
client (`WebSocketPeer`), and browsers / the Android app use the native `WebSocket`. Every client speaks the same simple format.

- Endpoint: `ws://<host>:<port>/ws?role=phone|screen|admin`
- Envelope, both directions: `{ "t": "<event>", "d": { ...payload } }`
- Clients implement **auto-reconnect** themselves (1 s, 2 s, 4 s, max 5 s backoff). Phones resend `join` with their token.
- Heartbeat: the server sends `{t:"ping"}` every 5 s and the client answers `{t:"pong"}`. A client silent for 15 s is dropped
  (the player stays in the game as "disconnected" for 30 s before being removed).
- `input` is fire-and-forget. The server only keeps the latest value per player.

One Node server (HTTP on the same port) serves:
- `/`: phone controller (Vite build; also used inside the Android app)
- `/admin`: operator panel
- `/calibrate`: template recording tool (dev only)
- `/app.apk`: the Android app, downloadable directly from the booth

The big screen is a separate Godot desktop build that connects as `role=screen`.
Coordinates: arena plane **x/z in metres**, origin at the centre, y is up.

**Axes and the fixed screen mapping** (phone, server and screen must all agree):
- On the big screen **+x is right** and **+z is down** (towards the viewer). The top of the screen is **−z**.
  The Godot camera therefore sits on the +z side and looks towards −z, with +x on its right.
- `input { x, y }` uses phone screen directions in landscape: `x` = right (+x), `y` = **down** (+z).
  Joystick pushed up sends `y = -1` and the character moves towards the top of the big screen.
- Angles (`aim.angle`, `fireUp.angle`, snapshot `rot` and `aim`) are radians, `angle = atan2(z, x)`:
  0 = right, π/2 = down the screen, −π/2 = up the screen, ±π = left.
  A FIRE drag of `(dx, dy)` pixels on the phone (dy positive = down) is `atan2(dy, dx)`.
- Glyph strokes are in drawing space with **y down**, like the phone canvas.
Time: server ms (`Date.now()`). The server sends `serverTime` so clients can compute an offset.

## Shared types

```ts
type PlayerId = string;           // short id, e.g. "p7"
type CharacterId = 'kodee'|'ferris'|'leo'|'storm'|'grip'|'idea'|'air';
type ModeId = 'deathmatch'|'bug_swarm';
type ShapeId = 'lambda'|'safe_call'|'amp'|'try'|'shr'|'ushr'
             |'braces'|'dollar'|'sigma'|'empty_set'|'bang'|'check'|'whirl'|'loop';
type AttackKind = 'stack'|'burst';
type PickupId = 'refactor'|'code_completion'|'multi_cursor'|'ctrl_z'|'debugger';
type TrapType = 'wall';   // Linter's wall
type ItemId = 'knife'|'shield'|'apple'|'clover'|'tent'|'vampire_fangs'|'baseball_bat'
            |'winged_boots'|'boxing_gloves'|'rocket'|'cardboard_box';   // Bug Swarm drops, data/items.json
type DropType = ItemId | 'heal_orb';

/** Strokes normalized to 0..1 inside the drawing's own bounding box,
 *  ~32 points per stroke, each coordinate quantized to 0..255. Max 3 strokes. */
type Glyph = { strokes: number[][] }; // each stroke = [x0,y0,x1,y1,...] (uint8 values)

type Phase = 'attract'|'vote'|'pick'|'playing'|'results'|'tip';
```

**Flow.** `attract` is the lobby: everyone picks a fighter and says ready. Once **everybody** connected has a
fighter and is ready (and some enabled mode can start with them), the server counts down
`timings.lobbyCountdownMs` (data/event.json): the attract `phase` is sent again with `endsAt` = when it starts.
Anyone joining, changing fighter or taking back the ready cancels it (`phase` again with `endsAt` 0). At zero, or
sooner on the operator's `start` (BEGIN MATCH / Enter on the big screen), the ready ones go through `vote`
(skipped with one mode) straight into `playing`, then `results`.
`results` has no timer (`endsAt` 0): the same players play again once they all sent `playAgain`, or anyone's
`toLobby` returns everybody to `attract`. `pick` and `tip` are no longer entered by the server.

## Phone → server

| Event | Payload | Notes |
|-------|---------|-------|
| `join` | `{ name: string, token?: string }` | `token` from localStorage → resume the same player |
| `pickCharacter` | `{ id: CharacterId }` | in the lobby: take, or change to, any enabled character nobody else holds (changing takes back the ready; a refused pick is answered with `lobbyState`). As a late joiner of a running round: must be one of the offered ones |
| `ready` | `{ ready: boolean }` | lobby only, needs a character. Everybody ready starts the countdown; the operator's `start` plays with the ready ones |
| `playAgain` | `{}` | results, players only. The rematch (same mode, same fighters) starts when every player still connected asked for it |
| `toLobby` | `{}` | results, players only. One is enough: everybody goes back to the lobby |
| `vote` | `{ mode: ModeId }` | |
| `input` | `{ x: number, y: number }` | joystick −1..1, sent ≤ 20/s, fire-and-forget (the server keeps only the latest) |
| `draw` | `{ glyph: Glyph, localScore: number }` | the server re-scores; the server score is authoritative |
| `fireDown` | `{}` | finger went down on FIRE. The server does **not** fire yet (it waits for `aim`, `fireUp` or `holdMs`) |
| `aim` | `{ angle: number }` | only while dragging past the dead zone. Radians in the arena plane (0 = +x, π/2 = +z), sent ≤ 20/s, fire-and-forget. The phone converts the drag vector to this angle using the fixed screen mapping |
| `fireUp` | `{ angle?: number }` | `angle` present = aimed release: fire in that direction (STACK: 1 charge, BURST: the whole clip at `intervalMs`). Absent = tap or hold release: auto-aim. If the finger went back into the dead zone, send no `angle` |

Server rules for firing: tap (`fireDown` then `fireUp` without `angle`, shorter than `holdMs`) fires once with auto-aim.
`fireDown` held longer than `holdMs` with no `aim` = BURST auto-fire at `intervalMs` until `fireUp` (STACK keeps waiting).
`aim` received = aiming state, no firing until `fireUp`. If `aim` stops for `aimTimeoutMs` the aiming state ends and
`fireUp` is treated as a tap. A shot fires the moment `fireUp` arrives, not on the next tick. If the attack is still
cooling down (`intervalMs`), the shot is kept for `bufferMs` and fires as soon as it can; with nothing loaded, or while
blinded or stunned, it is dropped. Auto-aim picks the nearest enemy the attack can reach (its `geometry` in
`data/attacks.json`) inside `autoAimConeDeg` around the facing direction.
The phone decides tap or aimed shot (`tapMs`, `aimDeadZonePx`, `aimDeadZonePct`): a quick press that barely moved is
sent as a tap even if the thumb slid. All numbers come from `data/event.json` (`fire`).
| `practiceDraw` | `{ glyph: Glyph }` | queue/practice mode, returns `practiceResult` |

## Server → phone

| Event | Payload |
|-------|---------|
| `welcome` | `{ id: PlayerId, token: string, color: string, serverTime: number }` |
| `phase` | `{ phase: Phase, endsAt: number, mode?: ModeId, paused?: true }`. `endsAt` 0 = no time limit (a `playing` round of an endless mode: Bug Swarm). In `attract`, `endsAt` > 0 = the lobby countdown: the round starts then. `paused` is present only while the operator has paused the round; on resume `phase` is sent again with `endsAt` pushed back by the time spent paused |
| `offer` | `{ characters: CharacterId[] }` (1–3), only for a late joiner of a running round whose lobby character is taken (or who has none) |
| `lobbyState` | `{ character?: CharacterId, ready: boolean, taken: CharacterId[] }`. The member's own place: their character, whether they said ready, and the characters other people hold. Sent after `join` and whenever the lobby changes |
| `rematch` | `{ again: boolean, count: number, of: number }`. Results, to each player: did they ask for a rematch, and how many of the `of` connected players have |
| `voteStart` | `{ modes: ModeId[], endsAt: number }` |
| `queue` | `{ position: number, startsAt: number }`. `startsAt` is always 0 now (unknown: the next round starts when the operator says so) |
| `me` | `{ hp, maxHp, character, targetShape: ShapeId, loaded: LoadedAttack[], blindedUntil?: number, boostUntil?: number, items?: { id: ItemId, count: number }[] }`, sent on change, ≤ 10/s. `items` = what the player holds, in pick-up order; absent while they have none |
| `drawResult` | `{ shape: ShapeId, score: number, fizzle: boolean }` |
| `practiceResult` | `{ shape: ShapeId, score: number }` |
| `roundEnd` | `{ rank: number, kos: number, bestScore: number, tip: string }` |

```ts
type LoadedAttack = { shape: ShapeId, kind: AttackKind, glyphId: string,
                      charges: number /* STACK: xN, BURST: shots left */, maxCharges: number };
```

## Screen → server

The operator's keys on the big screen: BEGIN MATCH / Enter in the lobby, the Esc menu for the rest. Without
`start` the lobby waits until everybody is ready and the countdown runs out (see Flow), also after every round.

| Event | Payload | Notes |
|-------|---------|-------|
| `start` | `{}` | only in `attract`, and only if some enabled mode has enough **ready** players: they go to the vote (or straight into the round, when there is one mode to choose from). Whoever is not ready waits in the queue. Otherwise ignored |
| `toLobby` | `{}` | from any phase: everybody back to the lobby (ends a running round) |
| `pause` | `{ paused: boolean }` | only in `playing`. While paused the simulation stands still, no `snapshot` is sent and phone actions (`draw`, `fireDown`, `aim`, `fireUp`) are dropped. When the screen that paused disconnects, the round resumes by itself |

## Server → screen

| Event | Payload |
|-------|---------|
| `config` | `{ eventName, joinUrl, arena: string }` |
| `phase` | same as the phone |
| `lobby` | `{ players: {id,name,color,character?,ready?:true,playing?:true,again?:true}[], votes?: Record<ModeId, number> }`. `ready` = said ready in the lobby, `playing` = in the round being played or just played, `again` = asked for a rematch |
| `glyph` | `{ id: string, playerId: PlayerId, glyph: Glyph, shape: ShapeId, color: string }`, sent **once** per drawing |
| `snapshot` | 20/s, see below |
| `fx` | `{ type: 'hit'|'ko'|'perfect'|'fizzle'|'pickup'|'reflect'|'heal'|'stun'|'chain', x, z, playerId?, value?, text? }`. `chain` = one arc of Storm's lightning, from `playerId` (the fighter or bug it starts at) to `x`/`z` |
| `roundEnd` | `{ ranking: {id,name,character,kos,score,team?}[], teams?: {team,kos,score}[] }`. `teams` (winner first) and `team` only in team modes |

```ts
type Snapshot = {
  t: number;
  timeLeft: number;   // ms left in the round; in a round without a time limit (`phase.endsAt` 0): ms played so far
  players: { id, x, z, rot, hp, maxHp, character, color, state: 'alive'|'dead'|'shielded',
             aim?: number /* radians, present only while that player is dragging to aim */,
             loaded: { glyphId: string, shape: ShapeId, charges: number }[] /* FIFO, next shot first; `shape` =
                        which attack fires next, so the aim indicator never depends on a `glyph` the screen missed */,
             team?: number  /* team modes only: 0 or 1 */,
             scale?: number /* size multiplier, present only when not 1 (no current mode resizes a player) */ }[];
  projectiles: { id, glyphId, shape: ShapeId, x, z, rot, ownerId,
                 kind?: 'rocket'|'spit' /* not a drawing: the rocket item's shot, or a mosquito's spit (`ownerId` =
                                           that bug). `glyphId` is '' and `shape` means nothing */ }[];
  /* Also attacks that stay on the field for a while; the screen draws them from the attack's `geometry`:
     `beam` (Idea's laser): x/z = where the beam ends (its range or the first obstacle), rot = its direction,
     and it starts at the owner. `spin` (Air's tornado) and `cone` (Linter's slam): x/z = the owner's centre,
     rot = the aim direction. */
  pickups: { id, type: PickupId, x, z }[];
  traps: { id, type: TrapType, x, z, ownerId }[];
  enemies?: { id, x, z, rot, hp, maxHp,       // Bug Swarm only: server-driven bugs, absent in other modes
               kind?: 'tick'|'mosquito'|'titan' /* which bug; absent = a plain one (practice dummy) */,
               act?: 'windup'|'charge'|'attack' /* present only while it does it: `windup` = about to charge
                        (titan) or spit (mosquito), `charge` = a titan's dash, `attack` = it just bit or spat */ }[];
  drops?: { id, type: DropType, x, z, ownerId? }[];   // Bug Swarm only. An item flies to `ownerId` (only they
                                                      // get it); a `heal_orb` has no owner, anyone can take it
};
```

The screen interpolates between the last two snapshots (render ~65 ms behind, 1.3 ticks) for smooth motion.

## Admin (HTTP, PIN in header `x-admin-pin`)

- `GET /api/admin/stats` → `{ playersToday, rounds, avgAccuracy, top: LeaderboardEntry[] }`,
  where `LeaderboardEntry = { name: string, bestScore: number, kos: number, wins: number }` and `avgAccuracy` is 0–100
- `GET/PUT /api/admin/config` → the `event.json` contents
- `POST /api/admin/reset` with `{ hard: boolean }`
- `GET /api/admin/export.csv`

## Persistence

- `data/runtime/state.json`: written atomically (write tmp + rename) every 2 s and on round end.
  Holds players (token → name, stats), the leaderboard and the current phase.
- On boot: load state.json. Interrupted rounds restart at the lobby, but players and the leaderboard are kept.
