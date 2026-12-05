extends Node3D
## Air's tornado (`@` and `∞`, geometry `spin`): a spinning funnel of wind rings around the fighter, narrow at the
## feet and wide at the top, with wind streaks and bits of debris whirling around it. The ring on the floor is
## the real hit radius (`radiusM`). Every damage tick it gusts outwards for a moment.
## Pure view: WorldView feeds it the fighter's interpolated position every frame.

const HEIGHT_M: float = 2.6
const RINGS: int = 7
const STREAKS: int = 14
const DEBRIS: int = 8
const SPIN_RAD_S: float = 9.0
const FADE_IN_S: float = 0.12
const GUST_S: float = 0.14

var _radius: float = 2.6
var _tick_s: float = 0.25
var _age: float = 0.0
var _funnel: Node3D
var _rings: Array[MeshInstance3D] = []
var _ring_mats: Array[StandardMaterial3D] = []
var _streaks: Array[MeshInstance3D] = []
var _streak_seed: Array[Vector3] = []   ## (height share, radius share, phase)
var _debris: Array[MeshInstance3D] = []
var _debris_seed: Array[Vector3] = []
var _floor: MeshInstance3D
var _floor_mat: StandardMaterial3D
var _floor_fill: MeshInstance3D
var _floor_fill_mat: StandardMaterial3D


func setup(color: Color, geometry: Dictionary) -> void:
	_radius = float(geometry.get("radiusM", 2.6))
	_tick_s = maxf(0.05, float(geometry.get("tickMs", 250.0)) / 1000.0)
	var wind: Color = color.lerp(Color.WHITE, 0.3)

	_funnel = Node3D.new()
	add_child(_funnel)
	for i: int in range(RINGS):
		var t: float = float(i) / float(RINGS - 1)
		var torus: TorusMesh = TorusMesh.new()
		torus.inner_radius = 0.9
		torus.outer_radius = 1.0
		torus.rings = 40
		torus.ring_segments = 4
		var mat: StandardMaterial3D = _material(Color(wind.r, wind.g, wind.b, 0.42 - 0.18 * t), true)
		var ring: MeshInstance3D = MeshInstance3D.new()
		ring.mesh = torus
		ring.material_override = mat
		ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		_funnel.add_child(ring)
		_rings.append(ring)
		_ring_mats.append(mat)

	var streak_mat: StandardMaterial3D = _material(Color(wind.r, wind.g, wind.b, 0.75), true)
	var streak_mesh: BoxMesh = BoxMesh.new()
	streak_mesh.size = Vector3(0.7, 0.035, 0.035)
	var rng: RandomNumberGenerator = RandomNumberGenerator.new()
	rng.seed = 7
	for i: int in range(STREAKS):
		var s: MeshInstance3D = MeshInstance3D.new()
		s.mesh = streak_mesh
		s.material_override = streak_mat
		s.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		_funnel.add_child(s)
		_streaks.append(s)
		_streak_seed.append(Vector3(rng.randf_range(0.05, 0.95), rng.randf_range(0.75, 1.05), rng.randf() * TAU))

	var debris_mat: StandardMaterial3D = StandardMaterial3D.new()
	debris_mat.albedo_color = color.darkened(0.2)
	debris_mat.emission_enabled = true
	debris_mat.emission = color
	debris_mat.emission_energy_multiplier = 0.25
	var debris_mesh: BoxMesh = BoxMesh.new()
	debris_mesh.size = Vector3(0.14, 0.14, 0.14)
	for i: int in range(DEBRIS):
		var d: MeshInstance3D = MeshInstance3D.new()
		d.mesh = debris_mesh
		d.material_override = debris_mat
		_funnel.add_child(d)
		_debris.append(d)
		_debris_seed.append(Vector3(rng.randf_range(0.1, 0.7), rng.randf_range(0.5, 0.95), rng.randf() * TAU))

	# The real reach on the floor: an outline ring and a faint fill.
	var edge: TorusMesh = TorusMesh.new()
	edge.inner_radius = _radius - 0.06
	edge.outer_radius = _radius + 0.06
	edge.rings = 64
	edge.ring_segments = 4
	_floor_mat = _material(Color(color.r, color.g, color.b, 0.6), true)
	_floor = MeshInstance3D.new()
	_floor.mesh = edge
	_floor.material_override = _floor_mat
	_floor.scale = Vector3(1.0, 0.15, 1.0)
	_floor.position.y = 0.04
	_floor.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_floor)
	var disc: CylinderMesh = CylinderMesh.new()
	disc.top_radius = _radius
	disc.bottom_radius = _radius
	disc.height = 0.01
	disc.radial_segments = 48
	_floor_fill_mat = _material(Color(color.r, color.g, color.b, 0.12), true)
	_floor_fill = MeshInstance3D.new()
	_floor_fill.mesh = disc
	_floor_fill.material_override = _floor_fill_mat
	_floor_fill.position.y = 0.03
	_floor_fill.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_floor_fill)


## `origin` = the fighter's rendered position (feet).
func update_spin(origin: Vector3, delta: float) -> void:
	_age += delta
	position = Vector3(origin.x, 0.0, origin.z)
	var grow: float = clampf(_age / FADE_IN_S, 0.0, 1.0)
	var since_tick: float = fmod(_age, _tick_s)
	var gust: float = exp(-since_tick / GUST_S * 3.0)
	var spin: float = _age * SPIN_RAD_S

	# Funnel: wide at the top, narrow at the feet, each ring wobbling around the axis and turning on its own.
	for i: int in range(_rings.size()):
		var t: float = float(i) / float(_rings.size() - 1)
		var r: float = _radius * (0.28 + 0.62 * t) * (0.85 + 0.15 * gust) * grow
		var ring: MeshInstance3D = _rings[i]
		ring.position = Vector3(cos(spin * 0.7 + t * 3.0) * 0.12 * t, 0.15 + t * HEIGHT_M, sin(spin * 0.7 + t * 3.0) * 0.12 * t)
		ring.rotation = Vector3(sin(spin * 0.5 + t * 2.0) * 0.12, spin * (1.0 + t * 0.6), cos(spin * 0.4 + t) * 0.12)
		ring.scale = Vector3(r, r * 2.2, r)
		_ring_mats[i].albedo_color.a = (0.42 - 0.18 * t) * (0.8 + 0.3 * gust)

	# Wind streaks: short bright dashes flying around the funnel, tangent to their circle.
	for i: int in range(_streaks.size()):
		var info: Vector3 = _streak_seed[i]
		var h: float = info.x * HEIGHT_M
		var r: float = _radius * (0.3 + 0.6 * info.x) * info.y * grow
		var a: float = info.z + spin * (1.3 + 0.4 * info.y)
		var s: MeshInstance3D = _streaks[i]
		s.position = Vector3(cos(a) * r, 0.2 + h, sin(a) * r)
		s.rotation.y = -(a + PI * 0.5)  # along the circle
		s.scale = Vector3(1.0 + gust, 1.0, 1.0)

	# Debris: little blocks spiralling up and around.
	for i: int in range(_debris.size()):
		var info: Vector3 = _debris_seed[i]
		var climb: float = fmod(info.x + _age * 0.45, 1.0)
		var r: float = _radius * (0.25 + 0.6 * climb) * info.y * grow
		var a: float = info.z + spin * 1.1
		var d: MeshInstance3D = _debris[i]
		d.position = Vector3(cos(a) * r, 0.1 + climb * HEIGHT_M, sin(a) * r)
		d.rotation = Vector3(spin * 1.7, spin * 2.3, 0.0)

	_floor.rotation.y = -spin * 0.3
	_floor.scale = Vector3(grow, 0.15, grow)
	_floor_mat.albedo_color.a = 0.4 + 0.35 * gust
	_floor_fill.scale = Vector3(grow, 1.0, grow)
	_floor_fill_mat.albedo_color.a = 0.08 + 0.1 * gust


## See-through. `lit` = shaded by the sun like the arena (darker on the far side, takes shadows), no glow.
static func _material(c: Color, lit: bool) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_PER_PIXEL if lit else BaseMaterial3D.SHADING_MODE_UNSHADED
	m.roughness = 0.9
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.disable_receive_shadows = not lit
	m.albedo_color = c
	return m
