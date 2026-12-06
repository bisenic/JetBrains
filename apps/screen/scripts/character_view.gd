class_name CharacterView
extends Node3D
## A fighter: its rigged model (CharacterModel) when the character has one, else a placeholder (capsule body +
## sphere head in the player colour). Around it: a glowing ring under the feet,
## an arrow pointing down at the head (it fades out toward the fighter) with a small name above it, an HP bar,
## the loaded glyphs floating above that (first one = next shot, with xN), a shield bubble and the aim indicator.
## Coming back to life (and the first appearance) plays a short spawn effect: a beam of light, a ring on the
## ground and the body popping up. Pure view: WorldView feeds it interpolated snapshot values.
## `set_size` follows the snapshot's `scale` (absent = 1): body, ring and shield grow by the
## full factor, the overhead tag moves up with the head and grows a little less so it stays readable.

const BODY_RADIUS: float = 0.34
const BODY_HEIGHT: float = 1.1
const HEAD_RADIUS: float = 0.27
## The overhead tag hangs off the middle of the body and rises along the CAMERA's up axis, not the world's: a point
## straight up in the world is nearer the camera, so away from the screen centre it drifts sideways. Along the
## camera's up it stays exactly above the fighter on screen, wherever they stand.
const TAG_ANCHOR_Y: float = 1.0
const TAG_RISE_M: float = 0.55
const HP_W: float = 1.0
const HP_H: float = 0.11
const GLYPH_SIZE: float = 0.85
const SMALL_GLYPH_SIZE: float = 0.45
const MAX_SHOWN_LOADED: int = 3
## The marker arrow over the head: its tip is at the overhead origin, the name sits above its wide end.
const ARROW_W: float = 0.975
const ARROW_H: float = 0.66
const NAME_Y: float = 0.96
const NAME_FONT_SIZE: int = 86
const NAME_OUTLINE: int = 15
const HP_Y: float = 1.34
const LOADED_Y: float = 1.95
## Spawn effect (decoration only).
const SPAWN_S: float = 0.6
const SPAWN_BEAM_H: float = 5.0
const SPAWN_RING_M: float = 1.7
## Share of the size factor applied to the overhead tag (name, HP bar, loaded glyphs): 0 = never grows.
const OVERHEAD_GROWTH: float = 0.5
## The aim indicator starts this far outside the body, so it does not hide under the character.
const AIM_START_GAP_M: float = 0.15
## Faster than this between frames (m/s) = running. Below it the fighter stands (interpolation jitter is slower).
const RUN_SPEED_MPS: float = 0.6
## Losing at least this much HP in one frame plays the hit reaction.
const HIT_HP: float = 0.5
## How high a knock-up throws the body (m, before `scale`).
const KNOCK_UP_M: float = 0.8

var player_id: String = ""
var color: Color = Color.WHITE
var size_factor: float = 1.0

var _sized: Node3D       ## body, ring and shield: scaled by `scale`
var _body: Node3D        ## rotates with `rot`
var _placeholder: Node3D ## capsule, head and visor: shown while the character has no model
var _model: CharacterModel
var _character: String = ""
var _last_pos: Vector3 = Vector3.INF
var _last_hp: float = -1.0
var _body_mat: StandardMaterial3D
var _ring_mat: StandardMaterial3D
var _ring: MeshInstance3D
var _overhead: Node3D    ## faces the camera
var _cam_up: Vector3 = Vector3.UP
var _name: Label3D
var _arrow: MeshInstance3D
var _arrow_mat: StandardMaterial3D
var _was_dead: bool = true   ## true at first, so the first appearance plays the spawn effect too
var _pop: Tween
var _hp_fg: MeshInstance3D
var _hp_fg_mat: StandardMaterial3D
var _shield: MeshInstance3D
var _shield_mat: StandardMaterial3D
var _loaded_root: Node3D
## A thin dark outline around the body (model or placeholder), so a fighter is easy to spot in the grass. One
## material for all fighters (shaders/outline.gdshader).
static var _outline: ShaderMaterial
var _loaded_nodes: Array[MeshInstance3D] = []
var _loaded_fallback: Array[Label3D] = []
var _charges: Label3D
var aim: AimIndicator
var _bob: float = 0.0
var _hop: Tween


func setup(id: String, c: Color, camera_basis: Basis) -> void:
	player_id = id
	name = "Player_" + id
	_sized = Node3D.new()
	_sized.name = "Sized"
	add_child(_sized)
	_body = Node3D.new()
	_body.name = "Body"
	_sized.add_child(_body)
	_placeholder = Node3D.new()
	_placeholder.name = "Placeholder"
	_body.add_child(_placeholder)

	_body_mat = StandardMaterial3D.new()
	_body_mat.roughness = 0.45

	var capsule: CapsuleMesh = CapsuleMesh.new()
	capsule.radius = BODY_RADIUS
	capsule.height = BODY_HEIGHT
	var body: MeshInstance3D = MeshInstance3D.new()
	body.mesh = capsule
	body.material_override = _body_mat
	body.position.y = BODY_HEIGHT * 0.5
	_placeholder.add_child(body)

	var sphere: SphereMesh = SphereMesh.new()
	sphere.radius = HEAD_RADIUS
	sphere.height = HEAD_RADIUS * 2.0
	var head: MeshInstance3D = MeshInstance3D.new()
	head.mesh = sphere
	head.material_override = _body_mat
	head.position.y = BODY_HEIGHT + HEAD_RADIUS * 0.85
	_placeholder.add_child(head)

	# Visor on the +x side of the head shows which way the fighter faces.
	var visor_mesh: BoxMesh = BoxMesh.new()
	visor_mesh.size = Vector3(0.08, 0.1, 0.32)
	var visor_mat: StandardMaterial3D = StandardMaterial3D.new()
	visor_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	visor_mat.albedo_color = Color(2.2, 2.2, 2.4)
	var visor: MeshInstance3D = MeshInstance3D.new()
	visor.mesh = visor_mesh
	visor.material_override = visor_mat
	visor.position = Vector3(HEAD_RADIUS * 0.85, head.position.y + 0.03, 0.0)
	_placeholder.add_child(visor)
	_add_outline(_placeholder)

	var ring_mesh: TorusMesh = TorusMesh.new()
	ring_mesh.inner_radius = Config.player_radius() * 0.95
	ring_mesh.outer_radius = Config.player_radius() * 1.15
	ring_mesh.rings = 48
	ring_mesh.ring_segments = 6
	_ring_mat = StandardMaterial3D.new()
	_ring_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_ring = MeshInstance3D.new()
	_ring.mesh = ring_mesh
	_ring.material_override = _ring_mat
	_ring.scale = Vector3(1.0, 0.25, 1.0)
	_ring.position.y = 0.03
	_sized.add_child(_ring)

	var bubble: SphereMesh = SphereMesh.new()
	bubble.radius = 0.95
	bubble.height = 1.9
	_shield_mat = StandardMaterial3D.new()
	_shield_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_shield_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_shield_mat.cull_mode = BaseMaterial3D.CULL_BACK
	_shield = MeshInstance3D.new()
	_shield.mesh = bubble
	_shield.material_override = _shield_mat
	_shield.position.y = 0.95
	_shield.visible = false
	_sized.add_child(_shield)

	aim = AimIndicator.new()
	aim.name = "Aim"
	add_child(aim)
	aim.setup(c, Config.player_radius() + AIM_START_GAP_M)

	# Everything above the head faces the camera (the camera never yaws, so one fixed basis works).
	_overhead = Node3D.new()
	_overhead.name = "Overhead"
	_cam_up = camera_basis.y.normalized()
	_overhead.basis = camera_basis
	_place_overhead()
	add_child(_overhead)

	var hp_bg_mat: StandardMaterial3D = StandardMaterial3D.new()
	hp_bg_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	hp_bg_mat.albedo_color = Color(0.05, 0.05, 0.08)
	hp_bg_mat.no_depth_test = true
	hp_bg_mat.render_priority = 1
	var hp_bg: MeshInstance3D = _quad(Vector2(HP_W + 0.06, HP_H + 0.06), hp_bg_mat)
	hp_bg.position.y = HP_Y
	_overhead.add_child(hp_bg)
	_hp_fg_mat = StandardMaterial3D.new()
	_hp_fg_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_hp_fg_mat.no_depth_test = true
	_hp_fg_mat.render_priority = 2
	_hp_fg = _quad(Vector2(HP_W, HP_H), _hp_fg_mat)
	_hp_fg.position = Vector3(0.0, HP_Y, 0.01)
	_overhead.add_child(_hp_fg)

	_arrow_mat = StandardMaterial3D.new()
	_arrow_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_arrow_mat.vertex_color_use_as_albedo = true
	_arrow_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_arrow_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	_arrow_mat.no_depth_test = true
	_arrow_mat.render_priority = 1
	_arrow = MeshInstance3D.new()
	_arrow.mesh = _arrow_mesh()
	_arrow.material_override = _arrow_mat
	_arrow.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_overhead.add_child(_arrow)

	_name = _label(NAME_FONT_SIZE, 0.0055)
	_name.outline_size = NAME_OUTLINE
	_name.position.y = NAME_Y
	_overhead.add_child(_name)

	_loaded_root = Node3D.new()
	_loaded_root.position.y = LOADED_Y
	_overhead.add_child(_loaded_root)
	for i: int in range(MAX_SHOWN_LOADED):
		var m: MeshInstance3D = MeshInstance3D.new()
		m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_loaded_root.add_child(m)
		_loaded_nodes.append(m)
		var fb: Label3D = _label(96, 0.006)
		_loaded_root.add_child(fb)
		_loaded_fallback.append(fb)
	_charges = _label(72, 0.006)
	_charges.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT
	_charges.position = Vector3(GLYPH_SIZE * 0.55, -GLYPH_SIZE * 0.3, 0.0)
	_loaded_root.add_child(_charges)

	set_color(c)
	set_display_name(id)


func set_color(c: Color) -> void:
	color = c
	_body_mat.albedo_color = c
	_ring_mat.albedo_color = Color(c.r * 2.0, c.g * 2.0, c.b * 2.0)
	_hp_fg_mat.albedo_color = c.lerp(Color.WHITE, 0.15)
	_shield_mat.albedo_color = Color(c.r, c.g, c.b, 0.22)
	_name.modulate = c.lerp(Color.WHITE, 0.55)
	_arrow_mat.albedo_color = c.lerp(Color.WHITE, 0.15)
	aim.set_color(c)


## Size multiplier from the snapshot (`scale`, 1 when absent).
func set_size(factor: float) -> void:
	factor = maxf(factor, 0.1)
	if is_equal_approx(factor, size_factor):
		return
	size_factor = factor
	_sized.scale = Vector3.ONE * factor
	aim.set_start(Config.player_radius() * factor + AIM_START_GAP_M)
	_place_overhead()
	_overhead.basis = _overhead.basis.orthonormalized().scaled(Vector3.ONE * (1.0 + (factor - 1.0) * OVERHEAD_GROWTH))


## Turns everything above the head to a camera that moved (the trailer's).
func face_camera(camera_basis: Basis) -> void:
	_cam_up = camera_basis.y.normalized()
	_overhead.basis = camera_basis.orthonormalized().scaled(_overhead.basis.get_scale())
	_place_overhead()


func _place_overhead() -> void:
	_overhead.position = (Vector3.UP * TAG_ANCHOR_Y + _cam_up * TAG_RISE_M) * size_factor


func set_display_name(text: String) -> void:
	_name.text = text


## Which character this player picked: swaps the placeholder for that character's model, if it has one.
func set_character(character: String) -> void:
	if character == _character:
		return
	_character = character
	if _model != null:
		_model.queue_free()
	_model = CharacterModel.create(character)
	if _model != null:
		_body.add_child(_model)
	_placeholder.visible = _model == null
	if _model != null:
		_add_outline(_model)


## Puts the outline over every mesh under `node`.
static func _add_outline(node: Node) -> void:
	if _outline == null:
		_outline = ShaderMaterial.new()
		_outline.shader = preload("res://shaders/outline.gdshader")
	if node is MeshInstance3D:
		(node as MeshInstance3D).material_overlay = _outline
	for child: Node in node.get_children():
		_add_outline(child)


## The fighter just fired (a new shot, laser, tornado or slash of theirs appeared).
func play_cast() -> void:
	if _model != null:
		_model.cast()


## The fighter just struck the ground (Linter's slam).
func play_slam() -> void:
	if _model != null:
		_model.slam()


## Thrown into the air and back down in `seconds` (the server's knock-up). Only the body: the ring stays on the
## ground so the spot the fighter is at stays readable.
func knock_up(seconds: float) -> void:
	if _hop != null and _hop.is_valid():
		_hop.kill()
	_body.position.y = 0.0
	_hop = _body.create_tween()
	_hop.tween_property(_body, "position:y", KNOCK_UP_M, seconds * 0.5).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	_hop.tween_property(_body, "position:y", 0.0, seconds * 0.5).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)


func set_cheering(cheering: bool) -> void:
	if _model != null:
		_model.set_cheering(cheering)


## Per-frame update from interpolated snapshot values.
## `loaded`: up to MAX_SHOWN_LOADED entries of { mesh: Mesh or null, symbol: String, charges: int }.
func apply(pos: Vector3, rot: float, hp: float, max_hp: float, state: String, loaded: Array, delta: float) -> void:
	position = pos
	# Angles are atan2(z, x); the body's forward is local +x, so the yaw is -rot.
	_body.rotation.y = -rot
	var dead: bool = state == Protocol.STATE_DEAD
	if _model != null:
		# The model falls and stays down; the placeholder just disappears.
		var moved: float = pos.distance_to(_last_pos) if _last_pos != Vector3.INF else 0.0
		_model.set_dead(dead)
		_model.set_moving(delta > 0.0 and moved / delta > RUN_SPEED_MPS and moved < 2.0)
		if not dead and _last_hp >= 0.0 and hp < _last_hp - HIT_HP:
			_model.hit()
	_last_pos = pos
	_last_hp = hp
	if _was_dead and not dead:
		_play_spawn()
	_was_dead = dead
	_arrow.visible = not dead
	_body.visible = not dead or _model != null
	_ring.visible = not dead
	_shield.visible = state == Protocol.STATE_SHIELDED
	var ratio: float = clampf(hp / max_hp, 0.0, 1.0) if max_hp > 0.0 else 0.0
	_hp_fg.scale.x = maxf(ratio, 0.001)
	_hp_fg.position.x = -HP_W * (1.0 - ratio) * 0.5
	_name.modulate.a = 0.4 if dead else 1.0

	_bob += delta
	_loaded_root.visible = not dead and not loaded.is_empty()
	_loaded_root.position.y = LOADED_Y + sin(_bob * 3.0) * 0.06
	var x: float = 0.0
	for i: int in range(MAX_SHOWN_LOADED):
		var node: MeshInstance3D = _loaded_nodes[i]
		var fb: Label3D = _loaded_fallback[i]
		if i >= loaded.size():
			node.visible = false
			fb.visible = false
			continue
		var entry: Dictionary = loaded[i]
		var size: float = GLYPH_SIZE if i == 0 else SMALL_GLYPH_SIZE
		var cx: float = 0.0 if i == 0 else x + size * 0.5
		var mesh: Variant = entry.get("mesh")
		if mesh is Mesh:
			node.mesh = mesh
			node.visible = true
			node.scale = Vector3.ONE * size
			node.position = Vector3(cx, (size - GLYPH_SIZE) * -0.3, 0.0)
			fb.visible = false
		else:
			node.visible = false
			fb.visible = true
			fb.text = str(entry.get("symbol", "?"))
			fb.modulate = color.lerp(Color.WHITE, 0.3)
			fb.scale = Vector3.ONE * (size / GLYPH_SIZE)
			fb.position = Vector3(cx, 0.0, 0.0)
		if i == 0:
			x = GLYPH_SIZE * 0.5 + 0.55
		else:
			x += size + 0.1
	var charges: int = int((loaded[0] as Dictionary).get("charges", 0)) if not loaded.is_empty() else 0
	_charges.text = "x%d" % charges if charges > 1 else ""
	_charges.visible = _loaded_root.visible and charges > 1


func update_aim(has_aim: bool, angle: float, aim_shape: Dictionary, delta: float) -> void:
	aim.update_aim(has_aim, angle, aim_shape, delta)


## Back to life: the body pops up from small, a beam of light in the player's colour thins out and fades, and a
## ring spreads on the ground. All of it removes itself.
func _play_spawn() -> void:
	if _pop != null and _pop.is_valid():
		_pop.kill()
	_body.scale = Vector3.ONE * 0.2
	_pop = _body.create_tween()
	_pop.tween_property(_body, "scale", Vector3.ONE, SPAWN_S * 0.6).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)

	var glow: Color = color.lerp(Color.WHITE, 0.35)
	var beam_mat: StandardMaterial3D = _spawn_mat(Color(glow.r, glow.g, glow.b, 0.65))
	var cyl: CylinderMesh = CylinderMesh.new()
	cyl.top_radius = 0.55
	cyl.bottom_radius = 0.55
	cyl.height = SPAWN_BEAM_H
	cyl.radial_segments = 16
	cyl.cap_top = false
	cyl.cap_bottom = false
	var beam: MeshInstance3D = MeshInstance3D.new()
	beam.mesh = cyl
	beam.material_override = beam_mat
	beam.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	beam.position.y = SPAWN_BEAM_H * 0.5
	_sized.add_child(beam)
	var bt: Tween = beam.create_tween().set_parallel(true)
	bt.tween_property(beam, "scale", Vector3(0.05, 1.0, 0.05), SPAWN_S).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	bt.tween_property(beam_mat, "albedo_color:a", 0.0, SPAWN_S).set_ease(Tween.EASE_IN)
	bt.chain().tween_callback(beam.queue_free)

	var ring_mat: StandardMaterial3D = _spawn_mat(Color(glow.r, glow.g, glow.b, 0.9))
	var torus: TorusMesh = TorusMesh.new()
	torus.inner_radius = 0.88
	torus.outer_radius = 1.0
	torus.rings = 40
	torus.ring_segments = 4
	var ring: MeshInstance3D = MeshInstance3D.new()
	ring.mesh = torus
	ring.material_override = ring_mat
	ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	ring.position.y = 0.06
	ring.scale = Vector3(0.25, 0.05, 0.25)
	_sized.add_child(ring)
	var rt: Tween = ring.create_tween().set_parallel(true)
	rt.tween_property(ring, "scale", Vector3(SPAWN_RING_M, 0.05, SPAWN_RING_M), SPAWN_S).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	rt.tween_property(ring_mat, "albedo_color:a", 0.0, SPAWN_S).set_ease(Tween.EASE_IN)
	rt.chain().tween_callback(ring.queue_free)


static func _spawn_mat(c: Color) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.albedo_color = c
	return m


## A triangle pointing down at the head: solid along its wide top edge, fading to nothing at the tip.
static func _arrow_mesh() -> ArrayMesh:
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = PackedVector3Array([Vector3(-ARROW_W * 0.5, ARROW_H, 0.0),
		Vector3(ARROW_W * 0.5, ARROW_H, 0.0), Vector3(0.0, 0.0, 0.0)])
	arrays[Mesh.ARRAY_COLOR] = PackedColorArray([Color(1, 1, 1, 1), Color(1, 1, 1, 1), Color(1, 1, 1, 0)])
	var mesh: ArrayMesh = ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return mesh


static func _quad(size: Vector2, mat: Material) -> MeshInstance3D:
	var q: QuadMesh = QuadMesh.new()
	q.size = size
	var node: MeshInstance3D = MeshInstance3D.new()
	node.mesh = q
	node.material_override = mat
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return node


static func _label(font_size: int, pixel: float) -> Label3D:
	var l: Label3D = Label3D.new()
	l.font_size = font_size
	l.pixel_size = pixel
	l.outline_size = 14
	l.outline_modulate = Color(0, 0, 0, 0.85)
	l.no_depth_test = true
	l.render_priority = 3
	l.outline_render_priority = 2
	l.double_sided = true
	l.shaded = false
	return l
