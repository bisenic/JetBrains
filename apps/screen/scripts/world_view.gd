class_name WorldView
extends Node3D
## Renders the snapshot stream: fighters, projectiles, pickups, traps, summoned creatures and server-driven
## enemies (Bug Swarm).
## Snapshots are buffered and rendered INTERP_DELAY_MS behind the estimated server clock, interpolating
## between the two snapshots around that time. Nothing here decides anything about the game: positions,
## hp, states, loaded attacks and aim all come from the server.

## 1.3 ticks = 65 ms: just over one snapshot interval, so there is normally a pair to interpolate between.
## Lower = less input lag on the big screen; a late snapshot then holds the last pose for a moment.
const INTERP_DELAY_MS: float = 1300.0 / float(Protocol.TICK_RATE_HZ)
const MAX_BUFFER: int = 30
const TELEPORT_M: float = 3.0
const PROJECTILE_Y: float = 1.0
const PROJECTILE_SIZE: float = 0.9
## A thrown bomb (`&`) flies in an arc this high at mid-range. Decoration only: the server simulates it flat.
const BOMB_ARC_M: float = 2.2
const MAX_GLYPHS: int = 400
## The aim indicator follows the NEWEST snapshot, not the delayed interpolation (a thumb must see its aim at
## once; the line still starts at the interpolated fighter). This smooths the 20 Hz steps: per second rate.
const AIM_FOLLOW_HZ: float = 30.0

## Attacks that stay on the field instead of flying (they come in `snapshot.projectiles` too): Idea's laser,
## Air's tornado, Gopher's slash and Grip's ground slam. Drawn from the attack's geometry, not as a flying glyph.
const LaserView: GDScript = preload("res://scripts/laser_view.gd")
const TornadoView: GDScript = preload("res://scripts/tornado_view.gd")
const SlashView: GDScript = preload("res://scripts/slash_view.gd")
const QuakeView: GDScript = preload("res://scripts/quake_view.gd")
## The cone attack whose ground stays broken (data/attacks.json `effect.id`).
const EFFECT_QUAKE: String = "quake"
## The cone attack that is drawn from its `fx: chain` arcs (FxLayer), not from its zone: Storm's lightning.
const EFFECT_CHAIN: String = "chain"
## The `fx: stun` text the server sends for a knock-up; `value` = how long, in ms.
const KNOCK_UP_TEXT: String = "Knock-up!"
## Flying shots as real objects (wood, stone, ice, a snake...) instead of the neon drawing.
const NatureShot = preload("res://scripts/nature_shot.gd")
const SummonView = preload("res://scripts/summon_view.gd")

var camera_basis: Basis = Basis.IDENTITY
## PlayerId -> display name (from `lobby`).
var names: Dictionary = {}
## Latest `timeLeft` in ms (interpolated with the render time), -1 before any snapshot.
var time_left_ms: float = -1.0
## Latest players of the rendered snapshot (id -> Dictionary), for the HUD.
var current_players: Dictionary = {}
## Latest players of the newest snapshot that had any (id -> Dictionary). Kept after the round ends so the
## results screen can read colours, teams and `scale`; cleared with the round.
var last_players: Dictionary = {}
## True while the snapshots carry `enemies` (Bug Swarm), even when no bug is alive right now.
var has_enemies: bool = false

var _buffer: Array[Dictionary] = []
var _glyphs: Dictionary = {}        ## glyphId -> { mesh, shape, color, playerId }
var _glyph_order: Array[String] = []
var _players: Dictionary = {}       ## PlayerId -> CharacterView
var _projectiles: Dictionary = {}   ## projectile id -> Node3D
var _pickups: Dictionary = {}       ## pickup id -> Node3D
var _traps: Dictionary = {}         ## trap id -> Node3D
var _enemies: Dictionary = {}       ## enemy id -> EnemyView
var _summons: Dictionary = {}       ## summon id -> SummonView (Py's snakes)
var _drops: Dictionary = {}         ## drop id -> Node3D (Bug Swarm items and healing orbs)
var _aim_shown: Dictionary = {}     ## PlayerId -> smoothed aim angle on screen (absent = not aiming)


# --- input from Net ------------------------------------------------------------------

func on_glyph(d: Dictionary) -> void:
	var id: String = str(d.get("id", ""))
	if id == "" or _glyphs.has(id):
		return
	var glyph: Variant = d.get("glyph", {})
	var strokes: Variant = (glyph as Dictionary).get("strokes", []) if glyph is Dictionary else []
	var color: Color = parse_color(d.get("color", "#ffffff"))
	_glyphs[id] = {
		"mesh": GlyphMesh.build(strokes if strokes is Array else [], color),
		"shape": str(d.get("shape", "")),
		"color": color,
		"playerId": str(d.get("playerId", "")),
	}
	_glyph_order.append(id)
	while _glyph_order.size() > MAX_GLYPHS:
		_glyphs.erase(_glyph_order.pop_front())


func on_snapshot(d: Dictionary) -> void:
	var t: float = float(d.get("t", 0.0))
	if not _buffer.is_empty() and t <= float(_buffer[_buffer.size() - 1]["t"]):
		if t < float(_buffer[_buffer.size() - 1]["t"]) - 5000.0:
			_buffer.clear()  # the server restarted or its clock jumped back
		else:
			return  # duplicate / out of order
	_buffer.append({
		"t": t,
		"timeLeft": float(d.get("timeLeft", 0.0)),
		"players": _index(d.get("players", [])),
		"projectiles": _index(d.get("projectiles", [])),
		"pickups": _index(d.get("pickups", [])),
		"traps": _index(d.get("traps", [])),
		"enemies": _index(d.get("enemies", [])),
		"summons": _index(d.get("summons", [])),
		"drops": _index(d.get("drops", [])),
	})
	has_enemies = d.has("enemies")
	var players: Dictionary = _buffer[_buffer.size() - 1]["players"]
	if not players.is_empty():
		last_players = players
	while _buffer.size() > MAX_BUFFER:
		_buffer.pop_front()


## A knock-up (Grip's slam) throws the fighter or bug into the air for as long as the server says.
func on_fx(d: Dictionary) -> void:
	if str(d.get("type", "")) != Protocol.FX_STUN or str(d.get("text", "")) != KNOCK_UP_TEXT or d.get("value") == null:
		return
	var id: String = str(d.get("playerId", ""))
	var seconds: float = float(d.get("value", 0.0)) / 1000.0
	if _players.has(id):
		(_players[id] as CharacterView).knock_up(seconds)
	elif _enemies.has(id):
		(_enemies[id] as EnemyView).knock_up(seconds)


func on_lobby(d: Dictionary) -> void:
	var list: Variant = d.get("players", [])
	if not list is Array:
		return
	for p: Variant in list:
		if p is Dictionary:
			names[str((p as Dictionary).get("id", ""))] = str((p as Dictionary).get("name", ""))
	for id: String in _players:
		(_players[id] as CharacterView).set_display_name(display_name(id, ""))


## The winners cheer: the first in the ranking, or in a team mode everyone on the winning team.
func on_round_end(d: Dictionary) -> void:
	var ranking: Variant = d.get("ranking", [])
	if not ranking is Array or (ranking as Array).is_empty():
		return
	var teams: Variant = d.get("teams", [])
	var by_team: bool = teams is Array and not (teams as Array).is_empty() and (teams as Array)[0] is Dictionary
	for i: int in range((ranking as Array).size()):
		var row: Variant = (ranking as Array)[i]
		if not row is Dictionary:
			continue
		var won: bool = i == 0
		if by_team:
			won = row.get("team") != null and int(row.get("team")) == int(((teams as Array)[0] as Dictionary).get("team", -1))
		var view: CharacterView = _players.get(str((row as Dictionary).get("id", "")))
		if won and view != null:
			view.set_cheering(true)


## Round over or new round: forget everything that belonged to it.
func clear_round() -> void:
	_buffer.clear()
	time_left_ms = -1.0
	current_players = {}
	last_players = {}
	has_enemies = false
	_glyphs.clear()
	_glyph_order.clear()
	for dict: Dictionary in [_players, _projectiles, _pickups, _traps, _enemies, _summons, _drops]:
		for node: Variant in dict.values():
			(node as Node).queue_free()
		dict.clear()


func has_snapshot() -> bool:
	return not _buffer.is_empty()


func display_name(id: String, character: String) -> String:
	var n: String = str(names.get(id, ""))
	if n != "":
		return n
	return Config.character_name(character) if character != "" else id


## True for an id that belongs to a person in the round (lobby or snapshot), false for e.g. a Bug Swarm bug.
func is_player(id: String) -> bool:
	return names.has(id) or _players.has(id) or last_players.has(id)


## Where a fighter or a bug stands on screen right now, or null when it is not on the field.
func body_position(id: String) -> Variant:
	if _players.has(id):
		return (_players[id] as Node3D).position
	if _enemies.has(id):
		return (_enemies[id] as Node3D).position
	if _summons.has(id):
		return (_summons[id] as Node3D).position
	return null


## Alive fighter positions, for the camera's zoom-to-fit.
func focus_points() -> PackedVector3Array:
	var pts: PackedVector3Array = PackedVector3Array()
	for id: String in _players:
		var view: CharacterView = _players[id]
		if view.visible and str((current_players.get(id, {}) as Dictionary).get("state", "")) != Protocol.STATE_DEAD:
			pts.append(view.position)
	return pts


## Where the grass should part: every fighter on screen (alive or not, a body lies in the grass too) and every
## enemy.
func grass_movers() -> PackedVector3Array:
	var pts: PackedVector3Array = PackedVector3Array()
	for view: Variant in _players.values():
		if (view as Node3D).visible:
			pts.append((view as Node3D).position)
	for view: Variant in _enemies.values():
		if is_instance_valid(view) and (view as Node3D).visible:
			pts.append((view as Node3D).position)
	return pts

# --- rendering ---------------------------------------------------------------------------

func _process(delta: float) -> void:
	if _buffer.is_empty():
		return
	var render_t: float = Net.server_now_ms() - INTERP_DELAY_MS
	# Find s0 <= render_t < s1; keep one snapshot older than render_t.
	while _buffer.size() > 2 and float(_buffer[1]["t"]) <= render_t:
		_buffer.pop_front()
	var s0: Dictionary = _buffer[0]
	var s1: Dictionary = _buffer[1] if _buffer.size() > 1 else s0
	var t0: float = float(s0["t"])
	var t1: float = float(s1["t"])
	var alpha: float = 0.0
	if t1 > t0:
		alpha = clampf((render_t - t0) / (t1 - t0), 0.0, 1.0)
	elif render_t >= t0:
		alpha = 1.0

	time_left_ms = lerpf(float(s0["timeLeft"]), float(s1["timeLeft"]), alpha)
	current_players = s0["players"]
	_render_players(s0["players"], s1["players"], (_buffer.back() as Dictionary)["players"], alpha, delta)
	_render_projectiles(s0["projectiles"], s1["projectiles"], alpha, delta)
	_render_static(_pickups, s0["pickups"], _make_pickup)
	_render_static(_traps, s0["traps"], _make_trap)
	_render_enemies(s0["enemies"], s1["enemies"], alpha)
	_render_summons(s0["summons"], s1["summons"], alpha, delta)
	_render_drops(s0["drops"], s1["drops"], alpha)


func _render_players(p0s: Dictionary, p1s: Dictionary, newest: Dictionary, alpha: float, delta: float) -> void:
	for id: String in _players.keys():
		if not p0s.has(id):
			(_players[id] as Node).queue_free()
			_players.erase(id)
			_aim_shown.erase(id)
	for id: String in p0s:
		var a: Dictionary = p0s[id]
		var b: Dictionary = p1s.get(id, a)
		var color: Color = parse_color(a.get("color", "#ffffff"))
		var view: CharacterView = _players.get(id)
		if view == null:
			view = CharacterView.new()
			add_child(view)
			view.setup(id, color, camera_basis)
			view.set_display_name(display_name(id, str(a.get("character", ""))))
			_players[id] = view
		view.set_character(str(a.get("character", "")))
		if view.color != color:
			view.set_color(color)
		view.set_size(float(a.get("scale", 1.0)) if a.get("scale") != null else 1.0)

		var pa: Vector3 = Vector3(float(a.get("x", 0.0)), 0.0, float(a.get("z", 0.0)))
		var pb: Vector3 = Vector3(float(b.get("x", 0.0)), 0.0, float(b.get("z", 0.0)))
		var pos: Vector3 = pa.lerp(pb, alpha) if pa.distance_to(pb) < TELEPORT_M else (pa if alpha < 0.5 else pb)
		var rot: float = lerp_angle(float(a.get("rot", 0.0)), float(b.get("rot", 0.0)), alpha)
		var hp: float = lerpf(float(a.get("hp", 0.0)), float(b.get("hp", 0.0)), alpha)

		var loaded: Array = []
		var next_shape: String = ""
		var loaded_list: Variant = a.get("loaded", [])
		if loaded_list is Array:
			for entry: Variant in loaded_list:
				if not entry is Dictionary or loaded.size() >= CharacterView.MAX_SHOWN_LOADED:
					continue
				var glyph_id: String = str((entry as Dictionary).get("glyphId", ""))
				var g: Dictionary = _glyphs.get(glyph_id, {})
				if loaded.is_empty():
					# The snapshot names the next attack; the glyph is only its drawing.
					next_shape = str((entry as Dictionary).get("shape", g.get("shape", "")))
				loaded.append({
					"mesh": g.get("mesh"),
					"symbol": Config.attack_symbol(str((entry as Dictionary).get("shape", g.get("shape", "")))),
					"charges": int((entry as Dictionary).get("charges", 0)),
				})
		view.apply(pos, rot, hp, float(a.get("maxHp", 100.0)), str(a.get("state", Protocol.STATE_ALIVE)), loaded, delta)

		var n: Dictionary = newest.get(id, b)
		var has_aim: bool = n.has("aim") and n.get("aim") != null
		var aim_angle: float = 0.0
		if has_aim:
			var target: float = float(n["aim"])
			# A new aim snaps; a moving one glides toward the newest angle.
			aim_angle = target if not _aim_shown.has(id) else lerp_angle(float(_aim_shown[id]), target, 1.0 - exp(-AIM_FOLLOW_HZ * delta))
			_aim_shown[id] = aim_angle
		else:
			_aim_shown.erase(id)
		# The indicator is the next attack's real geometry. Unknown next attack = nothing to draw.
		var aim_shape: Dictionary = Config.aim_shape(next_shape) if next_shape != "" else {}
		view.update_aim(has_aim and str(a.get("state", "")) != Protocol.STATE_DEAD, aim_angle, aim_shape, delta)


## Bug Swarm bugs: interpolated exactly like the fighters, removed when they leave the snapshot.
func _render_enemies(e0s: Dictionary, e1s: Dictionary, alpha: float) -> void:
	for id: String in _enemies.keys():
		if not e0s.has(id):
			(_enemies[id] as Node).queue_free()
			_enemies.erase(id)
	for id: String in e0s:
		var a: Dictionary = e0s[id]
		var b: Dictionary = e1s.get(id, a)
		var view: EnemyView = _enemies.get(id)
		if view == null:
			view = EnemyView.new()
			add_child(view)
			view.setup(id, camera_basis)
			_enemies[id] = view
		var pa: Vector3 = Vector3(float(a.get("x", 0.0)), 0.0, float(a.get("z", 0.0)))
		var pb: Vector3 = Vector3(float(b.get("x", 0.0)), 0.0, float(b.get("z", 0.0)))
		var pos: Vector3 = pa.lerp(pb, alpha) if pa.distance_to(pb) < TELEPORT_M else (pa if alpha < 0.5 else pb)
		var rot: float = lerp_angle(float(a.get("rot", 0.0)), float(b.get("rot", 0.0)), alpha)
		var hp: float = lerpf(float(a.get("hp", 0.0)), float(b.get("hp", 0.0)), alpha)
		view.apply(pos, rot, hp, float(a.get("maxHp", 1.0)))


## Summoned creatures (Py's snakes): interpolated like the bugs, removed when they leave the snapshot.
func _render_summons(s0s: Dictionary, s1s: Dictionary, alpha: float, delta: float) -> void:
	for id: String in _summons.keys():
		if not s0s.has(id):
			(_summons[id] as Node).queue_free()
			_summons.erase(id)
	for id: String in s0s:
		var a: Dictionary = s0s[id]
		var b: Dictionary = s1s.get(id, a)
		var view: Node3D = _summons.get(id)
		if view == null:
			var owner_view: CharacterView = _players.get(str(a.get("ownerId", "")))
			view = SummonView.new()
			add_child(view)
			view.call("setup", id, owner_view.color if owner_view != null else Color.WHITE, camera_basis)
			_summons[id] = view
			if owner_view != null:
				owner_view.play_cast()
		var pa: Vector3 = Vector3(float(a.get("x", 0.0)), 0.0, float(a.get("z", 0.0)))
		var pb: Vector3 = Vector3(float(b.get("x", 0.0)), 0.0, float(b.get("z", 0.0)))
		var pos: Vector3 = pa.lerp(pb, alpha) if pa.distance_to(pb) < TELEPORT_M else (pa if alpha < 0.5 else pb)
		var rot: float = lerp_angle(float(a.get("rot", 0.0)), float(b.get("rot", 0.0)), alpha)
		var hp: float = lerpf(float(a.get("hp", 0.0)), float(b.get("hp", 0.0)), alpha)
		view.call("apply", pos, rot, hp, float(a.get("maxHp", 1.0)), delta)


func _render_projectiles(p0s: Dictionary, p1s: Dictionary, alpha: float, delta: float) -> void:
	for id: String in _projectiles.keys():
		if not p0s.has(id):
			var gone: Node = _projectiles[id]
			if gone.has_method("release"):
				gone.call("release")  # broken ground stays a while and removes itself
			else:
				gone.queue_free()
			_projectiles.erase(id)
	for id: String in p0s:
		var a: Dictionary = p0s[id]
		var b: Dictionary = p1s.get(id, a)
		var kind: String = Config.geometry_type(str(a.get("shape", "")))
		if kind == "cone" and Config.effect_id(str(a.get("shape", ""))) == EFFECT_CHAIN:
			# Nothing to draw here: only remember it, so its owner casts once.
			if not _projectiles.has(id):
				var cast: Node3D = Node3D.new()
				add_child(cast)
				_projectiles[id] = cast
				var caster: CharacterView = _players.get(str(a.get("ownerId", "")))
				if caster != null:
					caster.play_cast()
			continue
		if kind == "beam" or kind == "spin" or kind == "cone":
			_render_zone(id, kind, a, b, alpha, delta)
			continue
		var node: Node3D = _projectiles.get(id)
		if node == null:
			node = _make_projectile(a)
			add_child(node)
			_projectiles[id] = node
		var pa: Vector3 = Vector3(float(a.get("x", 0.0)), PROJECTILE_Y, float(a.get("z", 0.0)))
		var pb: Vector3 = Vector3(float(b.get("x", 0.0)), PROJECTILE_Y, float(b.get("z", 0.0)))
		node.position = pa.lerp(pb, alpha) if pa.distance_to(pb) < TELEPORT_M else pb
		if not a.has("kind"):
			node.position.y += _arc_height(node, str(a.get("shape", "")))
		var rot: float = lerp_angle(float(a.get("rot", 0.0)), float(b.get("rot", 0.0)), alpha)
		if node.has_meta("nature"):
			# A real object: it faces where it flies (local +x) and animates itself.
			node.rotation = Vector3(0.0, -rot, 0.0)
			node.call("animate", delta)
			continue
		# Face the flight direction: in the camera plane (always readable), the glyph's right side
		# points where the projectile is going on screen.
		var dir_cam: Vector3 = camera_basis.inverse() * Vector3(cos(rot), 0.0, sin(rot))
		var phi: float = atan2(dir_cam.y, dir_cam.x)
		var grow: float = minf(1.0, float(node.get_meta("age", 0.0)) / 0.08)
		node.set_meta("age", float(node.get_meta("age", 0.0)) + delta)
		node.basis = (camera_basis * Basis(Vector3.BACK, phi)).scaled(Vector3.ONE * PROJECTILE_SIZE * maxf(grow, 0.2))


## A laser, tornado, slash or ground slam. It is drawn at its owner's rendered position, so it moves exactly with
## the fighter; a laser ends where the server says (its range or the first obstacle). Broken ground stays put.
func _render_zone(id: String, kind: String, a: Dictionary, b: Dictionary, alpha: float, delta: float) -> void:
	var shape: String = str(a.get("shape", ""))
	var owner_view: CharacterView = _players.get(str(a.get("ownerId", "")))
	var at: Vector3 = Vector3(float(a.get("x", 0.0)), 0.0, float(a.get("z", 0.0)))
	var at_next: Vector3 = Vector3(float(b.get("x", 0.0)), 0.0, float(b.get("z", 0.0)))
	var spot: Vector3 = at.lerp(at_next, alpha) if at.distance_to(at_next) < TELEPORT_M else at_next
	var origin: Vector3 = owner_view.position if owner_view != null else spot
	var color: Color = owner_view.color if owner_view != null else Color.WHITE
	var node: Node3D = _projectiles.get(id)
	if node == null:
		var quake: bool = kind == "cone" and Config.effect_id(shape) == EFFECT_QUAKE
		var script: GDScript = LaserView if kind == "beam" else (TornadoView if kind == "spin" else (QuakeView if quake else SlashView))
		var geometry: Dictionary = Config.geometry(shape)
		if quake:
			geometry = geometry.merged({"crackMs": Config.effect_param(shape, "crackMs", 4000.0)})
		node = script.new()
		add_child(node)
		node.call("setup", color, geometry)
		_projectiles[id] = node
		if owner_view != null:
			if quake:
				owner_view.play_slam()
			else:
				owner_view.play_cast()
	match kind:
		"beam":
			# The end moves with the owner: keep the server's beam vector, start it at the rendered fighter.
			var owner_at: Vector3 = spot
			var p: Dictionary = current_players.get(str(a.get("ownerId", "")), {})
			if not p.is_empty():
				owner_at = Vector3(float(p.get("x", spot.x)), 0.0, float(p.get("z", spot.z)))
			var reach: Vector3 = at - owner_at  # same snapshot as the owner's position
			node.call("update_beam", origin, origin + reach, delta)
		"spin":
			node.call("update_spin", origin, delta)
		_:
			node.call("update_slash", origin, lerp_angle(float(a.get("rot", 0.0)), float(b.get("rot", 0.0)), alpha), delta)


## Height of a bomb's throw arc over the ground path: 0 at the hand, BOMB_ARC_M halfway, 0 where it lands.
## Other projectiles fly flat (0).
func _arc_height(node: Node3D, shape: String) -> float:
	if Config.blast_radius(shape) <= 0.0:
		return 0.0
	var reach: float = Config.projectile_range(shape)
	if reach <= 0.0:
		return 0.0
	if not node.has_meta("start"):
		node.set_meta("start", Vector2(node.position.x, node.position.z))
	var start: Vector2 = node.get_meta("start")
	var t: float = clampf(start.distance_to(Vector2(node.position.x, node.position.z)) / reach, 0.0, 1.0)
	return BOMB_ARC_M * sin(PI * t)


func _make_projectile(p: Dictionary) -> Node3D:
	var shape: String = str(p.get("shape", ""))
	var shooter: CharacterView = _players.get(str(p.get("ownerId", "")))
	if shooter != null and str(p.get("kind", "")) != Protocol.PROJECTILE_ROCKET:
		shooter.play_cast()
	if NatureShot.has_model(shape):
		var owner_view: CharacterView = _players.get(str(p.get("ownerId", "")))
		var shot: Node3D = NatureShot.new()
		shot.call("setup", shape, owner_view.color if owner_view != null else Color.WHITE)
		shot.set_meta("nature", true)
		return shot
	var node: Node3D = Node3D.new()
	if str(p.get("kind", "")) == Protocol.PROJECTILE_ROCKET:
		# An item's shot, not a drawing: a small glowing dart. Its +x is the flight direction, like a glyph's.
		var dart: MeshInstance3D = MeshInstance3D.new()
		var cone: CylinderMesh = CylinderMesh.new()
		cone.top_radius = 0.0
		cone.bottom_radius = 0.14
		cone.height = 0.6
		dart.mesh = cone
		dart.rotation = Vector3(0.0, 0.0, -PI / 2.0)
		dart.material_override = _glow(Color(2.4, 0.9, 0.3))
		dart.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		node.add_child(dart)
		return node
	var g: Dictionary = _glyphs.get(str(p.get("glyphId", "")), {})
	if g.has("mesh"):
		var m: MeshInstance3D = MeshInstance3D.new()
		m.mesh = g["mesh"]
		m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON  # a flying shot throws a shadow on the arena
		node.add_child(m)
	else:
		# Glyph never received (screen joined mid-round): show the attack symbol instead.
		var owner_view: CharacterView = _players.get(str(p.get("ownerId", "")))
		var l: Label3D = Label3D.new()
		l.text = Config.attack_symbol(str(p.get("shape", "")))
		l.font_size = 128
		l.pixel_size = 0.006
		l.shaded = false
		l.double_sided = true
		var c: Color = owner_view.color if owner_view != null else Color.WHITE
		l.modulate = Color(c.r * 2.0, c.g * 2.0, c.b * 2.0)
		node.add_child(l)
	return node


func _render_static(nodes: Dictionary, items: Dictionary, make: Callable) -> void:
	for id: String in nodes.keys():
		if not items.has(id):
			(nodes[id] as Node).queue_free()
			nodes.erase(id)
	for id: String in items:
		var it: Dictionary = items[id]
		if not nodes.has(id):
			var n: Node3D = make.call(it)
			add_child(n)
			nodes[id] = n
		(nodes[id] as Node3D).position = Vector3(float(it.get("x", 0.0)), 0.0, float(it.get("z", 0.0)))


## Bug Swarm drops: an item glides to its owner, a healing orb lies where the bug died.
func _render_drops(d0s: Dictionary, d1s: Dictionary, alpha: float) -> void:
	for id: String in _drops.keys():
		if not d0s.has(id):
			(_drops[id] as Node).queue_free()
			_drops.erase(id)
	for id: String in d0s:
		var a: Dictionary = d0s[id]
		var b: Dictionary = d1s.get(id, a)
		if not _drops.has(id):
			var n: Node3D = _make_drop(a)
			add_child(n)
			_drops[id] = n
		var pa: Vector3 = Vector3(float(a.get("x", 0.0)), 0.0, float(a.get("z", 0.0)))
		var pb: Vector3 = Vector3(float(b.get("x", 0.0)), 0.0, float(b.get("z", 0.0)))
		(_drops[id] as Node3D).position = pa.lerp(pb, alpha)


## A healing orb is a green ball; an item is a small spinning box in its owner's colour, with its name.
func _make_drop(it: Dictionary) -> Node3D:
	var root: Node3D = Node3D.new()
	var type: String = str(it.get("type", ""))
	var body: MeshInstance3D = MeshInstance3D.new()
	body.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	if type == Protocol.DROP_HEAL_ORB:
		var ball: SphereMesh = SphereMesh.new()
		ball.radius = 0.28
		ball.height = 0.56
		body.mesh = ball
		body.material_override = _glow(Color(0.4, 2.2, 0.9))
		body.position.y = 0.45
		root.add_child(body)
		var bob: Tween = body.create_tween().set_loops()
		bob.tween_property(body, "position:y", 0.7, 0.6).set_trans(Tween.TRANS_SINE)
		bob.tween_property(body, "position:y", 0.45, 0.6).set_trans(Tween.TRANS_SINE)
		return root
	var owner_view: CharacterView = _players.get(str(it.get("ownerId", "")))
	var c: Color = owner_view.color if owner_view != null else Color(1.0, 0.85, 0.3)
	var mesh: BoxMesh = BoxMesh.new()
	mesh.size = Vector3(0.4, 0.4, 0.4)
	body.mesh = mesh
	body.material_override = _glow(Color(c.r * 1.8, c.g * 1.8, c.b * 1.8))
	body.position.y = 0.7
	body.rotation = Vector3(0.6, 0.0, 0.6)
	root.add_child(body)
	var spin: Tween = body.create_tween().set_loops()
	spin.tween_property(body, "rotation:y", TAU, 1.2).from(0.0)
	var l: Label3D = Label3D.new()
	l.text = type.replace("_", " ")
	l.font_size = 40
	l.pixel_size = 0.006
	l.outline_size = 12
	l.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	l.no_depth_test = true
	l.position.y = 1.25
	root.add_child(l)
	return root


static func _glow(color: Color) -> StandardMaterial3D:
	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = color
	return mat


## Placeholder pickup (T7 will style these): a glowing spinning box with its name.
func _make_pickup(it: Dictionary) -> Node3D:
	var root: Node3D = Node3D.new()
	var box: MeshInstance3D = MeshInstance3D.new()
	var mesh: BoxMesh = BoxMesh.new()
	mesh.size = Vector3(0.5, 0.5, 0.5)
	box.mesh = mesh
	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = Color(2.0, 1.6, 0.4)
	box.material_override = mat
	box.position.y = 0.6
	box.rotation = Vector3(0.6, 0.0, 0.6)
	root.add_child(box)
	var tween: Tween = box.create_tween().set_loops()
	tween.tween_property(box, "rotation:y", TAU, 2.0).from(0.0)
	var l: Label3D = Label3D.new()
	l.text = str(it.get("type", "")).replace("_", " ")
	l.font_size = 48
	l.pixel_size = 0.006
	l.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	l.position.y = 1.2
	root.add_child(l)
	return root


## Traps in the nature style: Grip's wall is a stack of logs, Py's trap is a coiled snake. A thin band in the
## owner's colour says whose it is. Lit by the sun, casting shadows.
func _make_trap(it: Dictionary) -> Node3D:
	var root: Node3D = Node3D.new()
	var owner_view: CharacterView = _players.get(str(it.get("ownerId", "")))
	var c: Color = owner_view.color if owner_view != null else Color.WHITE
	if str(it.get("type", "")) == "wall":
		var bark: StandardMaterial3D = _shaded(Color("#6b4a2b"), 0.95)
		var cut: StandardMaterial3D = _shaded(Color("#c9a874"), 0.8)
		for i: int in range(3):
			var wood: MeshInstance3D = MeshInstance3D.new()
			var cyl: CylinderMesh = CylinderMesh.new()
			cyl.top_radius = 0.2
			cyl.bottom_radius = 0.2
			cyl.height = 3.0
			cyl.radial_segments = 10
			wood.mesh = cyl
			wood.material_override = bark
			wood.rotation.x = PI * 0.5  # lying along z
			wood.position = Vector3(0.0, 0.2 + float(i) * 0.38, 0.0)
			wood.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
			root.add_child(wood)
			for end: float in [-1.5, 1.5]:
				var ring: MeshInstance3D = MeshInstance3D.new()
				var disc: CylinderMesh = CylinderMesh.new()
				disc.top_radius = 0.19
				disc.bottom_radius = 0.19
				disc.height = 0.02
				ring.mesh = disc
				ring.material_override = cut
				ring.rotation.x = PI * 0.5
				ring.position = Vector3(0.0, wood.position.y, end)
				root.add_child(ring)
		var band: MeshInstance3D = MeshInstance3D.new()
		var band_mesh: BoxMesh = BoxMesh.new()
		band_mesh.size = Vector3(0.44, 1.15, 0.08)
		band.mesh = band_mesh
		band.material_override = _shaded(c, 0.7)
		band.position.y = 0.58
		root.add_child(band)
	else:
		var skin: StandardMaterial3D = _shaded(Color("#4f7d2b"), 0.6)
		var coil: MeshInstance3D = MeshInstance3D.new()
		var torus: TorusMesh = TorusMesh.new()
		torus.inner_radius = 0.42
		torus.outer_radius = 0.62
		coil.mesh = torus
		coil.material_override = skin
		coil.scale = Vector3(1.0, 0.8, 1.0)
		coil.position.y = 0.08
		coil.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		root.add_child(coil)
		var inner: MeshInstance3D = MeshInstance3D.new()
		var inner_torus: TorusMesh = TorusMesh.new()
		inner_torus.inner_radius = 0.18
		inner_torus.outer_radius = 0.36
		inner.mesh = inner_torus
		inner.material_override = _shaded(Color("#5c8e33"), 0.6)
		inner.position.y = 0.2
		inner.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		root.add_child(inner)
		var head: MeshInstance3D = MeshInstance3D.new()
		var sphere: SphereMesh = SphereMesh.new()
		sphere.radius = 0.12
		sphere.height = 0.2
		head.mesh = sphere
		head.material_override = skin
		head.position = Vector3(0.0, 0.36, 0.0)
		head.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		root.add_child(head)
		var collar: MeshInstance3D = MeshInstance3D.new()
		var collar_mesh: TorusMesh = TorusMesh.new()
		collar_mesh.inner_radius = 0.1
		collar_mesh.outer_radius = 0.14
		collar.mesh = collar_mesh
		collar.material_override = _shaded(c, 0.7)
		collar.position.y = 0.28
		root.add_child(collar)
	return root


static func _shaded(color: Color, roughness: float) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.albedo_color = color
	m.roughness = roughness
	return m


# --- helpers ---------------------------------------------------------------------------------

static func parse_color(value: Variant) -> Color:
	var s: String = str(value)
	return Color.html(s) if Color.html_is_valid(s) else Color.WHITE


static func _index(list: Variant) -> Dictionary:
	var out: Dictionary = {}
	if list is Array:
		for item: Variant in list:
			if item is Dictionary:
				out[str((item as Dictionary).get("id", ""))] = item
	return out
