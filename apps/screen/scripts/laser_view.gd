extends Node3D
## Idea's laser (`||`, geometry `beam`): two eye lasers, side by side, from Idea's eyes to where the server says the
## beam ends (its range, or the first obstacle). Each eye beam is Binbun's CC0 beam (`vfx/beam`): a hot core, a
## spiralling energy shell, flares and a ball at the eye, particles drawn along the beam and a burst at the impact.
## Around that: sparks that fly off the impact and fall, a shock ring on every damage tick, warm light on the
## ground at the impact and the eyes, and a charred strip with molten tracks over the real hit band (`widthM`,
## `shaders/laser_scorch.gdshader`). The beams shoot out when the laser starts and pinch out when it ends; the
## ground then cools down and the node removes itself (`release`).
## Pure view: WorldView feeds it the interpolated shooter position and the beam end every frame.

const BEAM_SCENE: PackedScene = preload("res://vfx/beam/effects/base_beam_vfx.tscn")
const SCORCH_SHADER: Shader = preload("res://shaders/laser_scorch.gdshader")

## Eyes: on the visor side of the head (CharacterView), a little apart.
const EYE_Y: float = 1.36
const EYE_FORWARD: float = 0.28
const EYE_APART: float = 0.1
## Where the beams end: lower than the eyes (they aim at the target's body), spread across the hit band.
const END_Y: float = 0.95
const BEAM_RADIUS: float = 0.045
const START_RADIUS: float = 0.08
## The pack's flares at the eye are made for a thick cannon beam: this share of their length fits an eye laser.
const FLARE_SCALE: float = 0.45
## ... and so is the ball at the impact.
const END_BALL_SCALE: float = 0.55
## Metres of beam per repeat of the noise texture (long = stretched streaks).
const NOISE_REPEAT_M: float = 2.5
const OPEN_S: float = 0.09
const CLOSE_S: float = 0.14
## After the laser ends: the ground cools and the last sparks land.
const COOL_S: float = 0.6
const LINGER_S: float = 0.9
## How long a tick's pulse and its shock ring last.
const PULSE_S: float = 0.12
const RING_S: float = 0.24
## HDR multiplier of the beam's colours (> 1 = picked up by the environment glow, threshold 1.0).
const EMISSION: float = 2.4
const IMPACT_LIGHT: float = 2.6
const EYE_LIGHT: float = 0.9

static var _noise: NoiseTexture2D

var _beams: Array[Node3D] = []          ## one per eye, local -z along the beam
var _rings: Array[MeshInstance3D] = []  ## one per beam end
var _ring_mat: StandardMaterial3D
var _sparks: CPUParticles3D
var _impact_light: OmniLight3D
var _eye_light: OmniLight3D
var _floor: MeshInstance3D
var _floor_mat: ShaderMaterial
var _age: float = 0.0
var _closing_s: float = -1.0   ## >= 0 once released
var _tick_s: float = 0.3
var _width_m: float = 0.9


func _ready() -> void:
	set_process(false)


func setup(color: Color, geometry: Dictionary) -> void:
	_tick_s = maxf(0.05, float(geometry.get("tickMs", 300.0)) / 1000.0)
	_width_m = float(geometry.get("widthM", 0.9))
	# A heat ray: red-orange like hot metal, with a little of the owner's colour.
	var heat: Color = Color("#ff5a2a").lerp(color, 0.25)
	var core: Color = heat.lerp(Color("#ffe2b8"), 0.6)
	var deep: Color = heat.darkened(0.25)
	deep.s = minf(1.0, deep.s + 0.2)

	for i: int in range(2):
		var beam: Node3D = BEAM_SCENE.instantiate()
		_own_resources(beam)
		add_child(beam)
		beam.call("_setup_effect")  # it does this on entering the tree; this view may be set up outside one
		beam.set("primary_color", core)
		beam.set("secondary_color", heat)
		beam.set("tertiary_color", deep)
		beam.set("emission", EMISSION)
		beam.set("noise_texture", _noise_texture())
		beam.set("noise_twist", 2.0)
		beam.set("scroll_speed", Vector2(0.0, 3.0))
		beam.set("edge_softness", 0.6)
		beam.set("beam_radius", BEAM_RADIUS)
		beam.set("start_radius", START_RADIUS)
		beam.set("start_flare", 0.3)
		beam.set("pulse_strength", 0.012)
		beam.set("start_amount", 24)
		beam.set("end_amount", 32)
		for flare_name: String in ["BeamPivot/BeamFlare1", "BeamPivot/BeamFlare2"]:
			var flare: Node3D = beam.get_node(flare_name)
			flare.scale = Vector3(1.0, FLARE_SCALE, 1.0)  # its mesh's y runs along the beam
			flare.position.z *= FLARE_SCALE
		(beam.get_node("BeamEndPivot/BeamEnd") as Node3D).scale = Vector3.ONE * END_BALL_SCALE
		_beams.append(beam)

	# A shock ring round each beam end on every damage tick.
	_ring_mat = StandardMaterial3D.new()
	_ring_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_ring_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_ring_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	_ring_mat.albedo_color = Color(core.r * EMISSION, core.g * EMISSION, core.b * EMISSION, 0.0)
	var torus: TorusMesh = TorusMesh.new()
	torus.inner_radius = 0.86
	torus.outer_radius = 1.0
	torus.rings = 24
	torus.ring_segments = 6
	for i: int in range(2):
		var ring: MeshInstance3D = MeshInstance3D.new()
		ring.mesh = torus
		ring.material_override = _ring_mat
		ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(ring)
		_rings.append(ring)

	# Sparks off the impact: they fly back towards the shooter and fall.
	var spark_mat: StandardMaterial3D = StandardMaterial3D.new()
	spark_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	spark_mat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	spark_mat.albedo_color = Color(heat.r * 3.0, heat.g * 3.0 + 0.6, heat.b * 3.0 + 0.2)
	var spark_mesh: QuadMesh = QuadMesh.new()
	spark_mesh.size = Vector2(0.06, 0.06)
	spark_mesh.material = spark_mat
	var shrink: Curve = Curve.new()
	shrink.add_point(Vector2(0.0, 1.0))
	shrink.add_point(Vector2(1.0, 0.0))
	_sparks = CPUParticles3D.new()
	_sparks.mesh = spark_mesh
	_sparks.amount = 30
	_sparks.lifetime = 0.5
	_sparks.randomness = 0.5
	_sparks.local_coords = false
	_sparks.emission_shape = CPUParticles3D.EMISSION_SHAPE_SPHERE
	_sparks.emission_sphere_radius = _width_m * 0.3
	_sparks.spread = 50.0
	_sparks.initial_velocity_min = 2.0
	_sparks.initial_velocity_max = 5.5
	_sparks.gravity = Vector3(0.0, -12.0, 0.0)
	_sparks.scale_amount_min = 0.5
	_sparks.scale_amount_max = 1.2
	_sparks.scale_amount_curve = shrink
	_sparks.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_sparks.emitting = false
	add_child(_sparks)

	_impact_light = _light(heat, 3.2)
	_eye_light = _light(heat, 1.8)

	# The real hit band on the floor, as wide as `widthM`: charred, with a molten track under each beam.
	_floor_mat = ShaderMaterial.new()
	_floor_mat.shader = SCORCH_SHADER
	_floor_mat.set_shader_parameter("hot_color", Vector3(heat.r, heat.g, heat.b))
	_floor_mat.set_shader_parameter("width_m", _width_m)
	_floor_mat.set_shader_parameter("track_start", clampf(EYE_APART / (_width_m * 0.5), 0.0, 1.0))
	_floor_mat.set_shader_parameter("track_end", clampf(_spread() / (_width_m * 0.5), 0.0, 1.0))
	_floor_mat.set_shader_parameter("fade", 0.0)
	# Drawn over the grass (the shader skips the depth test), but before the beams and sparks, so they stay on top.
	_floor_mat.render_priority = -1
	var quad: PlaneMesh = PlaneMesh.new()
	quad.size = Vector2(1.0, _width_m)
	_floor = MeshInstance3D.new()
	_floor.mesh = quad
	_floor.material_override = _floor_mat
	_floor.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_floor)


## `origin` = the shooter's rendered position (feet), `end` = where the beam stops (x/z, any y).
func update_beam(origin: Vector3, end: Vector3, delta: float) -> void:
	if _closing_s >= 0.0:
		return
	_age += delta
	position = Vector3(origin.x, 0.0, origin.z)
	var flat: Vector3 = Vector3(end.x - origin.x, 0.0, end.z - origin.z)
	var length: float = maxf(flat.length(), 0.05)
	var forward: Vector3 = flat / length
	var right: Vector3 = Vector3(-forward.z, 0.0, forward.x)

	var since_tick: float = fmod(_age, _tick_s)
	var pulse: float = exp(-since_tick / PULSE_S * 3.0)
	var flicker: float = 0.92 + 0.08 * sin(_age * 70.0) * sin(_age * 23.0)
	var open: float = clampf(_age / OPEN_S, 0.02, 1.0)  # the beams shoot out from the eyes
	var spread: float = _spread()
	var ring_k: float = clampf(since_tick / RING_S, 0.0, 1.0)
	var ring_size: float = lerpf(0.08, 0.4, 1.0 - (1.0 - ring_k) * (1.0 - ring_k))

	for i: int in range(2):
		var side: float = -1.0 if i == 0 else 1.0
		var eye: Vector3 = forward * EYE_FORWARD + right * (EYE_APART * side) + Vector3.UP * EYE_Y
		var tip: Vector3 = forward * length + right * (spread * side) + Vector3.UP * END_Y
		var along: Vector3 = (tip - eye) * open
		var beam_len: float = maxf(along.length(), 0.01)
		var dir: Vector3 = along / beam_len
		var beam: Node3D = _beams[i]
		beam.position = eye
		beam.basis = Basis.looking_at(dir, Vector3.UP)
		beam.set("beam_length", beam_len)
		beam.set("emission", EMISSION * flicker * (1.0 + 0.45 * pulse))
		beam.call("_set_shader_param", "beam_length", beam_len / NOISE_REPEAT_M)
		var ring_x: Vector3 = dir.cross(Vector3.UP).normalized()
		_rings[i].position = eye + along - dir * 0.05
		_rings[i].basis = Basis(ring_x, dir, ring_x.cross(dir)).scaled(Vector3.ONE * ring_size)
	_ring_mat.albedo_color.a = (1.0 - ring_k) * 0.9 if open >= 1.0 else 0.0

	var impact: Vector3 = forward * length + Vector3.UP * END_Y
	_sparks.position = impact - forward * 0.1
	_sparks.direction = (Vector3.UP * 0.9 - forward).normalized()
	_sparks.emitting = open >= 1.0
	_impact_light.position = impact - forward * 0.3
	_impact_light.light_energy = IMPACT_LIGHT * open * flicker * (0.7 + 0.6 * pulse)
	_eye_light.position = forward * (EYE_FORWARD + 0.35) + Vector3.UP * EYE_Y
	_eye_light.light_energy = EYE_LIGHT * open * flicker * (0.8 + 0.4 * pulse)

	_floor.rotation.y = -atan2(forward.z, forward.x)
	_floor.position = forward * (length * 0.5) + Vector3.UP * 0.04
	_floor.scale = Vector3(length, 1.0, 1.0)
	_floor_mat.set_shader_parameter("length_m", length)
	_floor_mat.set_shader_parameter("pulse", pulse)
	_floor_mat.set_shader_parameter("fade", open)


## The laser is over (WorldView calls this instead of freeing it): the beams close, the ground cools, then it
## removes itself.
func release() -> void:
	if _closing_s >= 0.0:
		return
	_closing_s = 0.0
	_sparks.emitting = false
	_ring_mat.albedo_color.a = 0.0
	for beam: Node3D in _beams:
		beam.set("start_emitting", false)
		beam.set("end_emitting", false)
	set_process(true)


func _process(delta: float) -> void:
	_closing_s += delta
	if _closing_s >= LINGER_S:
		queue_free()
		return
	var open: float = clampf(1.0 - _closing_s / CLOSE_S, 0.0, 1.0)
	for beam: Node3D in _beams:
		beam.visible = open > 0.0
		beam.scale = Vector3(maxf(open, 0.01), maxf(open, 0.01), 1.0)  # thinner and thinner, same length
	_impact_light.light_energy = IMPACT_LIGHT * open
	_eye_light.light_energy = EYE_LIGHT * open
	_floor_mat.set_shader_parameter("pulse", 0.0)
	_floor_mat.set_shader_parameter("heat", clampf(1.0 - _closing_s / COOL_S, 0.0, 1.0))
	_floor_mat.set_shader_parameter("fade", 1.0 - smoothstep(COOL_S * 0.6, LINGER_S, _closing_s))


## Half the distance between the two beam ends: they spread across the hit band.
func _spread() -> float:
	return maxf(_width_m * 0.5 - BEAM_RADIUS * 2.0, EYE_APART)


func _light(color: Color, reach: float) -> OmniLight3D:
	var light: OmniLight3D = OmniLight3D.new()
	light.light_color = color
	light.light_energy = 0.0
	light.omni_range = reach
	light.shadow_enabled = false
	add_child(light)
	return light


## The scene's meshes and materials are shared by every instance of it; the beam script resizes and recolours
## them, so each beam gets its own copies (before it enters the tree: the script collects them there).
static func _own_resources(node: Node) -> void:
	if node is GeometryInstance3D:
		var g: GeometryInstance3D = node
		g.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		if g.material_override != null:
			g.material_override = g.material_override.duplicate()
	if node is MeshInstance3D:
		var m: MeshInstance3D = node
		if m.mesh != null:
			m.mesh = m.mesh.duplicate()
	elif node is GPUParticles3D:
		var p: GPUParticles3D = node
		if p.process_material != null:
			p.process_material = p.process_material.duplicate()
		if p.draw_pass_1 != null:
			p.draw_pass_1 = p.draw_pass_1.duplicate()
	for child: Node in node.get_children():
		_own_resources(child)


## Streaky seamless noise for the beam's energy shell and flares (the pack's own slot is empty). Shared.
static func _noise_texture() -> NoiseTexture2D:
	if _noise == null:
		var noise: FastNoiseLite = FastNoiseLite.new()
		noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
		noise.frequency = 0.022
		noise.fractal_octaves = 2
		_noise = NoiseTexture2D.new()
		_noise.width = 256
		_noise.height = 256
		_noise.seamless = true
		_noise.noise = noise
	return _noise
