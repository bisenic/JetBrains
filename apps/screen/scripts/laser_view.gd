extends Node3D
## Idea's laser (`||`, geometry `beam`): two eye lasers, side by side, from Idea's eyes to where the server says the
## beam ends (its range, or the first obstacle). Nature style: thin red-orange heat rays whose core is a little
## brighter than white (HDR ~1.5x) so the WorldEnvironment glow gives them a soft halo, an additive haze of the
## owner's colour, small hot spots at the eyes and the impact, and a scorched strip on the ground over the real hit
## band (`widthM`). They start at the eyes and spread a little, flicker, pulse on every damage tick and cast shadows.
## Pure view: WorldView feeds it the interpolated shooter position and the beam end every frame.

## Eyes: on the visor side of the head (CharacterView), a little apart.
const EYE_Y: float = 1.36
const EYE_FORWARD: float = 0.28
const EYE_APART: float = 0.1
## Where the beams end: lower than the eyes (they aim at the target's body), spread across the hit band.
const END_Y: float = 0.95
const CORE_RADIUS: float = 0.035
const GLOW_RADIUS: float = 0.09
const FADE_IN_S: float = 0.06
## How long a tick's pulse lasts.
const PULSE_S: float = 0.12
## HDR multiplier of the core and the hot spots (> 1 = picked up by the environment glow, threshold 1.0).
const CORE_HDR: float = 1.5
const SPOT_HDR: float = 1.8

var _beams: Array[Node3D] = []          ## one per eye, local +x along the beam
var _cores: Array[MeshInstance3D] = []
var _glows: Array[MeshInstance3D] = []
var _emitters: Array[MeshInstance3D] = []
var _impacts: Array[MeshInstance3D] = []
var _floor: MeshInstance3D
var _core_mat: StandardMaterial3D
var _glow_mat: StandardMaterial3D
var _spot_mat: StandardMaterial3D
var _core_color: Color
var _floor_mat: StandardMaterial3D
var _age: float = 0.0
var _tick_s: float = 0.3
var _width_m: float = 0.9


func setup(color: Color, geometry: Dictionary) -> void:
	_tick_s = maxf(0.05, float(geometry.get("tickMs", 300.0)) / 1000.0)
	_width_m = float(geometry.get("widthM", 0.9))
	# A heat ray: red-orange like hot metal. The core is a bit brighter than white so it glows softly.
	var heat: Color = Color("#ff5a2a").lerp(color, 0.25)
	_core_color = _hdr(heat.lerp(Color("#ffc08a"), 0.3), CORE_HDR)
	_core_mat = _material(_core_color, false)
	_glow_mat = _material(Color(heat.r, heat.g, heat.b, 0.4), true)
	_glow_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	_spot_mat = _material(_hdr(Color(1.0, 0.6, 0.32, 0.9), SPOT_HDR), true)
	_spot_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	var spark_mat: StandardMaterial3D = _spot_mat
	for i: int in range(2):
		var beam: Node3D = Node3D.new()
		add_child(beam)
		var core: MeshInstance3D = _cylinder(CORE_RADIUS, _core_mat)
		var glow: MeshInstance3D = _cylinder(GLOW_RADIUS, _glow_mat)
		beam.add_child(glow)
		beam.add_child(core)
		_beams.append(beam)
		_cores.append(core)
		_glows.append(glow)
		var emitter: MeshInstance3D = _sphere(0.07, spark_mat)
		add_child(emitter)
		_emitters.append(emitter)
		var impact: MeshInstance3D = _sphere(0.12, spark_mat)
		add_child(impact)
		_impacts.append(impact)

	# The real hit band on the floor, as wide as `widthM`: scorched earth. It takes the arena's shadows.
	_floor_mat = StandardMaterial3D.new()
	_floor_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_floor_mat.albedo_color = Color(0.2, 0.15, 0.1, 0.3)
	_floor_mat.roughness = 1.0
	# Where the beam hits must always show: drawn over the grass (and anything else in the way).
	_floor_mat.no_depth_test = true
	_floor_mat.render_priority = 3
	var quad: PlaneMesh = PlaneMesh.new()
	quad.size = Vector2(1.0, _width_m)
	_floor = MeshInstance3D.new()
	_floor.mesh = quad
	_floor.material_override = _floor_mat
	_floor.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_floor)


## `origin` = the shooter's rendered position (feet), `end` = where the beam stops (x/z, any y).
func update_beam(origin: Vector3, end: Vector3, delta: float) -> void:
	_age += delta
	position = Vector3(origin.x, 0.0, origin.z)
	var flat: Vector3 = Vector3(end.x - origin.x, 0.0, end.z - origin.z)
	var length: float = maxf(flat.length(), 0.05)
	var forward: Vector3 = flat / length
	var right: Vector3 = Vector3(-forward.z, 0.0, forward.x)

	var since_tick: float = fmod(_age, _tick_s)
	var pulse: float = exp(-since_tick / PULSE_S * 3.0)
	var flicker: float = 0.92 + 0.08 * sin(_age * 70.0) * sin(_age * 23.0)
	var grow: float = clampf(_age / FADE_IN_S, 0.0, 1.0)
	var thick: float = flicker * (1.0 + 0.45 * pulse)
	var spread: float = maxf(_width_m * 0.5 - GLOW_RADIUS, EYE_APART)

	for i: int in range(2):
		var side: float = -1.0 if i == 0 else 1.0
		var eye: Vector3 = forward * EYE_FORWARD + right * (EYE_APART * side) + Vector3.UP * EYE_Y
		var tip: Vector3 = forward * length + right * (spread * side) + Vector3.UP * END_Y
		tip = eye.lerp(tip, grow)
		var along: Vector3 = tip - eye
		var beam_len: float = maxf(along.length(), 0.01)
		var x_axis: Vector3 = along / beam_len
		var z_axis: Vector3 = x_axis.cross(Vector3.UP).normalized()
		var y_axis: Vector3 = z_axis.cross(x_axis)
		var beam: Node3D = _beams[i]
		beam.position = eye
		beam.basis = Basis(x_axis, y_axis, z_axis)
		for m: MeshInstance3D in [_glows[i], _cores[i]]:
			m.scale = Vector3(thick, beam_len, thick)
			m.position = Vector3(beam_len * 0.5, 0.0, 0.0)
		_emitters[i].position = eye
		_emitters[i].scale = Vector3.ONE * (0.8 + 0.4 * pulse) * flicker
		_impacts[i].position = tip
		_impacts[i].scale = Vector3.ONE * (0.6 + 0.6 * pulse) * flicker * grow
	_glow_mat.albedo_color.a = 0.32 + 0.22 * pulse
	_core_mat.albedo_color = _core_color * (1.0 + 0.25 * pulse)
	_core_mat.albedo_color.a = 1.0

	var yaw: float = atan2(forward.z, forward.x)
	_floor.rotation.y = -yaw
	_floor.position = forward * (length * 0.5) + Vector3.UP * 0.04
	_floor.scale = Vector3(length, 1.0, 1.0)
	_floor_mat.albedo_color.a = (0.22 + 0.1 * pulse) * grow


## `c` brighter than white (rgb x `k`, alpha kept): unshaded materials output it as HDR.
static func _hdr(c: Color, k: float) -> Color:
	return Color(c.r * k, c.g * k, c.b * k, c.a)


## Unshaded; `transparent` = alpha blended (still casts a shadow).
static func _material(c: Color, transparent: bool) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	if transparent:
		m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.disable_receive_shadows = true
	m.albedo_color = c
	return m


## A unit-long cylinder lying along local +x (scale its y to set the length). Casts a shadow.
static func _cylinder(radius: float, mat: Material) -> MeshInstance3D:
	var mesh: CylinderMesh = CylinderMesh.new()
	mesh.top_radius = radius
	mesh.bottom_radius = radius
	mesh.height = 1.0
	mesh.radial_segments = 12
	mesh.rings = 1
	var holder: MeshInstance3D = MeshInstance3D.new()
	holder.mesh = mesh
	holder.material_override = mat
	holder.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	holder.rotation.z = -PI * 0.5  # mesh y axis -> +x
	return holder


static func _sphere(radius: float, mat: Material) -> MeshInstance3D:
	var mesh: SphereMesh = SphereMesh.new()
	mesh.radius = radius
	mesh.height = radius * 2.0
	mesh.radial_segments = 12
	mesh.rings = 6
	var node: MeshInstance3D = MeshInstance3D.new()
	node.mesh = mesh
	node.material_override = mat
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return node
