extends Node3D
## Air's tornado (`@` and `∞`, geometry `spin`): a stylized toon funnel around the fighter, narrow at the feet and
## wide at the top, corkscrewing as it turns. Inside out: a nearly solid body and two shells of looser ribbons
## (`shaders/tornado.gdshader`) in the owner's colour with glowing white cores, arcs of wind whipping round it
## (`shaders/tornado_streak.gdshader`), puffs of dust kicked up at the feet, and leaves and twigs swept round and
## up. On the floor (`shaders/tornado_ground.gdshader`) spiral arms turn inwards, a shock ring runs out on every
## damage tick, and a dashed ring marks the real hit radius (`radiusM`).
## When the soygus tornado pack is in `res://vfx/tornado` (not in git, see its license.txt), its blue tornado is
## drawn instead of the funnel, arcs, dust and leaves, with its layers filled in so it reads as a thick body; the
## floor keeps only the shock ring and the ring of the real reach. The arena camera looks almost straight down
## into the funnel, so discs of spiral cloud arms (`shaders/tornado_swirl.gdshader`) are stacked up it: from above
## they are what turns.
## The tornado is always the same pale blue (`TINT`), whoever owns it.
## Pure view: WorldView feeds it the fighter's interpolated position every frame.

const HEIGHT_M: float = 3.6
const SWAY_M: float = 0.35
const LEAVES: int = 14
const TWIGS: int = 5
const ARCS: int = 7
const PUFFS: int = 8
const SPIN_RAD_S: float = 8.0
const FADE_IN_S: float = 0.15
const GUST_S: float = 0.14
const AROUND: int = 40
const UP: int = 16
const ARC_RAD: float = 2.4       ## how far round one arc of wind reaches
const ARC_LIFE_S: float = 0.45
const PUFF_LIFE_S: float = 0.5
const TORNADO_SHADER: Shader = preload("res://shaders/tornado.gdshader")
const STREAK_SHADER: Shader = preload("res://shaders/tornado_streak.gdshader")
## The pack's blue tornado, feet on y = 0. Loaded only when it is there.
const PACK_SCENE: String = "res://vfx/tornado/tornado_blue.tscn"
## Pack units to metres per metre of hit radius. Its widest layer is 5.15 units at the top, but it sways and
## flares well past that, so it is drawn at half: from the arena camera its streaks then end about at the ring.
const PACK_FIT: float = 0.5 / 5.15
## Height against width: stretched a little so the narrower funnel still stands about 2.7 m tall.
const PACK_SQUASH: float = 1.1
## The pack's layers: node name -> [colour, how solid it is between its streaks].
const PACK_LAYERS: Dictionary = {
	"Dark": [Color(0.43, 0.53, 1.0), 0.5],
	"Glow": [Color(0.5, 0.59, 1.0), 0.0],
	"White": [Color(0.93, 0.93, 0.93), 0.0],
	"Ground": [Color.WHITE, 0.0],
}
const TINT: Color = Color("#c7d2ff")
## How tall the pack's funnel stands, in hit radii (its tallest layer is 9.85 units).
const PACK_HEIGHT: float = 9.85 * PACK_FIT * PACK_SQUASH
const SWIRL_SHADER: Shader = preload("res://shaders/tornado_swirl.gdshader")
## Discs of spiral arms up the funnel: height share, spin (turns/s), arms, eye, cut, opacity, phase.
const SWIRLS: Array[Dictionary] = [
	{"at": 0.3, "spin": 2.0, "arm_count": 2.0, "eye": 0.3, "cut": 0.4, "opacity": 0.9, "phase": 0.0},
	{"at": 0.62, "spin": 1.5, "arm_count": 3.0, "eye": 0.36, "cut": 0.42, "opacity": 0.85, "phase": 0.4},
	{"at": 0.95, "spin": 1.1, "arm_count": 3.0, "eye": 0.42, "cut": 0.46, "opacity": 0.8, "phase": 0.7},
]
const GROUND_SHADER: Shader = preload("res://shaders/tornado_ground.gdshader")
const LEAF_COLORS: Array[Color] = [Color("#5e8a2c"), Color("#7fa33a"), Color("#a8752b"), Color("#8c5a24")]
## The shells, inside out: share of the funnel's width, spin (turns/s), twist, cut, opacity, rim, phase.
const SHELLS: Array[Dictionary] = [
	{"width": 0.75, "spin": 2.2, "twist": 2.2, "cut": 0.26, "opacity": 0.94, "rim": 0.5, "phase": 4.0},
	{"width": 1.0, "spin": 1.5, "twist": 1.5, "cut": 0.44, "opacity": 0.9, "rim": 0.6, "phase": 0.0},
	{"width": 1.3, "spin": 1.0, "twist": 1.0, "cut": 0.56, "opacity": 0.7, "rim": 0.3, "phase": 9.0},
]

var _radius: float = 2.6
var _tick_s: float = 0.25
var _age: float = 0.0
var _mats: Array[ShaderMaterial] = []   ## the shells and the ground: all take `age`, `grow` and `gust`
var _ground_mat: ShaderMaterial
var _pack: Node3D   ## null = our own funnel
var _arcs: Array[MeshInstance3D] = []
var _arc_mats: Array[ShaderMaterial] = []
var _arc_info: Array[Vector3] = []    ## (height share, speed share, phase)
var _puffs: Array[MeshInstance3D] = []
var _puff_info: Array[Vector3] = []   ## (size m, life offset, angle)
var _leaves: Array[MeshInstance3D] = []
var _leaf_info: Array[Vector3] = []   ## (height share, radius share, phase)
var _twigs: Array[MeshInstance3D] = []
var _twig_info: Array[Vector3] = []


func setup(_owner_color: Color, geometry: Dictionary) -> void:
	var color: Color = TINT
	_radius = float(geometry.get("radiusM", 2.6))
	_tick_s = maxf(0.05, float(geometry.get("tickMs", 250.0)) / 1000.0)
	var body: Color = color.lerp(Color.WHITE, 0.25)
	var shade: Color = color.darkened(0.3)
	shade.s = minf(1.0, shade.s + 0.3)
	var rng: RandomNumberGenerator = RandomNumberGenerator.new()
	rng.seed = 11

	if ResourceLoader.exists(PACK_SCENE):
		_pack = (load(PACK_SCENE) as PackedScene).instantiate() as Node3D
		add_child(_pack)
		for layer: String in PACK_LAYERS:
			var mesh: MeshInstance3D = _pack.get_node_or_null(layer) as MeshInstance3D
			if mesh != null and mesh.material_override is ShaderMaterial:
				var mat: ShaderMaterial = mesh.material_override as ShaderMaterial
				mat.set_shader_parameter("ColorParameter", PACK_LAYERS[layer][0])
				mat.set_shader_parameter("fill", PACK_LAYERS[layer][1])
		_add_ground(shade, body)
		_ground_mat.set_shader_parameter("arms", 0.0)
		for i: int in range(SWIRLS.size()):
			var swirl: Dictionary = SWIRLS[i]
			var t: float = float(swirl["at"])
			var mat: ShaderMaterial = _material(SWIRL_SHADER, Color(0.43, 0.53, 1.0), Color.WHITE)
			for key: String in ["spin", "arm_count", "eye", "cut", "opacity", "phase"]:
				mat.set_shader_parameter(key, float(swirl[key]))
			mat.render_priority = 1 + i  # lowest first: the camera looks down on them
			var disc: PlaneMesh = PlaneMesh.new()
			disc.size = Vector2.ONE * 2.0 * _radius * 0.8 * (0.3 + 0.7 * pow(t, 1.5))
			var part: MeshInstance3D = _part(disc, mat)
			part.position.y = t * _radius * PACK_HEIGHT
			add_child(part)
		return

	for i: int in range(SHELLS.size()):
		var shell: Dictionary = SHELLS[i]
		var mat: ShaderMaterial = _material(TORNADO_SHADER, shade, body)
		for key: String in ["spin", "twist", "cut", "opacity", "rim", "phase"]:
			mat.set_shader_parameter(key, float(shell[key]))
		mat.set_shader_parameter("sway", SWAY_M)
		mat.render_priority = i  # inside first
		add_child(_part(_funnel(_radius * float(shell["width"])), mat))

	# The floor: the shade under the funnel, spiral arms, the shock of each tick and the ring of the real reach.
	_add_ground(shade, body)

	# Arcs of wind whipping round the outside.
	var arc_mesh: ArrayMesh = _arc()
	for i: int in range(ARCS):
		var mat: ShaderMaterial = ShaderMaterial.new()
		mat.shader = STREAK_SHADER
		mat.set_shader_parameter("main_color", body)
		mat.render_priority = SHELLS.size()
		var arc: MeshInstance3D = _part(arc_mesh, mat)
		add_child(arc)
		_arcs.append(arc)
		_arc_mats.append(mat)
		_arc_info.append(Vector3((float(i) + rng.randf_range(0.1, 0.9)) / float(ARCS), rng.randf_range(0.8, 1.3), rng.randf() * TAU))

	# Dust kicked up round the feet: flat toon balls.
	var puff_mesh: SphereMesh = SphereMesh.new()
	puff_mesh.radius = 0.5
	puff_mesh.height = 1.0
	puff_mesh.radial_segments = 10
	puff_mesh.rings = 5
	for i: int in range(PUFFS):
		var mat: StandardMaterial3D = StandardMaterial3D.new()
		mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		mat.albedo_color = body.lerp(Color.WHITE, 0.5) if i % 2 == 0 else body.lerp(shade, 0.25)
		var puff: MeshInstance3D = _part(puff_mesh, mat)
		add_child(puff)
		_puffs.append(puff)
		_puff_info.append(Vector3(rng.randf_range(0.45, 0.75), float(i) / float(PUFFS), rng.randf() * TAU))

	var leaf_mesh: QuadMesh = QuadMesh.new()
	leaf_mesh.size = Vector2(0.16, 0.09)
	for i: int in range(LEAVES):
		var leaf_mat: StandardMaterial3D = StandardMaterial3D.new()
		leaf_mat.albedo_color = LEAF_COLORS[i % LEAF_COLORS.size()]
		leaf_mat.roughness = 0.8
		leaf_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
		var leaf: MeshInstance3D = _part(leaf_mesh, leaf_mat, true)
		add_child(leaf)
		_leaves.append(leaf)
		_leaf_info.append(Vector3(rng.randf_range(0.0, 1.0), rng.randf_range(0.85, 1.2), rng.randf() * TAU))

	var twig_mat: StandardMaterial3D = StandardMaterial3D.new()
	twig_mat.albedo_color = Color("#5a3d22")
	twig_mat.roughness = 1.0
	var twig_mesh: BoxMesh = BoxMesh.new()
	twig_mesh.size = Vector3(0.32, 0.035, 0.035)
	for i: int in range(TWIGS):
		var twig: MeshInstance3D = _part(twig_mesh, twig_mat, true)
		add_child(twig)
		_twigs.append(twig)
		_twig_info.append(Vector3(rng.randf_range(0.0, 1.0), rng.randf_range(0.7, 1.1), rng.randf() * TAU))


## `origin` = the fighter's rendered position (feet).
func update_spin(origin: Vector3, delta: float) -> void:
	_age += delta
	position = Vector3(origin.x, 0.0, origin.z)
	var grow: float = clampf(_age / FADE_IN_S, 0.0, 1.0)
	var since_tick: float = fmod(_age, _tick_s)
	var gust: float = exp(-since_tick / GUST_S * 3.0)
	var spin: float = _age * SPIN_RAD_S

	for mat: ShaderMaterial in _mats:
		mat.set_shader_parameter("age", _age)
		mat.set_shader_parameter("grow", grow)
		mat.set_shader_parameter("gust", gust)
	_ground_mat.set_shader_parameter("pulse", since_tick / _tick_s)
	if _pack != null:
		var wide: float = _radius * PACK_FIT * grow * (1.0 + 0.06 * gust)
		_pack.scale = Vector3(wide, _radius * PACK_FIT * PACK_SQUASH * lerpf(0.4, 1.0, grow), wide)

	# Arcs of wind: each swells in and thins out again, then starts over a little further round.
	for i: int in range(_arcs.size()):
		var info: Vector3 = _arc_info[i]
		var cycle: float = _age / ARC_LIFE_S + info.z
		var life: float = sin(PI * fmod(cycle, 1.0))
		var t: float = fmod(info.x + floorf(cycle) * 0.37, 1.0) * 0.85 + 0.05
		var r: float = _radius * _profile(t) * 1.35 * (0.9 + 0.1 * gust) * grow
		var arc: MeshInstance3D = _arcs[i]
		arc.position = _axis(t) * grow + Vector3(0.0, 0.1 + t * HEIGHT_M, 0.0)
		arc.rotation = Vector3(sin(info.z * 3.0) * 0.12, -(info.z * 5.0 + spin * 1.4 * info.y), cos(info.z * 2.0) * 0.12)
		arc.scale = Vector3(r, 0.35 + 0.45 * t, r)
		_arc_mats[i].set_shader_parameter("life", life * grow)

	# Dust puffs pop up at the feet, swell as they are dragged round and outwards, and shrink away.
	for i: int in range(_puffs.size()):
		var info: Vector3 = _puff_info[i]
		var cycle: float = _age / PUFF_LIFE_S + info.y
		var life: float = fmod(cycle, 1.0)
		var a: float = info.z + floorf(cycle) * 2.4 + life * 2.2
		var r: float = _radius * (0.22 + 0.2 * life)
		var puff: MeshInstance3D = _puffs[i]
		puff.position = Vector3(cos(a) * r, 0.12 + 0.35 * life, sin(a) * r) * Vector3(grow, 1.0, grow)
		puff.scale = Vector3.ONE * maxf(0.001, info.x * sin(PI * pow(life, 0.6)) * grow)

	# Leaves spiral up and round, fluttering.
	for i: int in range(_leaves.size()):
		var info: Vector3 = _leaf_info[i]
		var climb: float = fmod(info.x + _age * 0.35, 1.0)
		var r: float = _radius * _profile(climb) * info.y * grow
		var a: float = info.z + spin * (1.2 + 0.3 * info.y)
		var leaf: MeshInstance3D = _leaves[i]
		leaf.position = _axis(climb) * grow + Vector3(cos(a) * r, 0.15 + climb * HEIGHT_M, sin(a) * r)
		leaf.rotation = Vector3(_age * 9.0 + info.z, -a, sin(_age * 13.0 + info.z) * 1.2)

	# Twigs tumble lower down.
	for i: int in range(_twigs.size()):
		var info: Vector3 = _twig_info[i]
		var climb: float = fmod(info.x + _age * 0.25, 1.0) * 0.6
		var r: float = _radius * _profile(climb) * info.y * grow
		var a: float = info.z + spin * 1.1
		var twig: MeshInstance3D = _twigs[i]
		twig.position = _axis(climb) * grow + Vector3(cos(a) * r, 0.1 + climb * HEIGHT_M, sin(a) * r)
		twig.rotation = Vector3(spin * 1.7, spin * 2.3, 0.0)


func _add_ground(shade: Color, body: Color) -> void:
	_ground_mat = _material(GROUND_SHADER, shade, body)
	_ground_mat.render_priority = -1
	var plane: PlaneMesh = PlaneMesh.new()
	plane.size = Vector2.ONE * _radius * 2.0
	var ground: MeshInstance3D = _part(plane, _ground_mat)
	ground.position.y = 0.04
	add_child(ground)


## A shader material that follows the tornado's clock (`age`, `grow`, `gust`).
func _material(shader: Shader, shade: Color, body: Color) -> ShaderMaterial:
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = shader
	mat.set_shader_parameter("dark_color", shade)
	mat.set_shader_parameter("main_color", body)
	mat.set_shader_parameter("grow", 0.0)
	_mats.append(mat)
	return mat


## How far the funnel's axis has corkscrewed off the middle at height share `t`: the same as the vertex stage of
## `shaders/tornado.gdshader`.
func _axis(t: float) -> Vector3:
	var a: float = _age * 3.2 + t * 4.0
	return Vector3(sin(a), 0.0, cos(a)) * SWAY_M * pow(t, 1.5)


static func _part(mesh: Mesh, mat: Material, shadow: bool = false) -> MeshInstance3D:
	var part: MeshInstance3D = MeshInstance3D.new()
	part.mesh = mesh
	part.material_override = mat
	part.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if shadow else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return part


## The funnel's radius at height share `t` (0 = feet, 1 = top), as a share of the hit radius.
static func _profile(t: float) -> float:
	return 0.22 + 0.55 * pow(t, 1.6)


## An open funnel `HEIGHT_M` tall whose radius follows `_profile` times `radius`. UV.x runs once around,
## UV.y from the feet (0) to the top (1).
static func _funnel(radius: float) -> ArrayMesh:
	var verts: PackedVector3Array = PackedVector3Array()
	var normals: PackedVector3Array = PackedVector3Array()
	var uvs: PackedVector2Array = PackedVector2Array()
	var indices: PackedInt32Array = PackedInt32Array()
	for j: int in range(UP + 1):
		var t: float = float(j) / float(UP)
		var r: float = radius * _profile(t)
		for i: int in range(AROUND + 1):
			var u: float = float(i) / float(AROUND)
			verts.append(Vector3(cos(u * TAU) * r, 0.1 + t * HEIGHT_M, sin(u * TAU) * r))
			normals.append(Vector3(cos(u * TAU), -0.3, sin(u * TAU)).normalized())
			uvs.append(Vector2(u, t))
	for j: int in range(UP):
		for i: int in range(AROUND):
			var b: int = j * (AROUND + 1) + i
			var above: int = b + AROUND + 1
			indices.append_array(PackedInt32Array([b, above, above + 1, b, above + 1, b + 1]))
	return _mesh(verts, normals, uvs, indices)


## A band 1 m tall bent round the y axis at 1 m, `ARC_RAD` long. UV.x runs along it (1 = the end that leads when
## the tornado turns), UV.y across it.
static func _arc() -> ArrayMesh:
	var verts: PackedVector3Array = PackedVector3Array()
	var normals: PackedVector3Array = PackedVector3Array()
	var uvs: PackedVector2Array = PackedVector2Array()
	var indices: PackedInt32Array = PackedInt32Array()
	var steps: int = 16
	for i: int in range(steps + 1):
		var u: float = float(i) / float(steps)
		var a: float = u * ARC_RAD
		for v: float in [0.0, 1.0]:
			verts.append(Vector3(cos(a), v - 0.5, sin(a)))
			normals.append(Vector3(cos(a), 0.0, sin(a)))
			uvs.append(Vector2(u, v))
	for i: int in range(steps):
		var b: int = i * 2
		indices.append_array(PackedInt32Array([b, b + 1, b + 3, b, b + 3, b + 2]))
	return _mesh(verts, normals, uvs, indices)


static func _mesh(verts: PackedVector3Array, normals: PackedVector3Array, uvs: PackedVector2Array, indices: PackedInt32Array) -> ArrayMesh:
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_TEX_UV] = uvs
	arrays[Mesh.ARRAY_INDEX] = indices
	var mesh: ArrayMesh = ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return mesh
