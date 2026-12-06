extends Node3D
## Air's tornado (`@` and `∞`, geometry `spin`) in the nature style: a whirl of dust around the fighter, narrow at
## the feet and wide at the top, with leaves and twigs swept round and up in it. A darker scuffed ring of dirt on
## the floor is the real hit radius (`radiusM`). Lit by the sun and casting shadows; it gusts on every damage tick.
## A faint tint of the owner's colour in the dust says whose it is.
## Pure view: WorldView feeds it the fighter's interpolated position every frame.

const HEIGHT_M: float = 2.6
const RINGS: int = 7
const LEAVES: int = 16
const TWIGS: int = 6
const SPIN_RAD_S: float = 8.0
const FADE_IN_S: float = 0.15
const GUST_S: float = 0.14
const DUST: Color = Color("#b8a98b")
const DIRT: Color = Color("#6e5b42")
const LEAF_COLORS: Array[Color] = [Color("#5e8a2c"), Color("#7fa33a"), Color("#a8752b"), Color("#8c5a24")]

var _radius: float = 2.6
var _tick_s: float = 0.25
var _age: float = 0.0
var _funnel: Node3D
var _rings: Array[MeshInstance3D] = []
var _ring_mats: Array[StandardMaterial3D] = []
var _leaves: Array[MeshInstance3D] = []
var _leaf_info: Array[Vector3] = []   ## (height share, radius share, phase)
var _twigs: Array[MeshInstance3D] = []
var _twig_info: Array[Vector3] = []
var _floor: MeshInstance3D
var _floor_mat: StandardMaterial3D


func setup(color: Color, geometry: Dictionary) -> void:
	_radius = float(geometry.get("radiusM", 2.6))
	_tick_s = maxf(0.05, float(geometry.get("tickMs", 250.0)) / 1000.0)
	var dust: Color = DUST.lerp(color, 0.15)

	_funnel = Node3D.new()
	add_child(_funnel)
	for i: int in range(RINGS):
		var t: float = float(i) / float(RINGS - 1)
		var torus: TorusMesh = TorusMesh.new()
		torus.inner_radius = 0.82
		torus.outer_radius = 1.0
		torus.rings = 40
		torus.ring_segments = 6
		var mat: StandardMaterial3D = _dusty(Color(dust.r, dust.g, dust.b, 0.4 - 0.15 * t))
		var ring: MeshInstance3D = MeshInstance3D.new()
		ring.mesh = torus
		ring.material_override = mat
		ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		_funnel.add_child(ring)
		_rings.append(ring)
		_ring_mats.append(mat)

	var rng: RandomNumberGenerator = RandomNumberGenerator.new()
	rng.seed = 11
	var leaf_mesh: QuadMesh = QuadMesh.new()
	leaf_mesh.size = Vector2(0.16, 0.09)
	for i: int in range(LEAVES):
		var leaf_mat: StandardMaterial3D = StandardMaterial3D.new()
		leaf_mat.albedo_color = LEAF_COLORS[i % LEAF_COLORS.size()]
		leaf_mat.roughness = 0.8
		leaf_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
		var leaf: MeshInstance3D = MeshInstance3D.new()
		leaf.mesh = leaf_mesh
		leaf.material_override = leaf_mat
		leaf.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		_funnel.add_child(leaf)
		_leaves.append(leaf)
		_leaf_info.append(Vector3(rng.randf_range(0.0, 1.0), rng.randf_range(0.6, 1.05), rng.randf() * TAU))

	var twig_mat: StandardMaterial3D = StandardMaterial3D.new()
	twig_mat.albedo_color = Color("#5a3d22")
	twig_mat.roughness = 1.0
	var twig_mesh: BoxMesh = BoxMesh.new()
	twig_mesh.size = Vector3(0.32, 0.035, 0.035)
	for i: int in range(TWIGS):
		var twig: MeshInstance3D = MeshInstance3D.new()
		twig.mesh = twig_mesh
		twig.material_override = twig_mat
		twig.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		_funnel.add_child(twig)
		_twigs.append(twig)
		_twig_info.append(Vector3(rng.randf_range(0.0, 1.0), rng.randf_range(0.4, 0.9), rng.randf() * TAU))

	# The real reach: a ring of churned-up dirt on the floor.
	var edge: TorusMesh = TorusMesh.new()
	edge.inner_radius = _radius - 0.18
	edge.outer_radius = _radius + 0.04
	edge.rings = 64
	edge.ring_segments = 4
	_floor_mat = _dusty(Color(DIRT.r, DIRT.g, DIRT.b, 0.45))
	# The real hit radius must always show: drawn over the grass (and anything else in the way).
	_floor_mat.no_depth_test = true
	_floor_mat.render_priority = 3
	_floor = MeshInstance3D.new()
	_floor.mesh = edge
	_floor.material_override = _floor_mat
	_floor.scale = Vector3(1.0, 0.08, 1.0)
	_floor.position.y = 0.03
	_floor.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_floor)


## `origin` = the fighter's rendered position (feet).
func update_spin(origin: Vector3, delta: float) -> void:
	_age += delta
	position = Vector3(origin.x, 0.0, origin.z)
	var grow: float = clampf(_age / FADE_IN_S, 0.0, 1.0)
	var since_tick: float = fmod(_age, _tick_s)
	var gust: float = exp(-since_tick / GUST_S * 3.0)
	var spin: float = _age * SPIN_RAD_S

	# Dust funnel: wide at the top, narrow at the feet, each band wobbling and turning on its own.
	for i: int in range(_rings.size()):
		var t: float = float(i) / float(_rings.size() - 1)
		var r: float = _radius * (0.28 + 0.62 * t) * (0.88 + 0.12 * gust) * grow
		var ring: MeshInstance3D = _rings[i]
		ring.position = Vector3(cos(spin * 0.7 + t * 3.0) * 0.12 * t, 0.15 + t * HEIGHT_M, sin(spin * 0.7 + t * 3.0) * 0.12 * t)
		ring.rotation = Vector3(sin(spin * 0.5 + t * 2.0) * 0.14, spin * (1.0 + t * 0.6), cos(spin * 0.4 + t) * 0.14)
		ring.scale = Vector3(r, r * 2.6, r)
		_ring_mats[i].albedo_color.a = (0.4 - 0.15 * t) * (0.8 + 0.25 * gust) * grow

	# Leaves spiral up and round, fluttering.
	for i: int in range(_leaves.size()):
		var info: Vector3 = _leaf_info[i]
		var climb: float = fmod(info.x + _age * 0.35, 1.0)
		var r: float = _radius * (0.3 + 0.6 * climb) * info.y * grow
		var a: float = info.z + spin * (1.2 + 0.3 * info.y)
		var leaf: MeshInstance3D = _leaves[i]
		leaf.position = Vector3(cos(a) * r, 0.15 + climb * HEIGHT_M, sin(a) * r)
		leaf.rotation = Vector3(_age * 9.0 + info.z, -a, sin(_age * 13.0 + info.z) * 1.2)

	# Twigs tumble lower down.
	for i: int in range(_twigs.size()):
		var info: Vector3 = _twig_info[i]
		var climb: float = fmod(info.x + _age * 0.25, 1.0) * 0.6
		var r: float = _radius * (0.25 + 0.6 * climb) * info.y * grow
		var a: float = info.z + spin * 1.1
		var twig: MeshInstance3D = _twigs[i]
		twig.position = Vector3(cos(a) * r, 0.1 + climb * HEIGHT_M, sin(a) * r)
		twig.rotation = Vector3(spin * 1.7, spin * 2.3, 0.0)

	_floor.rotation.y = -spin * 0.3
	_floor.scale = Vector3(grow, 0.08, grow)
	_floor_mat.albedo_color.a = (0.35 + 0.2 * gust) * grow


## Dust: see-through, lit by the sun (darker on its shady side), takes shadows. No glow.
static func _dusty(c: Color) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = 1.0
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return m
