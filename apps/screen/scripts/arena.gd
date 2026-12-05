extends Node3D
## Static arena: a rectangular meadow with rocks, hills, low stone walls and ponds, sized and laid out from
## data/event.json (`arena`). The shapes here are PLACEHOLDERS built from primitives: real models replace
## them later. Every shape is "everything within radiusM of a point or a line" (see the data schema), so a
## wall is drawn as a row of stones along its line and never needs corners.

const GROUND_THICKNESS: float = 0.4
## Grass outside the playable rectangle, so the screen edge never shows a void.
const SURROUND_M: float = 30.0
const WALL_HEIGHT: float = 1.1
const ROCK_HEIGHT: float = 1.5
const HILL_HEIGHT: float = 1.9
const BORDER_STONE_M: float = 0.9

const GRASS: Color = Color("#5c9e42")
const GRASS_OUTSIDE: Color = Color("#447a36")
const STONE: Color = Color("#9a9a93")
const STONE_DARK: Color = Color("#7d7f7a")
const HILL: Color = Color("#8a7a52")
const HILL_TOP: Color = Color("#5f9a44")
const WATER: Color = Color("#3d9bd8")
const SHORE: Color = Color("#d8c89a")

var _rng: RandomNumberGenerator = RandomNumberGenerator.new()


func build() -> void:
	for child: Node in get_children():
		child.queue_free()
	_rng.seed = 7  # the same stones every run
	var half_w: float = Config.arena_half_width()
	var half_d: float = Config.arena_half_depth()

	_add_box("Surround", Vector3(0.0, -GROUND_THICKNESS * 0.5 - 0.02, 0.0),
		Vector3((half_w + SURROUND_M) * 2.0, GROUND_THICKNESS, (half_d + SURROUND_M) * 2.0), GRASS_OUTSIDE, false)
	_add_box("Meadow", Vector3(0.0, -GROUND_THICKNESS * 0.5, 0.0),
		Vector3(half_w * 2.0, GROUND_THICKNESS, half_d * 2.0), GRASS, false)
	_build_border(half_w, half_d)

	for o: Variant in Config.water():
		if o is Dictionary:
			_build_pond(o)
	for o: Variant in Config.obstacles():
		if not o is Dictionary:
			continue
		var ob: Dictionary = o
		match str(ob.get("kind", "rock")):
			"wall":
				_build_wall(ob)
			"hill":
				_build_blob(ob, HILL_HEIGHT, HILL, HILL_TOP)
			_:
				_build_blob(ob, ROCK_HEIGHT, STONE, STONE_DARK)


## Points on the arena outline (+ a little height) for the camera to frame.
func frame_points() -> PackedVector3Array:
	var pts: PackedVector3Array = PackedVector3Array()
	var w: float = Config.arena_half_width() + 0.4
	var d: float = Config.arena_half_depth() + 0.4
	for corner: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(-1, 1), Vector2(1, 1)]:
		pts.append(Vector3(corner.x * w, 0.0, corner.y * d))
	# Heads/name tags at the back edge must stay on screen too.
	pts.append(Vector3(0.0, 2.4, -d))
	return pts


# --- pieces -----------------------------------------------------------------------------------

func _start(shape: Dictionary) -> Vector3:
	return Vector3(float(shape.get("x", 0.0)), 0.0, float(shape.get("z", 0.0)))


func _end(shape: Dictionary) -> Vector3:
	var a: Vector3 = _start(shape)
	return Vector3(float(shape.get("toX", a.x)), 0.0, float(shape.get("toZ", a.z)))


## A row of uneven stones around the meadow marks where the arena ends.
func _build_border(half_w: float, half_d: float) -> void:
	var corners: Array[Vector3] = [
		Vector3(-half_w, 0.0, -half_d), Vector3(half_w, 0.0, -half_d),
		Vector3(half_w, 0.0, half_d), Vector3(-half_w, 0.0, half_d),
	]
	for i: int in range(4):
		var a: Vector3 = corners[i]
		var b: Vector3 = corners[(i + 1) % 4]
		var count: int = int(ceil(a.distance_to(b) / BORDER_STONE_M))
		for k: int in range(count):
			var at: Vector3 = a.lerp(b, float(k) / float(count))
			# Just outside the line, so a stone never covers playable ground.
			var out: Vector3 = Vector3(signf(at.x) if absf(absf(at.x) - half_w) < 0.01 else 0.0, 0.0,
				signf(at.z) if absf(absf(at.z) - half_d) < 0.01 else 0.0)
			_add_stone(at + out * 0.35, _rng.randf_range(0.32, 0.5), _rng.randf_range(0.3, 0.55))


## A wall: stones side by side along its line, as wide as the collision shape.
func _build_wall(shape: Dictionary) -> void:
	var a: Vector3 = _start(shape)
	var b: Vector3 = _end(shape)
	var r: float = float(shape.get("radiusM", 0.45))
	var count: int = maxi(1, int(round(a.distance_to(b) / (r * 1.3)))) + 1
	for k: int in range(count):
		var at: Vector3 = a.lerp(b, float(k) / float(maxi(count - 1, 1)))
		_add_stone(at, r * _rng.randf_range(0.95, 1.08), WALL_HEIGHT * _rng.randf_range(0.8, 1.1))


## A rock or a hill: one faceted lump as wide as the collision circle, with a cap on top.
func _build_blob(shape: Dictionary, height: float, body: Color, cap: Color) -> void:
	var at: Vector3 = _start(shape)
	var r: float = float(shape.get("radiusM", 1.0))
	var h: float = height * clampf(r / 1.2, 0.7, 1.4)
	var mesh: CylinderMesh = CylinderMesh.new()
	mesh.bottom_radius = r
	mesh.top_radius = r * 0.55
	mesh.height = h
	mesh.radial_segments = 7
	mesh.rings = 1
	var node: MeshInstance3D = _add_mesh("Blob", mesh, at + Vector3(0.0, h * 0.5, 0.0), body, true)
	node.rotation.y = _rng.randf_range(0.0, TAU)
	var top: CylinderMesh = CylinderMesh.new()
	top.bottom_radius = r * 0.55
	top.top_radius = r * 0.2
	top.height = h * 0.3
	top.radial_segments = 7
	top.rings = 1
	var top_node: MeshInstance3D = _add_mesh("BlobTop", top, at + Vector3(0.0, h * 1.15, 0.0), cap, true)
	top_node.rotation.y = node.rotation.y


## A pond: a sandy shore as wide as the collision shape with flat water inside it.
func _build_pond(shape: Dictionary) -> void:
	var a: Vector3 = _start(shape)
	var b: Vector3 = _end(shape)
	var r: float = float(shape.get("radiusM", 1.0))
	_add_flat_bar(a, b, r, 0.02, SHORE)
	_add_flat_bar(a, b, r - 0.18, 0.04, WATER)


## A flat rounded bar on the ground: a disc at each end and a strip between them.
func _add_flat_bar(a: Vector3, b: Vector3, r: float, y: float, color: Color) -> void:
	for at: Vector3 in [a, b]:
		var disc: CylinderMesh = CylinderMesh.new()
		disc.top_radius = r
		disc.bottom_radius = r
		disc.height = 0.02
		disc.radial_segments = 20
		_add_mesh("PondEnd", disc, at + Vector3(0.0, y, 0.0), color, false)
	var length: float = a.distance_to(b)
	if length < 0.01:
		return
	var strip: MeshInstance3D = _add_box("PondStrip", (a + b) * 0.5 + Vector3(0.0, y, 0.0),
		Vector3(length, 0.02, r * 2.0), color, false)
	strip.rotation.y = -atan2(b.z - a.z, b.x - a.x)


func _add_stone(at: Vector3, r: float, h: float) -> void:
	var mesh: CylinderMesh = CylinderMesh.new()
	mesh.bottom_radius = r
	mesh.top_radius = r * _rng.randf_range(0.55, 0.8)
	mesh.height = h
	mesh.radial_segments = 6
	mesh.rings = 1
	var color: Color = STONE.lerp(STONE_DARK, _rng.randf())
	var node: MeshInstance3D = _add_mesh("Stone", mesh, at + Vector3(0.0, h * 0.5, 0.0), color, true)
	node.rotation.y = _rng.randf_range(0.0, TAU)


func _add_box(node_name: String, at: Vector3, size: Vector3, color: Color, shadow: bool) -> MeshInstance3D:
	var mesh: BoxMesh = BoxMesh.new()
	mesh.size = size
	return _add_mesh(node_name, mesh, at, color, shadow)


func _add_mesh(node_name: String, mesh: Mesh, at: Vector3, color: Color, shadow: bool) -> MeshInstance3D:
	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.albedo_color = color
	mat.roughness = 1.0
	var node: MeshInstance3D = MeshInstance3D.new()
	node.name = node_name
	node.mesh = mesh
	node.material_override = mat
	node.position = at
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if shadow \
		else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(node)
	return node
