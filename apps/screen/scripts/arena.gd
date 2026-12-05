extends Node3D
## Static arena: circular floor, rim and obstacles, sized from data/event.json (`arena`).

const FLOOR_SHADER: Shader = preload("res://shaders/arena_floor.gdshader")
const GRADIENT_SHADER: Shader = preload("res://shaders/jb_gradient.gdshader")
const FLOOR_THICKNESS: float = 0.3
const OBSTACLE_HEIGHT: float = 1.4
const RIM_HEIGHT: float = 0.35


func build() -> void:
	for child: Node in get_children():
		child.queue_free()
	var radius: float = Config.arena_radius()

	# Floor: top face at y = 0.
	var floor_mesh: CylinderMesh = CylinderMesh.new()
	floor_mesh.top_radius = radius
	floor_mesh.bottom_radius = radius
	floor_mesh.height = FLOOR_THICKNESS
	floor_mesh.radial_segments = 96
	floor_mesh.rings = 1
	var floor_mat: ShaderMaterial = ShaderMaterial.new()
	floor_mat.shader = FLOOR_SHADER
	floor_mat.set_shader_parameter("radius", radius)
	var floor_node: MeshInstance3D = MeshInstance3D.new()
	floor_node.name = "Floor"
	floor_node.mesh = floor_mesh
	floor_node.material_override = floor_mat
	floor_node.position = Vector3(0.0, -FLOOR_THICKNESS * 0.5, 0.0)
	floor_node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(floor_node)

	# Low glowing rim so the edge reads from far away.
	var rim_mesh: TorusMesh = TorusMesh.new()
	rim_mesh.inner_radius = radius
	rim_mesh.outer_radius = radius + 0.25
	rim_mesh.rings = 128
	rim_mesh.ring_segments = 8
	var rim_mat: StandardMaterial3D = StandardMaterial3D.new()
	rim_mat.albedo_color = Color("#7f52ff")
	rim_mat.emission_enabled = true
	rim_mat.emission = Color("#fe2857")
	rim_mat.emission_energy_multiplier = 1.6
	var rim: MeshInstance3D = MeshInstance3D.new()
	rim.name = "Rim"
	rim.mesh = rim_mesh
	rim.material_override = rim_mat
	rim.position = Vector3(0.0, RIM_HEIGHT * 0.3, 0.0)
	rim.scale = Vector3(1.0, RIM_HEIGHT / 0.25, 1.0)
	add_child(rim)

	var obstacle_mat: ShaderMaterial = ShaderMaterial.new()
	obstacle_mat.shader = GRADIENT_SHADER
	obstacle_mat.set_shader_parameter("height", OBSTACLE_HEIGHT)
	for o: Variant in Config.obstacles():
		if not o is Dictionary:
			continue
		var ob: Dictionary = o
		var r: float = float(ob.get("radiusM", 1.0))
		var mesh: CylinderMesh = CylinderMesh.new()
		mesh.top_radius = r
		mesh.bottom_radius = r * 1.05
		mesh.height = OBSTACLE_HEIGHT
		mesh.radial_segments = 48
		var node: MeshInstance3D = MeshInstance3D.new()
		node.name = "Obstacle"
		node.mesh = mesh
		node.material_override = obstacle_mat
		node.position = Vector3(float(ob.get("x", 0.0)), OBSTACLE_HEIGHT * 0.5, float(ob.get("z", 0.0)))
		add_child(node)


## Points on the arena outline (+ a little height) for the camera to frame.
func frame_points() -> PackedVector3Array:
	var pts: PackedVector3Array = PackedVector3Array()
	var radius: float = Config.arena_radius() + 0.4
	for i: int in range(16):
		var a: float = TAU * float(i) / 16.0
		pts.append(Vector3(cos(a) * radius, 0.0, sin(a) * radius))
	# Heads/name tags at the back edge must stay on screen too.
	pts.append(Vector3(0.0, 2.4, -radius))
	return pts
