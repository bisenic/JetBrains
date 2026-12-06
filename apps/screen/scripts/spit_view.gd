class_name SpitView
extends Node3D
## A mosquito's spit (`snapshot.projectiles[]` with `kind: "spit"`): a small glowing ball of venom with a soft
## halo around it. It drips as it flies and splashes into a puddle where it ends. WorldView moves it along the server's path (local +x is
## the flight direction) and calls `animate` every frame, then `release` when the server drops it.

const GOO: Color = Color(0.72, 0.28, 1.0)
const GOO_DARK: Color = Color(0.28, 0.07, 0.42)
## The ball's hot centre: almost white, so it reads as light and not as a purple pebble.
const CORE: Color = Color(1.0, 0.86, 1.0)
## The halo is this many ball radii across, and breathes by this share.
const HALO_SIZE: float = 5.5
const HALO_PULSE: float = 0.12
## It leaves the mouth this high above the usual shot height and sinks to it in this many seconds.
const MOUTH_UP_M: float = 0.75
const SINK_S: float = 0.3
const RADIUS_M: float = 0.2
const SPLASH_S: float = 1.3

static var _shared: Dictionary = {}

var _glob: MeshInstance3D
var _halo: MeshInstance3D
var _drips: CPUParticles3D
var _age: float = 0.0
var _released: bool = false


## Glowing venom, shared by every glob (and by the one a mosquito gathers at its mouth).
static func goo_material() -> StandardMaterial3D:
	if _shared.has("goo"):
		return _shared["goo"]
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.albedo_color = GOO
	m.roughness = 0.25
	m.emission_enabled = true
	m.emission = GOO
	m.emission_energy_multiplier = 1.6
	_shared["goo"] = m
	return m


## The flying ball itself: unshaded and brighter than white, so it glows the same in light and in shadow.
static func _ball_material() -> StandardMaterial3D:
	if _shared.has("ball"):
		return _shared["ball"]
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.albedo_color = Color(CORE.r * 1.8, CORE.g * 1.8, CORE.b * 1.8)
	_shared["ball"] = m
	return m


## The light around the ball: a soft round glow that always faces the camera and adds to what is behind it.
static func _halo_material() -> StandardMaterial3D:
	if _shared.has("halo"):
		return _shared["halo"]
	var falloff: Gradient = Gradient.new()
	# Both ends first: `add_point` shifts the indexes of the points after it.
	falloff.set_color(0, Color(1, 1, 1, 1))
	falloff.set_color(1, Color(1, 1, 1, 0))
	falloff.add_point(0.25, Color(1, 1, 1, 0.7))
	falloff.add_point(0.6, Color(1, 1, 1, 0.22))
	var glow: GradientTexture2D = GradientTexture2D.new()
	glow.gradient = falloff
	glow.fill = GradientTexture2D.FILL_RADIAL
	glow.fill_from = Vector2(0.5, 0.5)
	glow.fill_to = Vector2(1.0, 0.5)
	glow.width = 64
	glow.height = 64
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	m.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	m.billboard_keep_scale = true
	m.no_depth_test = true
	m.albedo_texture = glow
	m.albedo_color = Color(GOO.r * 1.5, GOO.g * 1.5, GOO.b * 1.5, 0.9)
	_shared["halo"] = m
	return m


static func _assets() -> Dictionary:
	if _shared.has("glob"):
		return _shared
	var glob: SphereMesh = SphereMesh.new()
	glob.radius = RADIUS_M
	glob.height = RADIUS_M * 2.0
	glob.radial_segments = 10
	glob.rings = 5
	var drop: SphereMesh = SphereMesh.new()
	drop.radius = 0.05
	drop.height = 0.1
	drop.radial_segments = 6
	drop.rings = 3
	var drop_mat: StandardMaterial3D = StandardMaterial3D.new()
	drop_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	drop_mat.vertex_color_use_as_albedo = true
	drop.material = drop_mat
	var fade: Gradient = Gradient.new()
	fade.set_color(0, Color(GOO.r * 1.5, GOO.g * 1.5, GOO.b * 1.5))
	fade.set_color(1, GOO_DARK)
	var shrink: Curve = Curve.new()
	shrink.add_point(Vector2(0.0, 1.0))
	shrink.add_point(Vector2(1.0, 0.0))
	# The puddle: a soft round stain, drawn flat on the ground.
	var stain: GradientTexture2D = GradientTexture2D.new()
	var ring: Gradient = Gradient.new()
	ring.set_color(0, Color(1, 1, 1, 1))
	ring.set_color(1, Color(1, 1, 1, 0))
	ring.add_point(0.75, Color(1, 1, 1, 0.9))
	stain.gradient = ring
	stain.fill = GradientTexture2D.FILL_RADIAL
	stain.fill_from = Vector2(0.5, 0.5)
	stain.fill_to = Vector2(1.0, 0.5)
	stain.width = 64
	stain.height = 64
	var puddle: PlaneMesh = PlaneMesh.new()
	puddle.size = Vector2(1.0, 1.0)
	var halo: QuadMesh = QuadMesh.new()
	halo.size = Vector2.ONE * RADIUS_M * HALO_SIZE
	_shared["halo_quad"] = halo
	_shared["glob"] = glob
	_shared["drop"] = drop
	_shared["fade"] = fade
	_shared["shrink"] = shrink
	_shared["stain"] = stain
	_shared["puddle"] = puddle
	return _shared


func setup() -> void:
	var a: Dictionary = _assets()
	_glob = MeshInstance3D.new()
	_glob.mesh = a["glob"]
	_glob.material_override = _ball_material()
	_glob.position.y = MOUTH_UP_M
	_glob.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_glob)
	# The halo is not the ball's child: the ball wobbles, the light around it only breathes.
	_halo = MeshInstance3D.new()
	_halo.mesh = a["halo_quad"]
	_halo.material_override = _halo_material()
	_halo.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_halo.position.y = MOUTH_UP_M
	add_child(_halo)
	_drips = _droplets(a, 14, 0.4)
	_drips.direction = Vector3(-1.0, 0.2, 0.0)
	_drips.spread = 35.0
	_drips.initial_velocity_min = 0.4
	_drips.initial_velocity_max = 1.4
	_drips.emission_shape = CPUParticles3D.EMISSION_SHAPE_SPHERE
	_drips.emission_sphere_radius = RADIUS_M * 0.6
	_glob.add_child(_drips)


func _droplets(a: Dictionary, amount: int, life: float) -> CPUParticles3D:
	var p: CPUParticles3D = CPUParticles3D.new()
	p.mesh = a["drop"]
	p.amount = amount
	p.lifetime = life
	p.local_coords = false
	p.gravity = Vector3(0.0, -7.0, 0.0)
	p.scale_amount_min = 0.5
	p.scale_amount_max = 1.2
	p.scale_amount_curve = a["shrink"]
	p.color_ramp = a["fade"]
	p.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return p


func animate(delta: float) -> void:
	if _released:
		return
	_age += delta
	# From the mouth down to chest height: a round ball that quivers a little, with its light breathing around it.
	var sink: float = clampf(_age / SINK_S, 0.0, 1.0)
	_glob.position.y = MOUTH_UP_M * (1.0 - sink * sink * (3.0 - 2.0 * sink))
	var grow: float = minf(1.0, _age / 0.08)
	var wobble: float = 0.06 * sin(_age * 26.0)
	_glob.scale = Vector3(1.1 + wobble, 1.0 - wobble * 0.5, 1.0 - wobble * 0.5) * maxf(grow, 0.2)
	_halo.position.y = _glob.position.y
	_halo.scale = Vector3.ONE * (1.0 + HALO_PULSE * sin(_age * 14.0)) * maxf(grow, 0.2)


## The server dropped it (it hit, or flew out its range): splash, leave a puddle for a moment, then go.
func release() -> void:
	if _released:
		return
	_released = true
	var a: Dictionary = _assets()
	_glob.visible = false
	_halo.visible = false
	_drips.emitting = false
	var burst: CPUParticles3D = _droplets(a, 16, 0.5)
	burst.one_shot = true
	burst.explosiveness = 1.0
	burst.direction = Vector3.UP
	burst.spread = 75.0
	burst.initial_velocity_min = 1.5
	burst.initial_velocity_max = 3.6
	burst.position = _glob.position
	add_child(burst)
	burst.emitting = true

	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.albedo_texture = a["stain"]
	mat.albedo_color = Color(GOO.r, GOO.g, GOO.b, 0.75)
	var puddle: MeshInstance3D = MeshInstance3D.new()
	puddle.mesh = a["puddle"]
	puddle.material_override = mat
	puddle.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	puddle.rotation = Vector3.ZERO
	puddle.position.y = 0.07 - position.y   # flat on the ground, whatever height the shot flew at
	puddle.scale = Vector3.ONE * 0.2
	add_child(puddle)
	var tween: Tween = create_tween()
	tween.set_parallel(true)
	tween.tween_property(puddle, "scale", Vector3.ONE * 1.3, 0.18).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tween.tween_property(mat, "albedo_color:a", 0.0, SPLASH_S - 0.3).set_delay(0.3)
	tween.chain().tween_callback(queue_free)
