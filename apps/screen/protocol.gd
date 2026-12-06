extends Node
## Network contract for the big screen. Mirrors docs/PROTOCOL.md and the `Ev` constant in
## packages/shared/src/protocol.ts. This is the ONLY place in the Godot project where event names live:
## every other script uses these constants.
##
## Autoload name: Protocol (no class_name, so it does not hide the singleton).

# --- transport ----------------------------------------------------------------

const WS_PATH: String = "/ws"
const ROLE_SCREEN: String = "screen"
const DEFAULT_HOST: String = "127.0.0.1:3000"

## The server sends `ping` every 5 s and drops a peer that is silent for 15 s.
const HEARTBEAT_INTERVAL_MS: int = 5000
const HEARTBEAT_TIMEOUT_MS: int = 15000
## Reconnect delays: 1 s, 2 s, 4 s, then 5 s forever.
const RECONNECT_BACKOFF_MS: Array[int] = [1000, 2000, 4000, 5000]
## Snapshot rate. The screen renders 1.3 ticks (65 ms) behind the newest snapshot (see world_view.gd).
const TICK_RATE_HZ: int = 20

# --- event names (`Ev` in protocol.ts) ---------------------------------------------

const PING: String = "ping"
const PONG: String = "pong"

# server -> screen
const CONFIG: String = "config"
const PHASE: String = "phase"
const LOBBY: String = "lobby"
const GLYPH: String = "glyph"
const SNAPSHOT: String = "snapshot"
const FX: String = "fx"
const ROUND_END: String = "roundEnd"

# screen -> server (the operator's Esc menu)
const START: String = "start"
const PAUSE: String = "pause"
const TO_LOBBY: String = "toLobby"

## Event name -> the Net signal that carries its payload (one signal per event).
const SCREEN_EVENT_SIGNALS: Dictionary = {
	CONFIG: "config_received",
	PHASE: "phase_received",
	LOBBY: "lobby_received",
	GLYPH: "glyph_received",
	SNAPSHOT: "snapshot_received",
	FX: "fx_received",
	ROUND_END: "round_end_received",
}

# --- enums sent as strings ----------------------------------------------------------

const PHASE_ATTRACT: String = "attract"
const PHASE_VOTE: String = "vote"
const PHASE_PICK: String = "pick"
const PHASE_PLAYING: String = "playing"
const PHASE_RESULTS: String = "results"
const PHASE_TIP: String = "tip"

## ModeId (`phase.mode`, `lobby.votes` keys).
const MODE_DEATHMATCH: String = "deathmatch"
const MODE_BUG_SWARM: String = "bug_swarm"

const STATE_ALIVE: String = "alive"
const STATE_DEAD: String = "dead"
const STATE_SHIELDED: String = "shielded"

const FX_HIT: String = "hit"
const FX_KO: String = "ko"
const FX_PERFECT: String = "perfect"
const FX_FIZZLE: String = "fizzle"
const FX_PICKUP: String = "pickup"
const FX_REFLECT: String = "reflect"
const FX_HEAL: String = "heal"
const FX_STUN: String = "stun"
## One arc of Storm's lightning: from `playerId` (a fighter or a bug) to `x`/`z`.
const FX_CHAIN: String = "chain"

## `snapshot.drops[].type` is an item id (data/items.json) or this.
const DROP_HEAL_ORB: String = "heal_orb"
## `snapshot.projectiles[].kind`, present only for a shot that is not a drawing.
const PROJECTILE_ROCKET: String = "rocket"
## A mosquito's spit; `ownerId` is that bug's id.
const PROJECTILE_SPIT: String = "spit"

# snapshot.enemies[].kind: which bug it is. Absent = a plain one (a practice dummy).
const ENEMY_TICK: String = "tick"
const ENEMY_MOSQUITO: String = "mosquito"
const ENEMY_TITAN: String = "titan"
# snapshot.enemies[].act: present only while the bug does it.
## About to charge (titan) or spit (mosquito).
const ACT_WINDUP: String = "windup"
## A titan's dash.
const ACT_CHARGE: String = "charge"
## It has just bitten or spat.
const ACT_ATTACK: String = "attack"

## Glyph coordinates are quantized to 0..255 (y down, like the phone canvas).
const GLYPH_QUANT_MAX: float = 255.0


static func screen_url(host: String) -> String:
	return "ws://%s%s?role=%s" % [host, WS_PATH, ROLE_SCREEN]


static func http_url(host: String, path: String) -> String:
	return "http://%s%s" % [host, path]
