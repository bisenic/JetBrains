extends Node3D
## A creature a player summoned (`snapshot.summons[]`): Py's snake on the ground, with a small HP bar in its
## owner's colour. Pure view: WorldView feeds it interpolated snapshot values.

const NatureShot = preload("res://scripts/nature_shot.gd")

const HP_W: float = 0.6
const HP_H: float = 0.08
const HP_Y: float = 0.75
## The snake's belly height above the floor (m).
const BODY_Y: float = 0.14
## Seconds it takes to grow out of the ground when it appears.
const GROW_S: float = 0.2

var _body: Node3D
var _hp_fg: MeshInstance3D
var _age: float = 0.0


static func _flat(c: Color, priority: int) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.albedo_color = c
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.no_depth_test = true
	m.render_priority = priority
	return m


func _quad(size: Vector2, mat: Material, parent: Node3D, z: float) -> MeshInstance3D:
	var mesh: QuadMesh = QuadMesh.new()
	mesh.size = size
	var mi: MeshInstance3D = MeshInstance3D.new()
	mi.mesh = mesh
	mi.material_override = mat
	mi.position.z = z
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(mi)
	return mi


func setup(id: String, owner_color: Color, camera_basis: Basis) -> void:
	name = "Summon_" + id
	_body = NatureShot.new()
	_body.call("setup", "tilde", owner_color)
	_body.position.y = BODY_Y
	_body.scale = Vector3.ONE * 0.01
	add_child(_body)

	var overhead: Node3D = Node3D.new()
	overhead.position.y = HP_Y
	overhead.basis = camera_basis
	add_child(overhead)
	_quad(Vector2(HP_W + 0.04, HP_H + 0.04), _flat(Color(0.05, 0.05, 0.06), 1), overhead, 0.0)
	_hp_fg = _quad(Vector2(HP_W, HP_H), _flat(owner_color.lerp(Color.WHITE, 0.15), 2), overhead, 0.01)


func apply(pos: Vector3, rot: float, hp: float, max_hp: float, delta: float) -> void:
	_age += delta
	position = pos
	_body.rotation.y = -rot  # forward is local +x, like every fighter
	_body.scale = Vector3.ONE * clampf(_age / GROW_S, 0.01, 1.0)
	_body.call("animate", delta)
	var ratio: float = clampf(hp / max_hp, 0.0, 1.0) if max_hp > 0.0 else 0.0
	_hp_fg.scale.x = maxf(ratio, 0.001)
	_hp_fg.position.x = -HP_W * (1.0 - ratio) * 0.5
