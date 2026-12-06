class_name ImpactView
extends Node3D
## A fighter took damage (`fx: hit` on a player): a spiky star bursts open on the body, sparks fly off it, a ring
## runs out over the floor in the fighter's colour, the fighter itself flashes white, and a heavy hit shakes the
## picture for a moment. Everything is sized by the damage, so a poison tick is a flicker and a bomb is a bang.
## Pure decoration: FxLayer makes one per hit and it removes itself.

const STAR_SHADER: Shader = preload("res://shaders/impact_star.gdshader")
## The star's height above the floor: chest height of a fighter.
const BODY_Y: float = 0.95
const STAR_S: float = 0.3
const SPARK_S: float = 0.45
const RING_S: float = 0.38
const FLASH_S: float = 0.16
## Damage that counts as a full-size hit; a hit this strong or stronger also shakes the picture.
const FULL_DMG: float = 22.0
const SHAKE_FROM: float = 0.75
const SHAKE_S: float = 0.16
const SHAKE_M: float = 0.2
const HOT: Color = Color(1.0, 0.82, 0.3)
const META_FLASH: StringName = &"impact_flash"
const META_FLASH_TWEEN: StringName = &"impact_flash_tween"

static var _shared: Dictionary = {}

var _age: float = 0.0
var _strength: float = 1.0
var _shaking: bool = false


static func _assets() -> Dictionary:
	if not _shared.is_empty():
		return _shared
	var quad: QuadMesh = QuadMesh.new()
	quad.size = Vector2(1.0, 1.0)
	# A spark: a thin bright sliver that points the way it flies and cools from white to orange to nothing.
	var spark_mat: StandardMaterial3D = StandardMaterial3D.new()
	spark_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	spark_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	spark_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	spark_mat.vertex_color_use_as_albedo = true
	spark_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	spark_mat.albedo_color = Color(2.2, 2.2, 2.2)
	var spark: BoxMesh = BoxMesh.new()
	spark.size = Vector3(0.035, 0.42, 0.035)
	spark.material = spark_mat
	var cool: Gradient = Gradient.new()
	# Both ends first: `add_point` shifts the indexes of the points after it.
	cool.set_color(0, Color(1.0, 1.0, 1.0, 1.0))
	cool.set_color(1, Color(1.0, 0.3, 0.05, 0.0))
	cool.add_point(0.35, Color(1.0, 0.78, 0.25, 1.0))
	var thin: Curve = Curve.new()
	thin.add_point(Vector2(0.0, 1.0))
	thin.add_point(Vector2(1.0, 0.15))
	var ring: TorusMesh = TorusMesh.new()
	ring.inner_radius = 0.88
	ring.outer_radius = 1.0
	ring.rings = 28
	ring.ring_segments = 4
	_shared = {"quad": quad, "spark": spark, "cool": cool, "thin": thin, "ring": ring}
	return _shared


## `damage`: what the hit took. `color`: the fighter's colour. `body`: the fighter's view (may be null): it flashes.
func setup(damage: float, color: Color, body: Node3D) -> void:
	var a: Dictionary = _assets()
	_strength = clampf(damage / FULL_DMG, 0.3, 1.5)

	var star_mat: ShaderMaterial = ShaderMaterial.new()
	star_mat.shader = STAR_SHADER
	star_mat.render_priority = 6
	star_mat.set_shader_parameter("tint", HOT.lerp(color, 0.35))
	star_mat.set_shader_parameter("turn", randf() * TAU)
	star_mat.set_shader_parameter("spikes", 6.0 + float(randi() % 3) * 2.0)
	star_mat.set_shader_parameter("energy", 2.2 + 1.6 * _strength)
	var star: MeshInstance3D = MeshInstance3D.new()
	star.mesh = a["quad"]
	star.material_override = star_mat
	star.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	star.position = Vector3(randf_range(-0.15, 0.15), BODY_Y + randf_range(-0.2, 0.25), randf_range(-0.15, 0.15))
	star.scale = Vector3.ONE * (1.6 + 2.6 * _strength)
	add_child(star)
	var star_tween: Tween = create_tween()
	star_tween.tween_method(func(v: float) -> void: star_mat.set_shader_parameter("progress", v), 0.0, 1.0, STAR_S)
	star_tween.tween_callback(star.queue_free)

	var sparks: CPUParticles3D = CPUParticles3D.new()
	sparks.mesh = a["spark"]
	sparks.amount = int(round(6.0 + 14.0 * _strength))
	sparks.lifetime = SPARK_S
	sparks.one_shot = true
	sparks.explosiveness = 1.0
	sparks.local_coords = false
	sparks.particle_flag_align_y = true
	sparks.direction = Vector3.UP
	sparks.spread = 110.0
	sparks.initial_velocity_min = 3.5 + 2.0 * _strength
	sparks.initial_velocity_max = 7.0 + 5.0 * _strength
	sparks.gravity = Vector3(0.0, -16.0, 0.0)
	sparks.damping_min = 2.0
	sparks.damping_max = 5.0
	sparks.scale_amount_min = 0.6
	sparks.scale_amount_max = 1.2
	sparks.scale_amount_curve = a["thin"]
	sparks.color_ramp = a["cool"]
	sparks.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	sparks.position = star.position
	add_child(sparks)
	sparks.emitting = true

	var ring_mat: StandardMaterial3D = StandardMaterial3D.new()
	ring_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	ring_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	ring_mat.albedo_color = Color(color.r * 1.4, color.g * 1.4, color.b * 1.4, 0.9)
	var ring: MeshInstance3D = MeshInstance3D.new()
	ring.mesh = a["ring"]
	ring.material_override = ring_mat
	ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	ring.position.y = 0.07
	ring.scale = Vector3(0.3, 0.04, 0.3)
	add_child(ring)
	var reach: float = 0.9 + 1.5 * _strength
	var ring_tween: Tween = create_tween()
	ring_tween.set_parallel(true)
	ring_tween.tween_property(ring, "scale", Vector3(reach, 0.04, reach), RING_S).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	ring_tween.tween_property(ring_mat, "albedo_color:a", 0.0, RING_S).set_ease(Tween.EASE_IN)

	if body != null:
		_flash(body)
	# Gone once the slowest part (the sparks) is over.
	get_tree().create_timer(SPARK_S + 0.15).timeout.connect(queue_free)


func _process(delta: float) -> void:
	_age += delta
	if _strength < SHAKE_FROM:
		return
	var camera: Camera3D = get_viewport().get_camera_3d()
	if camera == null:
		return
	if _age < SHAKE_S:
		var left: float = (1.0 - _age / SHAKE_S) * minf(_strength, 1.4)
		_shaking = true
		camera.h_offset = randf_range(-1.0, 1.0) * SHAKE_M * left
		camera.v_offset = randf_range(-1.0, 1.0) * SHAKE_M * left
	elif _shaking:
		_shaking = false
		camera.h_offset = 0.0
		camera.v_offset = 0.0


func _exit_tree() -> void:
	if _shaking and get_viewport() != null and get_viewport().get_camera_3d() != null:
		get_viewport().get_camera_3d().h_offset = 0.0
		get_viewport().get_camera_3d().v_offset = 0.0


## The fighter's model lights up white for a blink. One overlay material per fighter, kept on the view, so hits
## that land on top of each other just start the blink again.
func _flash(body: Node3D) -> void:
	var model: Node = body.find_child("Model", true, false)
	if model == null:
		return
	var mat: StandardMaterial3D = body.get_meta(META_FLASH) if body.has_meta(META_FLASH) else null
	if mat == null:
		mat = StandardMaterial3D.new()
		mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
		body.set_meta(META_FLASH, mat)
	var meshes: Array[Node] = model.find_children("*", "MeshInstance3D", true, false)
	for mesh: Node in meshes:
		(mesh as MeshInstance3D).material_overlay = mat
	mat.albedo_color = Color(1.0, 0.95, 0.9, 0.5 + 0.35 * minf(_strength, 1.0))
	var running: Variant = body.get_meta(META_FLASH_TWEEN) if body.has_meta(META_FLASH_TWEEN) else null
	if running is Tween and (running as Tween).is_valid():
		(running as Tween).kill()
	# The tween lives on the fighter, not on this effect: the blink must end even if the effect is gone first.
	var tween: Tween = body.create_tween()
	body.set_meta(META_FLASH_TWEEN, tween)
	tween.tween_property(mat, "albedo_color", Color(1.0, 0.25, 0.2, 0.0), FLASH_S).set_ease(Tween.EASE_IN)
	tween.tween_callback(func() -> void:
		for mesh: Node in meshes:
			if is_instance_valid(mesh):
				(mesh as MeshInstance3D).material_overlay = null)
