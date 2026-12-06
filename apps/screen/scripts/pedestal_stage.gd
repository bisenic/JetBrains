extends RefCounted
## A fighter on a glowing pedestal, lit like a hero shot, inside its own SubViewport (transparent background).
## Used live by the lobby on the big screen (lobby_stage.gd) and to render the phone's portraits
## (tests/portraits.gd). Pure view: no game logic.
## Loaded with preload(), no class_name, so it also works from a `-s` script.

const PEDESTAL_H: float = 0.34
## The fighter turns this far from facing the camera (rad): a three-quarter hero stance.
const TURN: float = 0.38
const CharacterModelScript: GDScript = preload("res://scripts/character_model.gd")


## A viewport that renders one stage. `id` "" = an empty pedestal (nobody chosen yet).
static func viewport(size: Vector2i, id: String, color: Color) -> SubViewport:
	var vp: SubViewport = SubViewport.new()
	vp.size = size
	vp.transparent_bg = true
	vp.own_world_3d = true
	vp.msaa_3d = Viewport.MSAA_4X
	vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	build(vp, id, color)
	return vp


## The fighter's CharacterModel inside `vp` (to make it cheer), or null: no model, or an empty pedestal.
static func model_of(vp: SubViewport) -> CharacterModel:
	var holder: Node = vp.get_node_or_null("Holder")
	return holder.get_node_or_null("Model") as CharacterModel if holder != null else null


static func build(vp: SubViewport, id: String, color: Color) -> void:
	var env: Environment = Environment.new()
	env.background_mode = Environment.BG_CLEAR_COLOR
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.8, 0.85, 1.0)
	env.ambient_light_energy = 0.42
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	var world_env: WorldEnvironment = WorldEnvironment.new()
	world_env.environment = env
	vp.add_child(world_env)

	# Low camera looking slightly up: the fighter towers over the viewer.
	var cam: Camera3D = Camera3D.new()
	cam.fov = 28.0
	vp.add_child(cam)
	cam.look_at_from_position(Vector3(0.0, 0.6, 5.0), Vector3(0.0, 1.0, 0.0))

	var key: DirectionalLight3D = DirectionalLight3D.new()
	key.rotation_degrees = Vector3(-38.0, 32.0, 0.0)
	key.light_energy = 0.95
	key.light_color = Color(1.0, 0.96, 0.9)
	vp.add_child(key)
	# Rim light in the character's colour, from behind on both sides.
	for side: float in [-1.0, 1.0]:
		var rim: OmniLight3D = OmniLight3D.new()
		rim.position = Vector3(1.5 * side, 1.7, -1.5)
		rim.light_color = color.lerp(Color.WHITE, 0.15)
		rim.light_energy = 2.0
		rim.omni_range = 5.0
		vp.add_child(rim)
	# Uplight from the pedestal's glowing rim.
	var up: OmniLight3D = OmniLight3D.new()
	up.position = Vector3(0.0, PEDESTAL_H + 0.1, 0.9)
	up.light_color = color
	up.light_energy = 0.6
	up.omni_range = 2.2
	vp.add_child(up)

	_pedestal(vp, color)

	if id == "":
		return
	var holder: Node3D = Node3D.new()
	holder.name = "Holder"
	holder.position.y = PEDESTAL_H
	# Models and the placeholder face local +x; the camera is on +z.
	holder.rotation.y = -PI / 2.0 + TURN
	vp.add_child(holder)
	var model: Node3D = CharacterModelScript.call("create", id) as Node3D
	holder.add_child(model if model != null else _placeholder(color))


## Two stone tiers in a deep shade of the character's colour, with a glowing band and rim in its bright shade.
static func _pedestal(vp: SubViewport, color: Color) -> void:
	var stone: StandardMaterial3D = StandardMaterial3D.new()
	stone.albedo_color = color.darkened(0.55).lerp(Color(0.1, 0.09, 0.16), 0.25)
	stone.metallic = 0.35
	stone.roughness = 0.4
	var top: StandardMaterial3D = StandardMaterial3D.new()  # the upper tier, a touch lighter
	top.albedo_color = color.darkened(0.35).lerp(Color(0.1, 0.09, 0.16), 0.15)
	top.metallic = 0.35
	top.roughness = 0.4
	var glow: StandardMaterial3D = StandardMaterial3D.new()
	glow.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	glow.albedo_color = color.lerp(Color.WHITE, 0.35)

	var tiers: Array = [[0.9, 0.0, 0.16], [0.74, 0.16, 0.18]]  # radius, bottom y, height
	for i: int in tiers.size():
		var t: Array = tiers[i]
		var mesh: CylinderMesh = CylinderMesh.new()
		mesh.top_radius = float(t[0]) * 0.94
		mesh.bottom_radius = float(t[0])
		mesh.height = float(t[2])
		mesh.radial_segments = 8  # a faceted, cut-stone look
		var tier: MeshInstance3D = MeshInstance3D.new()
		tier.mesh = mesh
		tier.material_override = stone if i == 0 else top
		tier.position.y = float(t[1]) + float(t[2]) * 0.5
		tier.rotation.y = PI / 8.0
		vp.add_child(tier)
	for r: Array in [[0.87, 0.16, 0.03], [0.65, PEDESTAL_H, 0.035]]:  # ring radius, y, thickness
		var torus: TorusMesh = TorusMesh.new()
		torus.inner_radius = float(r[0]) - float(r[2])
		torus.outer_radius = float(r[0]) + float(r[2])
		torus.rings = 8
		torus.ring_segments = 6
		var ring: MeshInstance3D = MeshInstance3D.new()
		ring.mesh = torus
		ring.material_override = glow
		ring.position.y = float(r[1])
		ring.rotation.y = PI / 8.0
		vp.add_child(ring)


## The body a fighter without a model has in the arena (see character_view.gd), in the character's colour.
static func _placeholder(color: Color) -> Node3D:
	var node: Node3D = Node3D.new()
	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.albedo_color = color
	mat.roughness = 0.45
	mat.emission_enabled = true
	mat.emission = color
	mat.emission_energy_multiplier = 0.05
	var capsule: CapsuleMesh = CapsuleMesh.new()
	capsule.radius = 0.34
	capsule.height = 1.1
	var body: MeshInstance3D = MeshInstance3D.new()
	body.mesh = capsule
	body.material_override = mat
	body.position.y = 0.55
	node.add_child(body)
	var sphere: SphereMesh = SphereMesh.new()
	sphere.radius = 0.27
	sphere.height = 0.54
	var head: MeshInstance3D = MeshInstance3D.new()
	head.mesh = sphere
	head.material_override = mat
	head.position.y = 1.1 + 0.27 * 0.85
	node.add_child(head)
	var visor_mesh: BoxMesh = BoxMesh.new()
	visor_mesh.size = Vector3(0.08, 0.1, 0.32)
	var visor_mat: StandardMaterial3D = StandardMaterial3D.new()
	visor_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	visor_mat.albedo_color = Color.WHITE
	var visor: MeshInstance3D = MeshInstance3D.new()
	visor.mesh = visor_mesh
	visor.material_override = visor_mat
	visor.position = Vector3(0.27 * 0.85, head.position.y + 0.03, 0.0)
	node.add_child(visor)
	return node
