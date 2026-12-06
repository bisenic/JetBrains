extends Node3D
## Gopher's slash (`<-`, geometry `cone`) in the nature style: three claw streaks sweep across the real cone
## (`rangeM`, `coneDeg`) in front of the fighter, tearing up clumps of grass and dirt that fly out and fall, and
## leaving a scuffed patch of earth over the cone's real reach. Lit by the sun, casting shadows, no glow.
## The server already dealt the damage when it fired; this lives as long as the server keeps the swing.

const SWING_Y: float = 0.7
const SWEEP_S: float = 0.14
const FADE_S: float = 0.3
const SEGMENTS: int = 24
const CLUMPS: int = 10
const GRAVITY: float = 9.0
const CLAW: Color = Color("#ece6d6")
const SCUFF: Color = Color("#5b4630")
const GRASS: Array[Color] = [Color("#5b8a2a"), Color("#4a7424"), Color("#6b4f33")]

var _range: float = 3.0
var _half: float = 1.0
var _age: float = 0.0
var _side: float = 1.0
var _pivot: Node3D       ## yawed to the aim direction, local +x = the middle of the cone
var _claws: Array[MeshInstance3D] = []
var _claw_mat: StandardMaterial3D
var _scuff: MeshInstance3D
var _scuff_mat: StandardMaterial3D
var _clumps: Array[MeshInstance3D] = []
var _clump_vel: Array[Vector3] = []


func setup(color: Color, geometry: Dictionary) -> void:
	_range = float(geometry.get("rangeM", 3.0))
	_half = deg_to_rad(float(geometry.get("coneDeg", 120.0))) * 0.5
	_side = 1.0 if randf() < 0.5 else -1.0  # swing left or right

	_pivot = Node3D.new()
	add_child(_pivot)

	# Three claw streaks, a little apart, tinted very slightly with the owner's colour.
	_claw_mat = StandardMaterial3D.new()
	_claw_mat.albedo_color = Color(CLAW.lerp(color, 0.15), 0.85)
	_claw_mat.roughness = 0.6
	_claw_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_claw_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	for i: int in range(3):
		var r: float = _range * (0.62 + 0.14 * float(i))
		var claw: MeshInstance3D = MeshInstance3D.new()
		claw.mesh = _sector(r - 0.05, r + 0.05, _half)
		claw.material_override = _claw_mat
		claw.position.y = SWING_Y + float(i) * 0.08
		claw.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		_pivot.add_child(claw)
		_claws.append(claw)

	# The ground it tore up: the real reach of the cone.
	_scuff_mat = StandardMaterial3D.new()
	_scuff_mat.albedo_color = Color(SCUFF, 0.35)
	_scuff_mat.roughness = 1.0
	_scuff_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	# The real reach must always show: drawn over the grass (and anything else in the way).
	_scuff_mat.no_depth_test = true
	_scuff_mat.render_priority = 3
	_scuff = MeshInstance3D.new()
	_scuff.mesh = _sector(0.3, _range, _half)
	_scuff.material_override = _scuff_mat
	_scuff.position.y = 0.03
	_scuff.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_pivot.add_child(_scuff)

	# Clumps of grass and dirt flung outward across the cone.
	var rng: RandomNumberGenerator = RandomNumberGenerator.new()
	rng.randomize()
	for i: int in range(CLUMPS):
		var mat: StandardMaterial3D = StandardMaterial3D.new()
		mat.albedo_color = GRASS[i % GRASS.size()]
		mat.roughness = 1.0
		var box: BoxMesh = BoxMesh.new()
		box.size = Vector3(0.09, 0.06, 0.07) * rng.randf_range(0.7, 1.3)
		var clump: MeshInstance3D = MeshInstance3D.new()
		clump.mesh = box
		clump.material_override = mat
		clump.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		var a: float = rng.randf_range(-_half, _half)
		var d: float = rng.randf_range(0.4, 0.9) * _range
		clump.position = Vector3(cos(a) * d, 0.05, sin(a) * d)
		_pivot.add_child(clump)
		_clumps.append(clump)
		_clump_vel.append(Vector3(cos(a) * rng.randf_range(1.0, 2.5), rng.randf_range(2.5, 4.5), sin(a) * rng.randf_range(1.0, 2.5)))


## `origin` = the fighter's rendered position (feet), `angle` = the swing's aim direction (atan2(z, x)).
func update_slash(origin: Vector3, angle: float, delta: float) -> void:
	_age += delta
	position = Vector3(origin.x, 0.0, origin.z)
	_pivot.rotation.y = -angle
	var sweep: float = clampf(_age / SWEEP_S, 0.0, 1.0)
	var eased: float = 1.0 - pow(1.0 - sweep, 3.0)
	var fade: float = clampf(1.0 - (_age - SWEEP_S) / FADE_S, 0.0, 1.0)
	# The streaks open up across the cone in the swing direction (scaled from a thin sliver to full width).
	for i: int in range(_claws.size()):
		var claw: MeshInstance3D = _claws[i]
		claw.rotation.y = _side * (1.0 - eased) * _half * 0.9
		claw.scale = Vector3(1.0, 1.0, maxf(eased, 0.05))
	_claw_mat.albedo_color.a = 0.85 * fade
	_scuff_mat.albedo_color.a = 0.35 * clampf(eased * 2.0, 0.0, 1.0) * maxf(fade, 0.4)
	for i: int in range(_clumps.size()):
		var clump: MeshInstance3D = _clumps[i]
		var v: Vector3 = _clump_vel[i]
		if _age < SWEEP_S * 0.5 or clump.position.y < 0.0:
			continue
		v.y -= GRAVITY * delta
		_clump_vel[i] = v
		clump.position += v * delta
		clump.rotation += Vector3(7.0, 5.0, 3.0) * delta


## A flat ring sector from `inner` to `outer` metres, `half` radians to each side of local +x, lying in x/z.
static func _sector(inner: float, outer: float, half: float) -> ArrayMesh:
	var verts: PackedVector3Array = PackedVector3Array()
	var normals: PackedVector3Array = PackedVector3Array()
	var indices: PackedInt32Array = PackedInt32Array()
	for i: int in range(SEGMENTS + 1):
		var a: float = lerpf(-half, half, float(i) / float(SEGMENTS))
		verts.append(Vector3(cos(a) * inner, 0.0, sin(a) * inner))
		verts.append(Vector3(cos(a) * outer, 0.0, sin(a) * outer))
		normals.append(Vector3.UP)
		normals.append(Vector3.UP)
	for i: int in range(SEGMENTS):
		var b: int = i * 2
		indices.append_array(PackedInt32Array([b, b + 1, b + 3, b, b + 3, b + 2]))
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_INDEX] = indices
	var mesh: ArrayMesh = ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return mesh
