extends Node3D
## Gopher's slash (`<-`, geometry `cone`): a quick blade swing across the real cone (`rangeM`, `coneDeg`) in
## front of the fighter. A bright blade sweeps from one edge of the cone to the other, leaving a fading arc of
## light; the cone's real reach shows faintly on the floor. The server already dealt the damage when it fired;
## this only lives for the short time the server keeps the swing in the snapshot.

const SWING_Y: float = 0.75
const SWEEP_S: float = 0.13
const FADE_S: float = 0.28
const SEGMENTS: int = 24

var _range: float = 3.0
var _half: float = 1.0
var _age: float = 0.0
var _pivot: Node3D       ## yawed to the aim direction, local +x = the middle of the cone
var _arc: MeshInstance3D
var _arc_mat: StandardMaterial3D
var _floor: MeshInstance3D
var _floor_mat: StandardMaterial3D
var _blade: MeshInstance3D
var _blade_mat: StandardMaterial3D
var _side: float = 1.0


func setup(color: Color, geometry: Dictionary) -> void:
	_range = float(geometry.get("rangeM", 3.0))
	_half = deg_to_rad(float(geometry.get("coneDeg", 120.0))) * 0.5
	_side = 1.0 if randf() < 0.5 else -1.0  # alternate the swing direction for variety
	var hot: Color = color.lerp(Color.WHITE, 0.5)

	_pivot = Node3D.new()
	add_child(_pivot)

	_arc_mat = _material(Color(hot.r, hot.g, hot.b, 0.8), true)
	_arc = MeshInstance3D.new()
	_arc.mesh = _sector(_range * 0.35, _range, _half)
	_arc.material_override = _arc_mat
	_arc.position.y = SWING_Y
	_arc.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	_pivot.add_child(_arc)

	_floor_mat = _material(Color(color.r, color.g, color.b, 0.25), true)
	_floor = MeshInstance3D.new()
	_floor.mesh = _sector(0.0, _range, _half)
	_floor.material_override = _floor_mat
	_floor.position.y = 0.04
	_floor.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_pivot.add_child(_floor)

	var blade_mesh: BoxMesh = BoxMesh.new()
	blade_mesh.size = Vector3(_range * 0.7, 0.06, 0.12)
	_blade_mat = _material(Color(hot.r * 1.15, hot.g * 1.15, hot.b * 1.15, 1.0), false)
	_blade = MeshInstance3D.new()
	_blade.mesh = blade_mesh
	_blade.material_override = _blade_mat
	_blade.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	_pivot.add_child(_blade)


## `origin` = the fighter's rendered position (feet), `angle` = the swing's aim direction (atan2(z, x)).
func update_slash(origin: Vector3, angle: float, delta: float) -> void:
	_age += delta
	position = Vector3(origin.x, 0.0, origin.z)
	_pivot.rotation.y = -angle
	var sweep: float = clampf(_age / SWEEP_S, 0.0, 1.0)
	var eased: float = 1.0 - pow(1.0 - sweep, 3.0)
	var blade_angle: float = _side * lerpf(-_half, _half, eased)
	# The blade: from near the body out to the edge of the reach, turning across the cone.
	var mid: float = _range * 0.65
	_blade.position = Vector3(cos(blade_angle) * mid, SWING_Y, -sin(blade_angle) * mid)
	_blade.rotation.y = blade_angle
	_blade.visible = sweep < 1.0
	var fade: float = clampf(1.0 - (_age - SWEEP_S) / FADE_S, 0.0, 1.0)
	_arc_mat.albedo_color.a = 0.65 * fade * eased
	_floor_mat.albedo_color.a = 0.25 * fade
	_arc.scale = Vector3.ONE * (0.92 + 0.08 * eased)


## A flat ring sector from `inner` to `outer` metres, `half` radians to each side of local +x, lying in x/z.
static func _sector(inner: float, outer: float, half: float) -> ArrayMesh:
	var verts: PackedVector3Array = PackedVector3Array()
	var indices: PackedInt32Array = PackedInt32Array()
	for i: int in range(SEGMENTS + 1):
		var a: float = lerpf(-half, half, float(i) / float(SEGMENTS))
		verts.append(Vector3(cos(a) * inner, 0.0, sin(a) * inner))
		verts.append(Vector3(cos(a) * outer, 0.0, sin(a) * outer))
	for i: int in range(SEGMENTS):
		var b: int = i * 2
		indices.append_array(PackedInt32Array([b, b + 1, b + 3, b, b + 3, b + 2]))
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_INDEX] = indices
	var mesh: ArrayMesh = ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return mesh


## See-through. `lit` = shaded by the sun like the arena (takes shadows), no glow; else a flat bright colour.
static func _material(c: Color, lit: bool) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_PER_PIXEL if lit else BaseMaterial3D.SHADING_MODE_UNSHADED
	m.roughness = 0.9
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.disable_receive_shadows = not lit
	m.albedo_color = c
	return m
