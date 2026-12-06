class_name EnemyView
extends Node3D
## Placeholder Bug Swarm bug: a plain, matte, low-poly beetle (body, head, six legs, two antennae) with a tiny
## HP bar. Up to `maxBugs` can be on screen at once, so every mesh and material is built once and shared.
## Pure view: WorldView feeds it interpolated snapshot values (`snapshot.enemies[]`).

const BODY_COLOR: Color = Color("#c0583a")
const HEAD_COLOR: Color = Color("#3a2c28")
const LEG_COLOR: Color = Color("#2a2220")
const HP_W: float = 0.7
const HP_H: float = 0.09
const HP_Y: float = 1.1
## Leg swing while walking (radians) and how fast it cycles per metre walked.
const LEG_SWING: float = 0.45
const LEG_CYCLE_PER_M: float = 9.0
## How high a knock-up throws the bug (m).
const KNOCK_UP_M: float = 0.8

static var _shared: Dictionary = {}

var _body: Node3D
var _legs: Array[Node3D] = []
var _hp_fg: MeshInstance3D
var _walk: float = 0.0
var _last_pos: Vector3 = Vector3.INF
var _hop: Tween


## Size follows the arena's player radius (a bug is a fighter of the same size on the server).
static func _radius() -> float:
	return Config.player_radius()


static func _mat(c: Color, unshaded: bool = false) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = 1.0
	m.metallic_specular = 0.1
	if unshaded:
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.no_depth_test = true
	return m


static func _assets() -> Dictionary:
	if not _shared.is_empty():
		return _shared
	var r: float = _radius()
	var body: SphereMesh = SphereMesh.new()
	body.radius = r * 0.95
	body.height = r * 1.2
	body.radial_segments = 8
	body.rings = 4
	var head: SphereMesh = SphereMesh.new()
	head.radius = r * 0.38
	head.height = r * 0.6
	head.radial_segments = 6
	head.rings = 3
	var leg: BoxMesh = BoxMesh.new()
	leg.size = Vector3(0.06, 0.06, r * 0.75)
	var antenna: CylinderMesh = CylinderMesh.new()
	antenna.top_radius = 0.015
	antenna.bottom_radius = 0.025
	antenna.height = r * 0.6
	antenna.radial_segments = 4
	antenna.rings = 1
	var hp_bg: QuadMesh = QuadMesh.new()
	hp_bg.size = Vector2(HP_W + 0.04, HP_H + 0.04)
	var hp_fg: QuadMesh = QuadMesh.new()
	hp_fg.size = Vector2(HP_W, HP_H)
	var hp_bg_mat: StandardMaterial3D = _mat(Color(0.05, 0.05, 0.06), true)
	hp_bg_mat.render_priority = 1
	var hp_fg_mat: StandardMaterial3D = _mat(Color("#d9534f"), true)
	hp_fg_mat.render_priority = 2
	_shared = {
		"body": body, "head": head, "leg": leg, "antenna": antenna, "hp_bg": hp_bg, "hp_fg": hp_fg,
		"body_mat": _mat(BODY_COLOR), "head_mat": _mat(HEAD_COLOR), "leg_mat": _mat(LEG_COLOR),
		"hp_bg_mat": hp_bg_mat, "hp_fg_mat": hp_fg_mat,
	}
	return _shared


static func _part(mesh: Mesh, mat: Material, parent: Node3D, pos: Vector3, shadow: bool = true) -> MeshInstance3D:
	var mi: MeshInstance3D = MeshInstance3D.new()
	mi.mesh = mesh
	mi.material_override = mat
	mi.position = pos
	if not shadow:
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(mi)
	return mi


func setup(id: String, camera_basis: Basis) -> void:
	name = "Enemy_" + id
	var a: Dictionary = _assets()
	var r: float = _radius()
	_body = Node3D.new()
	add_child(_body)
	# Forward is local +x (same convention as CharacterView: yaw = -rot).
	var shell: MeshInstance3D = _part(a["body"], a["body_mat"], _body, Vector3(-r * 0.1, r * 0.55, 0.0))
	shell.scale = Vector3(1.25, 1.0, 1.0)
	_part(a["head"], a["head_mat"], _body, Vector3(r * 0.85, r * 0.5, 0.0))
	for side: float in [-1.0, 1.0]:
		var ant: MeshInstance3D = _part(a["antenna"], a["leg_mat"], _body,
			Vector3(r * 1.1, r * 0.85, side * r * 0.15), false)
		ant.rotation = Vector3(side * -0.5, 0.0, -0.7)
		for i: int in range(3):
			var hip: Node3D = Node3D.new()
			hip.position = Vector3(r * (0.4 - 0.45 * float(i)), r * 0.3, side * r * 0.45)
			_body.add_child(hip)
			var leg: MeshInstance3D = _part(a["leg"], a["leg_mat"], hip, Vector3(0.0, -r * 0.1, side * r * 0.3), false)
			leg.rotation.x = side * 0.5
			_legs.append(hip)

	var overhead: Node3D = Node3D.new()
	overhead.position.y = HP_Y
	overhead.basis = camera_basis
	add_child(overhead)
	_part(a["hp_bg"], a["hp_bg_mat"], overhead, Vector3.ZERO, false)
	_hp_fg = _part(a["hp_fg"], a["hp_fg_mat"], overhead, Vector3(0.0, 0.0, 0.01), false)


## Thrown into the air and back down in `seconds` (the server's knock-up).
func knock_up(seconds: float) -> void:
	if _hop != null and _hop.is_valid():
		_hop.kill()
	_body.position.y = 0.0
	_hop = _body.create_tween()
	_hop.tween_property(_body, "position:y", KNOCK_UP_M, seconds * 0.5).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	_hop.tween_property(_body, "position:y", 0.0, seconds * 0.5).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)


func apply(pos: Vector3, rot: float, hp: float, max_hp: float) -> void:
	if _last_pos != Vector3.INF:
		_walk += pos.distance_to(_last_pos) * LEG_CYCLE_PER_M
	_last_pos = pos
	position = pos
	_body.rotation.y = -rot
	for i: int in range(_legs.size()):
		# Alternate legs swing in opposite phase (a simple tripod gait).
		_legs[i].rotation.y = sin(_walk + (PI if i % 2 == 0 else 0.0)) * LEG_SWING
	var ratio: float = clampf(hp / max_hp, 0.0, 1.0) if max_hp > 0.0 else 0.0
	_hp_fg.scale.x = maxf(ratio, 0.001)
	_hp_fg.position.x = -HP_W * (1.0 - ratio) * 0.5
