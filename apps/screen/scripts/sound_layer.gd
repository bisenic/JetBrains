class_name SoundLayer
extends Node3D
## Sound effects for the big screen. Pure decoration, like FxLayer: it only listens to what the server sends.
##   - `fx` events: hits, bomb blasts, KOs, squashed bugs, perfect / fizzled drawings, heal, stun, pick-ups.
##   - snapshots, compared with the previous one: a fighter's ammo going down = it fired that attack
##     (`fire.<shape>`, also self-cast attacks that have no projectile), ammo going up = a drawing was loaded,
##     dead -> alive = respawn, a new rocket, a new pick-up on the field; and how many fighters walk / run and
##     how many bugs crawl, for three footstep loops.
##   - phases: round start and round end.
##   - music: the tracks of `music` in sounds.json, one after another; moderate in the lobby, quieter in a round.
## Which clip plays for what, and how loud: assets/sounds/sounds.json. Clips are .ogg files in assets/sounds,
## loaded at runtime (no Godot import step), like the terrain models. Missing files are skipped with a warning.
## M toggles mute. `--mute` on the command line starts muted.

const SOUNDS_DIR: String = "assets/sounds"
const MANIFEST: String = "sounds.json"
## Voices for one-shots. Positional ones are panned left/right by where they happen on the arena.
const POOL_SIZE: int = 28
## Stereo spread: 0 = everything in the middle, 1 = full left/right.
const PANNING: float = 0.55
const SILENT_DB: float = -60.0

var muted: bool = false
## The last events that really played, newest last (for tests and `--verbose`).
var played: Array[String] = []
const PLAYED_KEEP: int = 64
## Event name -> how many times it played (printed on exit with `--verbose`).
var play_counts: Dictionary = {}
## Loop name -> loudest it got (linear), for the same report.
var loop_peaks: Dictionary = {}

var _streams: Dictionary = {}        ## clip name -> AudioStream
var _events: Dictionary = {}         ## event name -> config Dictionary
var _loops_cfg: Dictionary = {}
var _movement: Dictionary = {}
var _master_db: float = 0.0
var _pool: Array[AudioStreamPlayer3D] = []
var _flat_pool: Array[AudioStreamPlayer] = []
var _pool_next: int = 0
var _last_played: Dictionary = {}    ## event name -> msec
var _playing: Dictionary = {}        ## event name -> Array of players
var _loops: Dictionary = {}          ## loop name -> AudioStreamPlayer
var _loop_target: Dictionary = {}    ## loop name -> wanted linear volume (0..1)
var _shot_loops_cfg: Dictionary = {} ## shape -> {clip, db, pitch, max}: a sound that flies with the shot
var _shot_loops: Dictionary = {}     ## projectile id -> AudioStreamPlayer3D (fading out once the shot is gone)
var _rng: RandomNumberGenerator = RandomNumberGenerator.new()

# Music: one player, tracks in random order, the level follows the phase.
var _music_cfg: Dictionary = {}
var _music_tracks: Array[AudioStream] = []
var _music: AudioStreamPlayer
var _music_last: int = -1
var _music_wait: float = 0.0        ## seconds of silence left before the next track
var _music_in_round: bool = false
var _music_gain: float = 0.0        ## current linear level (glides to the phase's level)

# Previous snapshot, for the diffs.
var _prev_t: float = -1.0
var _prev_players: Dictionary = {}   ## id -> {x, z, state, ammo, character}
var _prev_enemies: Dictionary = {}   ## id -> Vector2
var _seen_projectiles: Dictionary = {}
var _seen_pickups: Dictionary = {}
var _player_ids: Dictionary = {}


func _ready() -> void:
	_rng.randomize()
	muted = OS.get_cmdline_user_args().has("--mute")
	_load_manifest()
	for i: int in range(POOL_SIZE):
		var p: AudioStreamPlayer3D = AudioStreamPlayer3D.new()
		p.attenuation_model = AudioStreamPlayer3D.ATTENUATION_DISABLED
		p.panning_strength = PANNING
		p.doppler_tracking = AudioStreamPlayer3D.DOPPLER_TRACKING_DISABLED
		add_child(p)
		_pool.append(p)
	for i: int in range(4):
		var f: AudioStreamPlayer = AudioStreamPlayer.new()
		add_child(f)
		_flat_pool.append(f)
	for loop_name: String in _loops_cfg:
		var cfg: Dictionary = _loops_cfg[loop_name]
		var stream: AudioStream = _streams.get(str(cfg.get("clip", "")))
		if stream == null:
			continue
		var lp: AudioStreamPlayer = AudioStreamPlayer.new()
		lp.stream = stream
		lp.volume_db = SILENT_DB
		add_child(lp)
		_loops[loop_name] = lp
		_loop_target[loop_name] = 0.0
	if not _music_tracks.is_empty():
		_music = AudioStreamPlayer.new()
		_music.volume_db = SILENT_DB
		add_child(_music)


func _exit_tree() -> void:
	if OS.get_cmdline_user_args().has("--verbose"):
		print("[Sound] %d clips, driver %s, played %s, loop peaks %s" % [_streams.size(), AudioServer.get_driver_name(),
			JSON.stringify(play_counts), JSON.stringify(loop_peaks)])


## Number of clips loaded (the build check and tests use it).
func clip_count() -> int:
	return _streams.size()


func has_event(event_name: String) -> bool:
	return _events.has(event_name)


# --- inputs ------------------------------------------------------------------------------------

func on_phase(d: Dictionary) -> void:
	var phase: String = str(d.get("phase", ""))
	_music_in_round = phase == Protocol.PHASE_PLAYING
	if phase == Protocol.PHASE_PLAYING:
		play("round_start")
	elif phase == Protocol.PHASE_RESULTS:
		play("round_end")
	if phase != Protocol.PHASE_PLAYING:
		_reset_tracking()


## No music from here on: the trailer lays one track over all of its cuts afterwards.
func disable_music() -> void:
	if _music != null:
		_music.queue_free()
		_music = null


func on_connection(connected: bool) -> void:
	if not connected:
		_reset_tracking()


func on_fx(d: Dictionary) -> void:
	var at: Vector3 = Vector3(float(d.get("x", 0.0)), 0.0, float(d.get("z", 0.0)))
	var text: String = str(d.get("text", "")) if d.get("text") != null else ""
	match str(d.get("type", "")):
		Protocol.FX_HIT when text != "":
			play("bomb", at)  # a bomb went off (Rusty's `&`), see FxLayer
		Protocol.FX_HIT:
			var hit_id: String = str(d.get("playerId", "")) if d.get("playerId") != null else ""
			if hit_id != "" and not _player_ids.has(hit_id) and has_event("hit.bug"):
				play("hit.bug", at)  # a Bug Swarm bug took damage: a chitin crack, not a punch
			else:
				play("hit", at)
		Protocol.FX_KO:
			var id: String = str(d.get("playerId", "")) if d.get("playerId") != null else ""
			if id != "" and not _player_ids.has(id):
				play("squash", at)  # a Bug Swarm bug
			else:
				play("ko", at)
		Protocol.FX_PERFECT:
			play("perfect", at)
		Protocol.FX_FIZZLE:
			play("fizzle", at)
		Protocol.FX_HEAL:
			play("heal", at)
		Protocol.FX_REFLECT:
			play("reflect", at)
		Protocol.FX_STUN:
			play("stun", at)
		Protocol.FX_PICKUP:
			play("pickup", at)


func on_snapshot(d: Dictionary) -> void:
	var t: float = float(d.get("t", 0.0))
	if _prev_t >= 0.0 and t <= _prev_t:
		if t < _prev_t - 5000.0:
			_reset_tracking()  # the server restarted
		else:
			return  # duplicate / out of order
	var dt: float = (t - _prev_t) / 1000.0 if _prev_t >= 0.0 else 0.0
	var first: bool = _prev_t < 0.0
	_prev_t = t

	var walkers: int = 0
	var runners: int = 0
	var players: Dictionary = {}
	for p: Variant in _list(d.get("players")):
		var pd: Dictionary = p
		var id: String = str(pd.get("id", ""))
		var now: Dictionary = {
			"x": float(pd.get("x", 0.0)), "z": float(pd.get("z", 0.0)),
			"state": str(pd.get("state", "")), "ammo": _ammo(pd.get("loaded")),
			"next": _next_shape(pd.get("loaded")), "character": str(pd.get("character", "")),
		}
		players[id] = now
		_player_ids[id] = true
		var before: Dictionary = _prev_players.get(id, {})
		if before.is_empty() or first:
			continue
		var at: Vector3 = Vector3(now.x, 0.0, now.z)
		var alive_both: bool = before.state != Protocol.STATE_DEAD and now.state != Protocol.STATE_DEAD
		if alive_both and int(now.ammo) < int(before.ammo):
			_play_fire(str(before.next), at)
		elif alive_both and int(now.ammo) > int(before.ammo):
			play("load." + str(now.character) if has_event("load." + str(now.character)) else "load", at)
		if before.state == Protocol.STATE_DEAD and now.state != Protocol.STATE_DEAD:
			play("respawn", at)
		if dt > 0.0 and now.state != Protocol.STATE_DEAD:
			var speed: float = Vector2(now.x - before.x, now.z - before.z).length() / dt
			if speed >= float(_movement.get("runMinMps", 2.6)):
				runners += 1
			elif speed >= float(_movement.get("walkMinMps", 0.5)):
				walkers += 1
	_prev_players = players

	var crawlers: int = 0
	var enemies: Dictionary = {}
	for e: Variant in _list(d.get("enemies")):
		var ed: Dictionary = e
		var pos: Vector2 = Vector2(float(ed.get("x", 0.0)), float(ed.get("z", 0.0)))
		var id: String = str(ed.get("id", ""))
		enemies[id] = pos
		if dt > 0.0 and _prev_enemies.has(id) and pos.distance_to(_prev_enemies[id]) / dt >= 0.3:
			crawlers += 1
	_prev_enemies = enemies

	var projectiles: Dictionary = {}
	for pr: Variant in _list(d.get("projectiles")):
		var prd: Dictionary = pr
		var id: String = str(prd.get("id", ""))
		projectiles[id] = true
		var pr_at: Vector3 = Vector3(float(prd.get("x", 0.0)), 0.0, float(prd.get("z", 0.0)))
		if not first and not _seen_projectiles.has(id) and str(prd.get("kind", "")) == Protocol.PROJECTILE_ROCKET:
			play("rocket", pr_at)
		_follow_shot(id, str(prd.get("shape", "")), pr_at, dt)
	_seen_projectiles = projectiles
	for shot_id: Variant in _shot_loops.keys():
		if not projectiles.has(shot_id):
			_shot_loops[shot_id].set_meta("gone", true)

	var pickups: Dictionary = {}
	for pk: Variant in _list(d.get("pickups")):
		var pkd: Dictionary = pk
		var id: String = str(pkd.get("id", ""))
		pickups[id] = true
		if not first and not _seen_pickups.has(id):
			play("pickup_spawn", Vector3(float(pkd.get("x", 0.0)), 0.0, float(pkd.get("z", 0.0))))
	_seen_pickups = pickups

	_loop_target["run"] = _crowd_gain("run", runners)
	_loop_target["walk"] = _crowd_gain("walk", walkers)
	_loop_target["bugs"] = _crowd_gain("bugs", crawlers)


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and (event as InputEventKey).pressed and not (event as InputEventKey).echo \
			and (event as InputEventKey).keycode == KEY_M:
		muted = not muted
		if muted:
			for p: AudioStreamPlayer3D in _pool:
				p.stop()
		get_viewport().set_input_as_handled()


func _process(delta: float) -> void:
	var k: float = 1.0 - exp(-delta / maxf(float(_movement.get("fadeS", 0.25)), 0.01))
	for loop_name: String in _loops:
		var lp: AudioStreamPlayer = _loops[loop_name]
		var want: float = 0.0 if muted else float(_loop_target.get(loop_name, 0.0))
		var have: float = db_to_linear(lp.volume_db) if lp.volume_db > SILENT_DB else 0.0
		var gain: float = lerpf(have, want, k)
		if gain < 0.002 and want == 0.0:
			if lp.playing:
				lp.stop()
			lp.volume_db = SILENT_DB
			continue
		lp.volume_db = linear_to_db(maxf(gain, 0.0001))
		loop_peaks[loop_name] = maxf(float(loop_peaks.get(loop_name, 0.0)), gain)
		if not lp.playing:
			lp.play(_rng.randf() * lp.stream.get_length())  # start anywhere, so it never sounds the same
	_fade_shot_loops(delta)
	_tick_music(delta)


# --- music -----------------------------------------------------------------------------------------

## Which track plays now ("" = none), for tests and `--verbose`.
func music_track() -> String:
	if _music == null or not _music.playing or _music.stream == null:
		return ""
	var at: int = _music_tracks.find(_music.stream)
	return str(_list(_music_cfg.get("tracks", []))[at]) if at >= 0 else ""


## The music level right now, in dB (SILENT_DB while muted or between tracks).
func music_db() -> float:
	return _music.volume_db if _music != null and _music.playing else SILENT_DB


func _tick_music(delta: float) -> void:
	if _music == null:
		return
	var want_db: float = float(_music_cfg.get("gameDb", -22.0)) if _music_in_round else float(_music_cfg.get("lobbyDb", -12.0))
	var want: float = 0.0 if muted else db_to_linear(want_db + _master_db)
	var k: float = 1.0 - exp(-delta / maxf(float(_music_cfg.get("fadeS", 1.2)), 0.01))
	_music_gain = lerpf(_music_gain, want, k)
	_music.volume_db = linear_to_db(maxf(_music_gain, 0.0001))
	if _music.playing:
		return
	# Between two tracks: a short silence, then another one (never the same twice in a row).
	_music_wait -= delta
	if _music_wait > 0.0:
		return
	var pick: int = _rng.randi_range(0, _music_tracks.size() - 1)
	if _music_tracks.size() > 1 and pick == _music_last:
		pick = (pick + 1 + _rng.randi_range(0, _music_tracks.size() - 2)) % _music_tracks.size()
	_music_last = pick
	_music.stream = _music_tracks[pick]
	_music.play()
	var gap: Array = _list(_music_cfg.get("gapS", [2.0, 5.0]))
	_music_wait = _rng.randf_range(float(gap[0]), float(gap[1])) if gap.size() >= 2 else 3.0


# --- playing ---------------------------------------------------------------------------------------

## Plays one clip of `event_name` at `at` (arena position; ignored for non-positional events).
## Returns false when it was skipped (unknown event, muted, cooldown, too many voices, missing clip).
func play(event_name: String, at: Vector3 = Vector3.ZERO) -> bool:
	if muted or not _events.has(event_name):
		return false
	var cfg: Dictionary = _events[event_name]
	var now: int = Time.get_ticks_msec()
	if now - int(_last_played.get(event_name, -100000)) < int(cfg.get("cooldownMs", 0)):
		return false
	var active: Array = (_playing.get(event_name, []) as Array).filter(
		func(p: Node) -> bool: return is_instance_valid(p) and p.get("playing") and p.get_meta("event", "") == event_name)
	if active.size() >= int(cfg.get("voices", 2)):
		return false
	var clips: Array = cfg.get("clips", [])
	var available: Array = clips.filter(func(c: Variant) -> bool: return _streams.has(str(c)))
	if available.is_empty():
		return false
	var stream: AudioStream = _streams[str(available[_rng.randi_range(0, available.size() - 1)])]
	var pitch: Array = cfg.get("pitch", [1.0, 1.0])
	var volume: float = float(cfg.get("db", 0.0)) + _master_db
	var player: Node
	if bool(cfg.get("positional", true)):
		var p3: AudioStreamPlayer3D = _free_voice()
		p3.position = Vector3(at.x, 0.0, at.z)
		p3.stream = stream
		p3.volume_db = volume
		p3.pitch_scale = _rng.randf_range(float(pitch[0]), float(pitch[pitch.size() - 1]))
		p3.play()
		player = p3
	else:
		var p2: AudioStreamPlayer = _flat_pool[_rng.randi_range(0, _flat_pool.size() - 1)]
		p2.stream = stream
		p2.volume_db = volume
		p2.pitch_scale = _rng.randf_range(float(pitch[0]), float(pitch[pitch.size() - 1]))
		p2.play()
		player = p2
	player.set_meta("event", event_name)
	active.append(player)
	_playing[event_name] = active
	_last_played[event_name] = now
	played.append(event_name)
	play_counts[event_name] = int(play_counts.get(event_name, 0)) + 1
	if played.size() > PLAYED_KEEP:
		played.pop_front()
	return true


func _play_fire(shape: String, at: Vector3) -> void:
	play("fire." + shape if _events.has("fire." + shape) else "fire", at)


## A free voice, or the one that started longest ago.
func _free_voice() -> AudioStreamPlayer3D:
	for i: int in range(_pool.size()):
		var p: AudioStreamPlayer3D = _pool[(_pool_next + i) % _pool.size()]
		if not p.playing:
			_pool_next = (_pool_next + i + 1) % _pool.size()
			return p
	var oldest: AudioStreamPlayer3D = _pool[_pool_next]
	_pool_next = (_pool_next + 1) % _pool.size()
	oldest.stop()
	return oldest


## Linear volume of a loop for `count` movers: `db` for one, + `perDoublingDb` per doubling, capped at `maxDb`.
func _crowd_gain(loop_name: String, count: int) -> float:
	if count <= 0 or not _loops_cfg.has(loop_name):
		return 0.0
	var cfg: Dictionary = _loops_cfg[loop_name]
	var db: float = float(cfg.get("db", -12.0)) + float(cfg.get("perDoublingDb", 2.0)) * log(float(count)) / log(2.0)
	return db_to_linear(minf(db, float(cfg.get("maxDb", -6.0))) + _master_db)


## A boomerang whirrs for as long as it flies: one looping voice per shot that follows it,
## fades in at the throw and out when the shot is gone (`shotLoops` in sounds.json, by shape).
## `speedPitch` [slow, fast] (up to `topSpeedMps`): the pitch follows the shot's speed, so a boomerang's whirr
## sinks as it brakes and rises again on the way home; `wobble` adds a slow drift on top. `turnEvent` plays once
## when the shot turns around (a boomerang at the top of its throw).
func _follow_shot(id: String, shape: String, at: Vector3, dt: float = 0.0) -> void:
	if muted or not _shot_loops_cfg.has(shape):
		return
	var p: AudioStreamPlayer3D = _shot_loops.get(id)
	if p == null:
		var cfg: Dictionary = _shot_loops_cfg[shape]
		var stream: AudioStream = _streams.get(str(cfg.get("clip", "")))
		var same: int = _shot_loops.values().filter(func(q: Node) -> bool: return q.get_meta("shape", "") == shape).size()
		if stream == null or same >= int(cfg.get("max", 4)):
			return
		p = AudioStreamPlayer3D.new()
		p.attenuation_model = AudioStreamPlayer3D.ATTENUATION_DISABLED
		p.panning_strength = PANNING
		p.doppler_tracking = AudioStreamPlayer3D.DOPPLER_TRACKING_DISABLED
		p.stream = stream
		var pitch: Array = cfg.get("pitch", [1.0, 1.0])
		p.pitch_scale = _rng.randf_range(float(pitch[0]), float(pitch[1]))
		p.volume_db = SILENT_DB
		p.set_meta("shape", shape)
		p.set_meta("gain", 0.0)
		p.set_meta("target", db_to_linear(float(cfg.get("db", -6.0)) + _master_db))
		p.set_meta("gone", false)
		p.set_meta("base_pitch", p.pitch_scale)
		p.set_meta("age", 0.0)
		p.set_meta("vel", Vector3.ZERO)
		p.set_meta("turned", false)
		add_child(p)
		p.position = at
		p.play(_rng.randf() * stream.get_length())
		_shot_loops[id] = p
		return
	var cfg2: Dictionary = _shot_loops_cfg[shape]
	if dt > 0.0:
		var vel: Vector3 = (at - p.position) / dt
		var before: Vector3 = p.get_meta("vel")
		if cfg2.has("turnEvent") and not bool(p.get_meta("turned")) and before.length() > 0.5 \
				and vel.length() > 0.5 and vel.dot(before) < 0.0:
			p.set_meta("turned", true)
			play(str(cfg2.turnEvent), at)
		p.set_meta("vel", vel)
		if cfg2.has("speedPitch"):
			var sp: Array = cfg2.speedPitch
			var k: float = clampf(vel.length() / float(cfg2.get("topSpeedMps", 30.0)), 0.0, 1.0)
			p.set_meta("speed_pitch", lerpf(float(sp[0]), float(sp[1]), k))
	p.position = at


func _fade_shot_loops(delta: float) -> void:
	for id: Variant in _shot_loops.keys():
		var p: AudioStreamPlayer3D = _shot_loops[id]
		var gone: bool = bool(p.get_meta("gone")) or muted
		var want: float = 0.0 if gone else float(p.get_meta("target"))
		var rate: float = delta / (0.18 if gone else 0.08)  # quick fade in, softer fade out
		var gain: float = move_toward(float(p.get_meta("gain")), want, float(p.get_meta("target")) * rate)
		p.set_meta("gain", gain)
		if gone and gain <= 0.0005:
			p.queue_free()
			_shot_loops.erase(id)
			continue
		p.volume_db = linear_to_db(maxf(gain, 0.0001))
		# Pitch: the shot's speed and a slow drift, eased so it glides instead of stepping per snapshot.
		var age: float = float(p.get_meta("age")) + delta
		p.set_meta("age", age)
		var cfg: Dictionary = _shot_loops_cfg.get(str(p.get_meta("shape")), {})
		var wobble: float = float(cfg.get("wobble", 0.0))
		var want_pitch: float = float(p.get_meta("base_pitch")) * float(p.get_meta("speed_pitch", 1.0)) \
			* (1.0 + wobble * sin(age * 5.3) + wobble * 0.5 * sin(age * 13.1))
		p.pitch_scale = maxf(0.1, lerpf(p.pitch_scale, want_pitch, 1.0 - exp(-delta / 0.08)))


func _reset_tracking() -> void:
	_prev_t = -1.0
	_prev_players.clear()
	_prev_enemies.clear()
	_seen_projectiles.clear()
	_seen_pickups.clear()
	for p: Variant in _shot_loops.values():
		(p as Node).set_meta("gone", true)
	for loop_name: String in _loop_target:
		_loop_target[loop_name] = 0.0


# --- loading -----------------------------------------------------------------------------------

func _load_manifest() -> void:
	var root: String = Config.repo_root if Config.repo_root != "" else Config.data_dir.get_base_dir()
	var dir: String = root.path_join(SOUNDS_DIR)
	var path: String = dir.path_join(MANIFEST)
	if root == "" or not FileAccess.file_exists(path):
		push_warning("[Sound] %s not found: no sound" % path)
		return
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not parsed is Dictionary:
		push_warning("[Sound] %s is not valid JSON: no sound" % path)
		return
	var manifest: Dictionary = parsed
	_master_db = float(manifest.get("masterDb", 0.0))
	_events = manifest.get("events", {})
	_loops_cfg = manifest.get("loops", {})
	_shot_loops_cfg = manifest.get("shotLoops", {})
	_movement = manifest.get("movement", {})
	var wanted: Dictionary = {}
	for cfg: Variant in _events.values():
		for c: Variant in (cfg as Dictionary).get("clips", []):
			wanted[str(c)] = false
	for cfg: Variant in _loops_cfg.values():
		wanted[str((cfg as Dictionary).get("clip", ""))] = true
	for cfg: Variant in _shot_loops_cfg.values():
		wanted[str((cfg as Dictionary).get("clip", ""))] = true
	for clip: String in wanted:
		var stream: AudioStream = _load_clip(dir.path_join(clip + ".ogg"), bool(wanted[clip]))
		if stream != null:
			_streams[clip] = stream
		else:
			push_warning("[Sound] missing clip %s.ogg" % clip)
	_music_cfg = manifest.get("music", {}) if manifest.get("music") is Dictionary else {}
	var music_dir: String = root.path_join(str(_music_cfg.get("dir", "assets/music")))
	for track: Variant in _list(_music_cfg.get("tracks", [])):
		var song: AudioStream = _load_clip(music_dir.path_join(str(track) + ".ogg"), false)
		if song != null:
			_music_tracks.append(song)
		else:
			push_warning("[Sound] missing music track %s.ogg" % str(track))


static func _load_clip(path: String, loop: bool) -> AudioStream:
	if not FileAccess.file_exists(path):
		return null
	var stream: AudioStreamOggVorbis = AudioStreamOggVorbis.load_from_file(path)
	if stream != null:
		stream.loop = loop
	return stream


static func _list(v: Variant) -> Array:
	return v if v is Array else []


## Charges left in a fighter's loaded attacks.
static func _ammo(loaded: Variant) -> int:
	var total: int = 0
	for l: Variant in _list(loaded):
		if l is Dictionary:
			total += int((l as Dictionary).get("charges", 0))
	return total


static func _next_shape(loaded: Variant) -> String:
	var list: Array = _list(loaded)
	return str((list[0] as Dictionary).get("shape", "")) if not list.is_empty() and list[0] is Dictionary else ""
