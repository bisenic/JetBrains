class_name AimIndicator
extends Node3D
## The subtle aim line: one thin dashed line from the feet in the player colour, plus two faint edge ticks
## for cone attacks. All sizes, opacities and the fade time come from data/event.json (`aim`).
## Lies flat on the floor; local +x is the aim direction.

const FLOOR_Y: float = 0.03

var _line: MeshInstance3D
var _ticks: Array[MeshInstance3D] = []
var _line_mat: StandardMaterial3D
var _tick_mat: StandardMaterial3D
var _alpha: float = 0.0        ## 0..1 fade
var _angle: float = 0.0
var _cone_half: float = 0.0
var _opacity: float = 0.3
var _tick_opacity: float = 0.2
var _fade_s: float = 0.1


func setup(color: Color, start_m: float) -> void:
	_opacity = Config.aim_num("opacity")
	_tick_opacity = Config.aim_num("coneTickOpacity")
	_fade_s = maxf(0.001, Config.aim_num("fadeMs") / 1000.0)
	var width: float = Config.aim_num("widthM")
	var length: float = Config.aim_num("lengthM")
	var dash: float = maxf(0.01, Config.aim_num("dashM"))
	var gap: float = maxf(0.0, Config.aim_num("gapM"))

	_line_mat = _make_material(color)
	_tick_mat = _make_material(color)

	# Dashed line along +x, from just outside the body to start + length.
	var verts: PackedVector3Array = PackedVector3Array()
	var indices: PackedInt32Array = PackedInt32Array()
	var x: float = start_m
	var end_x: float = start_m + length
	while x < end_x:
		var x2: float = minf(x + dash, end_x)
		_quad(verts, indices, x, x2, width)
		x = x2 + gap
	_line = _mesh_node(verts, indices, _line_mat)
	add_child(_line)

	var tick_len: float = Config.aim_num("coneTickLengthM")
	for i: int in range(2):
		var tv: PackedVector3Array = PackedVector3Array()
		var ti: PackedInt32Array = PackedInt32Array()
		_quad(tv, ti, start_m, start_m + tick_len, width)
		var tick: MeshInstance3D = _mesh_node(tv, ti, _tick_mat)
		add_child(tick)
		_ticks.append(tick)
	position.y = FLOOR_Y
	visible = false


func set_color(color: Color) -> void:
	if _line_mat == null:
		return
	_line_mat.albedo_color = Color(color, _line_mat.albedo_color.a)
	_tick_mat.albedo_color = Color(color, _tick_mat.albedo_color.a)


## `has_aim` false = fade out. `cone_half` = 0 hides the ticks.
func update_aim(has_aim: bool, angle: float, cone_half: float, delta: float) -> void:
	if has_aim:
		_angle = angle
		_cone_half = cone_half
	var target: float = 1.0 if has_aim else 0.0
	_alpha = move_toward(_alpha, target, delta / _fade_s)
	visible = _alpha > 0.001
	if not visible:
		return
	# Angles are atan2(z, x); local +x forward, so the yaw is -angle.
	_line.rotation.y = -_angle
	_line_mat.albedo_color.a = _opacity * _alpha
	var show_ticks: bool = _cone_half > 0.0
	_ticks[0].visible = show_ticks
	_ticks[1].visible = show_ticks
	if show_ticks:
		_ticks[0].rotation.y = -(_angle - _cone_half)
		_ticks[1].rotation.y = -(_angle + _cone_half)
		_tick_mat.albedo_color.a = _tick_opacity * _alpha


static func _make_material(color: Color) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.albedo_color = Color(color, 0.0)
	m.disable_receive_shadows = true
	return m


static func _quad(verts: PackedVector3Array, indices: PackedInt32Array, x1: float, x2: float, width: float) -> void:
	var h: float = width * 0.5
	var base: int = verts.size()
	verts.append(Vector3(x1, 0.0, -h))
	verts.append(Vector3(x2, 0.0, -h))
	verts.append(Vector3(x2, 0.0, h))
	verts.append(Vector3(x1, 0.0, h))
	indices.append_array(PackedInt32Array([base, base + 1, base + 2, base, base + 2, base + 3]))


static func _mesh_node(verts: PackedVector3Array, indices: PackedInt32Array, mat: Material) -> MeshInstance3D:
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_INDEX] = indices
	var mesh: ArrayMesh = ArrayMesh.new()
	if not verts.is_empty():
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	var node: MeshInstance3D = MeshInstance3D.new()
	node.mesh = mesh
	node.material_override = mat
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return node
