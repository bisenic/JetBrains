class_name EnemyView
extends Node3D
## A Bug Swarm bug on the big screen: a tick, a mosquito or a titan (`snapshot.enemies[].kind`), with a tiny HP
## bar. The model and all of its movement are in BugRig; this places it, feeds it how the bug moved since the
## last frame and what the server says it is doing (`act`), and adds what belongs to the ground rather than the
## body: a mosquito's flying height, a titan's warning lane and the dust of its charge, the black dust of a death.
## Pure view: WorldView feeds it interpolated snapshot values.

const LANE_SHADER: Shader = preload("res://shaders/charge_lane.gdshader")
const DEFAULT_KIND: String = "tick"
const HP_W: float = 0.7
const HP_H: float = 0.09
## How high a knock-up throws the bug (m).
const KNOCK_UP_M: float = 0.8
## A bug that walks in grows to full size in this many seconds.
const GROW_S: float = 0.25
## A mosquito hovers this high, and this high while it crosses rock (m). It rises and sinks at `CLIMB_HZ`.
const HOVER_M: float = 1.25
const HOVER_OVER_ROCK_M: float = 4.4
const CLIMB_HZ: float = 3.0
## A squashed bug crumbles for this long, then its dust hangs for a moment more.
const CRUMBLE_S: float = 1.1
const DUST_S: float = 1.3

static var _shared: Dictionary = {}

var kind: String = DEFAULT_KIND
var _body: Node3D            ## turns with the bug; a knock-up and the hover lift it
var _rig: BugRig
var _radius: float = 0.5     ## the bug's body on the server (m)
var _size: float = 1.0       ## metres per model unit
var _hp_root: Node3D
var _hp_fg: MeshInstance3D
var _last_pos: Vector3 = Vector3.INF
var _last_yaw: float = 0.0
var _last_hp: float = -1.0
var _age: float = 0.0
var _hover: float = 0.0
var _hop_y: float = 0.0
var _hop: Tween
var _act: String = ""
var _act_age: float = 0.0
var _lane: MeshInstance3D
var _lane_mat: ShaderMaterial
var _lane_fade: float = 0.0
var _trail: CPUParticles3D
var _dead: bool = false


static func _flat(c: Color, priority: int) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.albedo_color = c
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.no_depth_test = true
	m.render_priority = priority
	return m


static func _assets() -> Dictionary:
	if not _shared.is_empty():
		return _shared
	var hp_bg: QuadMesh = QuadMesh.new()
	hp_bg.size = Vector2(HP_W + 0.04, HP_H + 0.04)
	var hp_fg: QuadMesh = QuadMesh.new()
	hp_fg.size = Vector2(HP_W, HP_H)
	# A soft round puff: the pale dust behind a charging titan.
	var soft: GradientTexture2D = GradientTexture2D.new()
	var falloff: Gradient = Gradient.new()
	falloff.set_color(0, Color(1, 1, 1, 1))
	falloff.set_color(1, Color(1, 1, 1, 0))
	soft.gradient = falloff
	soft.fill = GradientTexture2D.FILL_RADIAL
	soft.fill_from = Vector2(0.5, 0.5)
	soft.fill_to = Vector2(1.0, 0.5)
	soft.width = 64
	soft.height = 64
	var puff_mat: StandardMaterial3D = StandardMaterial3D.new()
	puff_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	puff_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	puff_mat.albedo_texture = soft
	puff_mat.vertex_color_use_as_albedo = true
	puff_mat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	puff_mat.billboard_keep_scale = true
	var puff: QuadMesh = QuadMesh.new()
	puff.size = Vector2(1.0, 1.0)
	puff.material = puff_mat
	# Dust swells as it rises and thins out to nothing.
	var swell: Curve = Curve.new()
	swell.add_point(Vector2(0.0, 0.35))
	swell.add_point(Vector2(0.4, 1.0))
	swell.add_point(Vector2(1.0, 1.3))
	var pale: Gradient = Gradient.new()
	pale.set_color(0, Color(0.74, 0.68, 0.56, 0.6))
	pale.set_color(1, Color(0.74, 0.68, 0.56, 0.0))
	var lane: PlaneMesh = PlaneMesh.new()
	lane.size = Vector2(1.0, 1.0)
	# Ash: a small black flake that always faces the camera and shrinks away.
	var speck_mat: StandardMaterial3D = StandardMaterial3D.new()
	speck_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	speck_mat.albedo_color = Color(0.02, 0.02, 0.025)
	speck_mat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	speck_mat.billboard_keep_scale = true
	var speck: QuadMesh = QuadMesh.new()
	speck.size = Vector2(0.045, 0.045)
	speck.material = speck_mat
	var shrink: Curve = Curve.new()
	shrink.add_point(Vector2(0.0, 1.0))
	shrink.add_point(Vector2(0.6, 0.8))
	shrink.add_point(Vector2(1.0, 0.0))
	_shared = {
		"speck": speck, "shrink": shrink,
		"hp_bg": hp_bg, "hp_fg": hp_fg, "hp_bg_mat": _flat(Color(0.05, 0.05, 0.06), 1), "hp_fg_mat": _flat(Color("#d9534f"), 2),
		"puff": puff, "swell": swell, "pale": pale, "lane": lane,
	}
	return _shared


static func _part(mesh: Mesh, mat: Material, parent: Node3D, pos: Vector3) -> MeshInstance3D:
	var mi: MeshInstance3D = MeshInstance3D.new()
	mi.mesh = mesh
	mi.material_override = mat
	mi.position = pos
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(mi)
	return mi


## `bug_kind` = `snapshot.enemies[].kind`; "" (a practice dummy) is drawn as a tick.
func setup(id: String, bug_kind: String, camera_basis: Basis) -> void:
	name = "Enemy_" + id
	kind = bug_kind if BugRig.has_model(bug_kind) else DEFAULT_KIND
	var a: Dictionary = _assets()
	# The body is as big as the server says this kind is (`<kind>Scale` in the Bug Swarm params).
	_radius = Config.player_radius() * Config.bug_scale(kind)
	_size = _radius * BugRig.size_of(kind)
	_body = Node3D.new()
	add_child(_body)
	_rig = BugRig.create(kind)
	if _rig != null:
		_rig.scale = Vector3.ONE * _size
		_body.add_child(_rig)

	var tall: float = (float(_rig.spec["height"]) if _rig != null else 1.0) * _size
	_hp_root = Node3D.new()
	_hp_root.position.y = tall + 0.3
	_hp_root.basis = camera_basis
	add_child(_hp_root)
	var wide: float = clampf(_radius / 0.45, 0.8, 1.8)
	_hp_root.scale = Vector3(wide, 1.0, 1.0)
	_part(a["hp_bg"], a["hp_bg_mat"], _hp_root, Vector3.ZERO)
	_hp_fg = _part(a["hp_fg"], a["hp_fg_mat"], _hp_root, Vector3(0.0, 0.0, 0.01))


## Turns the HP bar to a camera that moved (the trailer's).
func face_camera(camera_basis: Basis) -> void:
	var size: Vector3 = _hp_root.scale
	_hp_root.basis = camera_basis.orthonormalized()
	_hp_root.scale = size


func is_flyer() -> bool:
	return _rig != null and bool(_rig.spec["flyer"])


## Thrown into the air and back down in `seconds` (the server's knock-up).
func knock_up(seconds: float) -> void:
	if _dead:
		return
	if _hop != null and _hop.is_valid():
		_hop.kill()
	_hop_y = 0.0
	_hop = create_tween()
	_hop.tween_property(self, "_hop_y", KNOCK_UP_M, seconds * 0.5).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	_hop.tween_property(self, "_hop_y", 0.0, seconds * 0.5).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)


func apply(pos: Vector3, rot: float, hp: float, max_hp: float, act: String, delta: float) -> void:
	if _dead:
		return
	_age += delta
	var yaw: float = -rot   # forward is local +x, like every fighter
	var moved: Vector3 = Vector3.ZERO
	var turned: float = 0.0
	if _last_pos != Vector3.INF:
		# How it moved, seen from the bug itself and in the model's own units: that is what its legs walk by.
		moved = (Basis(Vector3.UP, yaw).inverse() * (pos - _last_pos)) / _size
		turned = wrapf(yaw - _last_yaw, -PI, PI)
	_last_pos = pos
	_last_yaw = yaw
	if act != _act:
		_act = act
		_act_age = 0.0
	_act_age += delta

	position = pos
	_body.rotation.y = yaw
	if is_flyer():
		var want: float = HOVER_OVER_ROCK_M if _over_rock(pos) else HOVER_M
		_hover = want if _hover == 0.0 else lerpf(_hover, want, 1.0 - exp(-CLIMB_HZ * delta))
		_body.position.y = _hover + 0.07 * sin(_age * 2.4) + _hop_y
	else:
		_body.position.y = _hop_y
	_body.scale = Vector3.ONE * (0.2 + 0.8 * smoothstep(0.0, GROW_S, _age))
	if _rig != null:
		_rig.animate(delta, moved, turned, act)

	var ratio: float = clampf(hp / max_hp, 0.0, 1.0) if max_hp > 0.0 else 0.0
	_hp_fg.scale.x = maxf(ratio, 0.001)
	_hp_fg.position.x = -HP_W * (1.0 - ratio) * 0.5
	_hp_root.position.y = _body.position.y + (float(_rig.spec["height"]) if _rig != null else 1.0) * _size + 0.3
	if _last_hp >= 0.0 and hp < _last_hp - 0.5 and _rig != null:
		_rig.flash()
	_last_hp = hp

	if kind == "titan":
		_show_lane(act == "windup", delta)
		_show_trail(act == "charge")


## True while the spot is on rock: a mosquito flies up and over.
func _over_rock(pos: Vector3) -> bool:
	var p: Vector2 = Vector2(pos.x, pos.z)
	for o: Variant in Config.obstacles():
		if not o is Dictionary:
			continue
		var d: Dictionary = o
		var a: Vector2 = Vector2(float(d.get("x", 0.0)), float(d.get("z", 0.0)))
		var b: Vector2 = Vector2(float(d.get("toX", a.x)), float(d.get("toZ", a.y)))
		var near: Vector2 = a if a == b else Geometry2D.get_closest_point_to_segment(p, a, b)
		if p.distance_to(near) < float(d.get("radiusM", 0.0)) + _radius:
			return true
	return false


## The warning lane of a titan's charge: as long as the dash, as wide as the titan, filling up while it winds up.
func _show_lane(on: bool, delta: float) -> void:
	if _lane == null:
		if not on:
			return
		_lane_mat = ShaderMaterial.new()
		_lane_mat.shader = LANE_SHADER
		_lane = _part(_assets()["lane"], _lane_mat, _body, Vector3.ZERO)
		var length: float = Config.bug_param("titanChargeM", 8.0)
		var width: float = _radius * 2.0
		_lane.scale = Vector3(length, 1.0, width)
		_lane.position = Vector3(length * 0.5, 0.06, 0.0)
		_lane_mat.set_shader_parameter("aspect", length / width)
	_lane_fade = move_toward(_lane_fade, 1.0 if on else 0.0, delta * (8.0 if on else 5.0))
	_lane.visible = _lane_fade > 0.0
	_lane_mat.set_shader_parameter("fade", _lane_fade)
	if on:
		_lane_mat.set_shader_parameter("fill", clampf(_act_age / (Config.bug_param("titanWindupMs", 800.0) / 1000.0), 0.0, 1.0))


## Dust kicked up behind a charging titan.
func _show_trail(on: bool) -> void:
	if _trail == null:
		if not on:
			return
		var a: Dictionary = _assets()
		_trail = CPUParticles3D.new()
		_trail.mesh = a["puff"]
		_trail.amount = 26
		_trail.lifetime = 0.7
		_trail.local_coords = false
		_trail.emission_shape = CPUParticles3D.EMISSION_SHAPE_BOX
		_trail.emission_box_extents = Vector3(_radius * 0.4, 0.05, _radius * 0.8)
		_trail.direction = Vector3(-1.0, 0.6, 0.0)
		_trail.spread = 30.0
		_trail.initial_velocity_min = 0.8
		_trail.initial_velocity_max = 2.4
		_trail.gravity = Vector3(0.0, 0.6, 0.0)
		_trail.scale_amount_min = 0.5 * _radius
		_trail.scale_amount_max = 1.3 * _radius
		_trail.scale_amount_curve = a["swell"]
		_trail.color_ramp = a["pale"]
		_trail.position = Vector3(-_radius * 0.6, 0.15, 0.0)
		_trail.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_body.add_child(_trail)
	_trail.emitting = on


## Squashed: the body chars and falls apart into tiny black bits, black ash blows away on the wind, and
## the view removes itself. WorldView has already let go of it.
func die() -> void:
	if _dead:
		return
	_dead = true
	_hp_root.visible = false
	if _lane != null:
		_lane.visible = false
	if _trail != null:
		_trail.emitting = false
	if _hop != null and _hop.is_valid():
		_hop.kill()
	var a: Dictionary = _assets()
	var ground: float = global_position.y
	if _rig != null:
		_rig.crumble(ground, CRUMBLE_S)
	var tall: float = (float(_rig.spec["height"]) if _rig != null else 1.0) * _size
	var middle: float = _body.position.y + tall * 0.5

	# Ash: black specks that the wind carries off as the body falls apart. No smoke.
	var ash: CPUParticles3D = CPUParticles3D.new()
	ash.mesh = a["speck"]
	ash.amount = int(clampf(70.0 * _radius / 0.4, 50.0, 160.0))
	ash.lifetime = DUST_S
	ash.one_shot = true
	ash.explosiveness = 0.35
	ash.local_coords = false
	ash.emission_shape = CPUParticles3D.EMISSION_SHAPE_BOX
	ash.emission_box_extents = Vector3(_radius * 1.1, tall * 0.3, _radius * 1.1)
	ash.direction = Vector3(0.4, 1.0, 0.1)
	ash.spread = 50.0
	ash.initial_velocity_min = 0.6
	ash.initial_velocity_max = 2.2
	ash.gravity = Vector3(1.6, 0.4, 0.4)
	ash.angular_velocity_min = -360.0
	ash.angular_velocity_max = 360.0
	ash.scale_amount_min = 0.35
	ash.scale_amount_max = 1.1
	ash.scale_amount_curve = a["shrink"]
	ash.position = Vector3(0.0, middle * 0.7, 0.0)
	ash.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(ash)
	get_tree().create_timer(CRUMBLE_S * 0.45).timeout.connect(func() -> void: ash.emitting = true)

	var total: float = CRUMBLE_S + DUST_S
	# Safety net: gone even if a tween is cut short.
	get_tree().create_timer(total + 0.5).timeout.connect(queue_free)
