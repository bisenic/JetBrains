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
const TREE_HEIGHT: float = 3.0
const TREE_CROWN: float = 1.4
const BORDER_STONE_M: float = 0.9
const BORDER_HEIGHT: float = 0.8
const BORDER_FRONT_HEIGHT: float = 0.5
## Rock models (by the start of their name) small and simple enough to line the arena edge.
const BORDER_MODELS: Array[String] = ["rock_round", "rock_06", "rock_02", "rock_03"]

const GRASS: Color = Color("#5c9e42")
const GRASS_OUTSIDE: Color = Color("#447a36")
const STONE: Color = Color("#9a9a93")
const STONE_DARK: Color = Color("#7d7f7a")
const HILL: Color = Color("#8a7a52")
const TRUNK: Color = Color("#c8623a")
const LEAVES: Color = Color("#3fbf3f")
const HILL_TOP: Color = Color("#5f9a44")
const WATER: Color = Color("#3d9bd8")
const SHORE: Color = Color("#d8c89a")

## Terrain models built by scripts/blender/build_rock.py and build_tree.py, read straight from the repo's
## assets/models/terrain/<kind>/*.glb. A missing folder just means the primitive placeholders stay.
const TERRAIN_MODELS_DIR: String = "assets/models/terrain"
## Decorative trees stand only outside the playable rectangle (back and sides, never between the camera and
## the meadow), so they need no collision and the server knows nothing about them.
const SCENERY_GAP_M: float = 2.5
const SCENERY_BAND_M: float = 11.0
## What stands around the meadow: [models folder, how many behind, how many on each side, room each needs (m),
## smallest and largest scale]. Big things first, so the small ones fill the gaps.
const SCENERY: Array = [
	["rock_big", 2, 1, 6.0, 0.9, 1.1],
	["tree", 18, 8, 2.6, 0.85, 1.2],
	["rock", 4, 2, 2.2, 0.8, 1.2],
	["bush", 12, 6, 1.4, 0.8, 1.3],
]

var _rng: RandomNumberGenerator = RandomNumberGenerator.new()
## kind -> Array of { "node": Node3D template, "aabb": AABB }
var _models: Dictionary = {}


func build() -> void:
	for child: Node in get_children():
		child.queue_free()
	_rng.seed = 7  # the same stones every run
	_free_models()
	_models = {}
	for kind: String in ["rock", "rock_big", "tree", "bush", "wall", "hill"]:
		_models[kind] = _load_models(kind)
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
				if not _build_wall_model(ob):
					_build_wall(ob)
			"tree":
				if not _build_tree_model(ob):
					_build_blob(ob, TREE_HEIGHT, TRUNK, LEAVES)
			"hill":
				if not _build_round_model("hill", ob):
					_build_blob(ob, HILL_HEIGHT, HILL, HILL_TOP)
			_:
				if not _build_round_model("rock", ob):
					_build_blob(ob, ROCK_HEIGHT, STONE, STONE_DARK)
	_build_scenery(half_w, half_d)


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


# --- terrain models ---------------------------------------------------------------------------

## Every .glb in assets/models/terrain/<kind>, sorted by name, each with its bounding box.
func _load_models(kind: String) -> Array:
	var out: Array = []
	var root: String = Config.repo_root if Config.repo_root != "" else Config.data_dir.get_base_dir()
	var dir: String = root.path_join(TERRAIN_MODELS_DIR).path_join(kind)
	if root == "" or not DirAccess.dir_exists_absolute(dir):
		return out
	var files: PackedStringArray = DirAccess.get_files_at(dir)
	files.sort()
	for file: String in files:
		if file.get_extension().to_lower() != "glb":
			continue
		var doc: GLTFDocument = GLTFDocument.new()
		var state: GLTFState = GLTFState.new()
		if doc.append_from_file(dir.path_join(file), state) != OK:
			push_warning("[Arena] could not read %s" % file)
			continue
		var scene: Node = doc.generate_scene(state)
		if not scene is Node3D:
			continue
		var box: AABB = _model_aabb(scene, Transform3D.IDENTITY)
		if box.size.x < 0.01 or box.size.y < 0.01:
			scene.free()
			continue
		out.append({"node": scene, "aabb": box, "name": file.get_basename()})
	return out


## The templates are never in the scene tree, so nothing else frees them.
func _free_models() -> void:
	for list: Variant in _models.values():
		for entry: Variant in list:
			((entry as Dictionary)["node"] as Node).free()
	_models = {}


func _exit_tree() -> void:
	_free_models()


func _model_aabb(node: Node, xf: Transform3D) -> AABB:
	var here: Transform3D = xf
	if node is Node3D:
		here = xf * (node as Node3D).transform
	var box: AABB = AABB()
	var found: bool = false
	if node is MeshInstance3D and (node as MeshInstance3D).mesh != null:
		box = here * (node as MeshInstance3D).get_aabb()
		found = true
	for child: Node in node.get_children():
		var sub: AABB = _model_aabb(child, here)
		if sub.size == Vector3.ZERO:
			continue
		box = sub if not found else box.merge(sub)
		found = true
	return box


func _place_model(entry: Dictionary, at: Vector3, scale_by: float, yaw: float) -> void:
	var node: Node3D = (entry["node"] as Node3D).duplicate() as Node3D
	node.position = at
	node.rotation.y = yaw
	node.scale = Vector3.ONE * scale_by
	add_child(node)


## A rock or hill drawn with one of its models, scaled to the collision shape. A round obstacle gets a model
## as wide as its circle; an oblong one (a line with a radius) gets the model whose footprint is closest to
## that oblong, laid along the line. Rocks also draw from the big rocks, and a model is only used when it is
## close to the obstacle's size.
func _build_round_model(kind: String, shape: Dictionary) -> bool:
	var list: Array = (_models.get(kind, []) as Array).duplicate()
	if kind == "rock":
		list.append_array(_models.get("rock_big", []))
	if list.is_empty():
		return false
	var a: Vector3 = _start(shape)
	var b: Vector3 = _end(shape)
	var r: float = float(shape.get("radiusM", 1.0))
	var short_m: float = 2.0 * r
	var long_m: float = short_m + a.distance_to(b)
	var oblong: bool = long_m > short_m * 1.1
	# How far each model is from the shape: its scale away from 1, plus how badly its proportions differ.
	var best: Array = []
	var best_cost: float = INF
	for entry: Variant in list:
		var size: Vector3 = ((entry as Dictionary)["aabb"] as AABB).size
		var m_long: float = maxf(size.x, size.z)
		var m_short: float = minf(size.x, size.z)
		var fit: float = (short_m / m_short) if oblong else (short_m / m_long)
		var cost: float = absf(log(fit)) + absf(log((long_m / short_m) / (m_long / m_short))) * (2.0 if oblong else 0.0)
		if cost < best_cost - 0.25:
			best = [entry]
			best_cost = cost
		elif cost < best_cost + 0.25:
			best.append(entry)
			best_cost = minf(best_cost, cost)
	var pick: Dictionary = best[_rng.randi_range(0, best.size() - 1)]
	var box: Vector3 = (pick["aabb"] as AABB).size
	if not oblong:
		_place_model(pick, a, short_m / maxf(box.x, box.z), _rng.randf_range(0.0, TAU))
		return true
	# The model's longer side goes along the line, either way round.
	var yaw: float = -atan2(b.z - a.z, b.x - a.x) + (0.0 if box.x >= box.z else PI * 0.5)
	if _rng.randf() < 0.5:
		yaw += PI
	var node: Node3D = (pick["node"] as Node3D).duplicate() as Node3D
	node.position = (a + b) * 0.5
	node.rotation.y = yaw
	var along: float = long_m / maxf(box.x, box.z)
	var across: float = short_m / minf(box.x, box.z)
	node.scale = Vector3(along if box.x >= box.z else across, (along + across) * 0.5, across if box.x >= box.z else along)
	add_child(node)
	return true


## A tree that stands in the arena as cover. The collision circle is the part a shot cannot pass (the trunk
## and the low foliage), so the tree is drawn wider than it: its crown as wide as TREE_CROWN circles.
func _build_tree_model(shape: Dictionary) -> bool:
	var trees: Array = _models.get("tree", [])
	if trees.is_empty():
		return false
	var pick: Dictionary = trees[_rng.randi_range(0, trees.size() - 1)]
	var r: float = float(shape.get("radiusM", 0.8))
	var grow: float = clampf(2.0 * r * TREE_CROWN / _model_width(pick), 0.8, 1.4)
	_place_model(pick, _start(shape), grow, _rng.randf_range(0.0, TAU))
	return true


func _model_width(entry: Variant) -> float:
	var box: AABB = (entry as Dictionary)["aabb"]
	return maxf(box.size.x, box.size.z)


## A wall drawn with wall segment models side by side along its line. A segment's long axis is x and its
## thickness (z) is scaled to the collision width. `wall_end*` models, rounded at +x, close both ends.
func _build_wall_model(shape: Dictionary) -> bool:
	var mids: Array = []
	var ends: Array = []
	for entry: Variant in _models.get("wall", []):
		if str((entry as Dictionary)["name"]).begins_with("wall_end"):
			ends.append(entry)
		else:
			mids.append(entry)
	if mids.is_empty():
		return false
	var a: Vector3 = _start(shape)
	var b: Vector3 = _end(shape)
	var r: float = float(shape.get("radiusM", 0.45))
	var yaw: float = -atan2(b.z - a.z, b.x - a.x)  # model +x points from a to b
	# Never further apart than the wall is thick: the segments are built to overlap at that spacing.
	var count: int = maxi(1, int(ceil(a.distance_to(b) / (r * 2.0) - 0.001))) + 1
	for k: int in range(count):
		var at: Vector3 = a.lerp(b, float(k) / float(maxi(count - 1, 1)))
		var is_end: bool = (k == 0 or k == count - 1) and not ends.is_empty()
		var entry: Dictionary = ends[_rng.randi_range(0, ends.size() - 1)] if is_end 			else mids[_rng.randi_range(0, mids.size() - 1)]
		var turn: float = (PI if k == 0 else 0.0) if is_end else (PI if _rng.randf() < 0.5 else 0.0)
		_place_model(entry, at, 2.0 * r / (entry["aabb"] as AABB).size.z, yaw + turn)
	return true


## Trees, bushes and loose rocks behind and beside the meadow. Nothing stands in front of it.
func _build_scenery(half_w: float, half_d: float) -> void:
	var gap: float = SCENERY_GAP_M
	var band: float = SCENERY_BAND_M
	var areas: Array[Rect2] = [
		Rect2(-half_w - band, -half_d - gap - band, (half_w + band) * 2.0, band),
		Rect2(-half_w - gap - band, -half_d, band, half_d * 2.0),
		Rect2(half_w + gap, -half_d, band, half_d * 2.0),
	]
	var placed: Array[Vector3] = []  # x, z and, in y, the room that thing needs
	for row: Array in SCENERY:
		var list: Array = _models.get(str(row[0]), [])
		if list.is_empty():
			continue
		var room: float = row[3]
		for i: int in range(areas.size()):
			var area: Rect2 = areas[i]
			var count: int = row[1] if i == 0 else row[2]
			var tries: int = count * 15
			while count > 0 and tries > 0:
				tries -= 1
				var x: float = _rng.randf_range(area.position.x, area.end.x)
				var z: float = _rng.randf_range(area.position.y, area.end.y)
				var free_spot: bool = true
				for other: Vector3 in placed:
					if Vector2(other.x - x, other.z - z).length() < (other.y + room) * 0.5:
						free_spot = false
						break
				if not free_spot:
					continue
				placed.append(Vector3(x, room, z))
				count -= 1
				_place_model(list[_rng.randi_range(0, list.size() - 1)], Vector3(x, 0.0, z),
					_rng.randf_range(float(row[4]), float(row[5])), _rng.randf_range(0.0, TAU))


# --- pieces -----------------------------------------------------------------------------------

func _start(shape: Dictionary) -> Vector3:
	return Vector3(float(shape.get("x", 0.0)), 0.0, float(shape.get("z", 0.0)))


func _end(shape: Dictionary) -> Vector3:
	var a: Vector3 = _start(shape)
	return Vector3(float(shape.get("toX", a.x)), 0.0, float(shape.get("toZ", a.z)))


## A row of uneven stones around the meadow marks where the arena ends: small rock models when there are
## any, primitive stones otherwise. The row in front is kept low so it never hides a fighter at the edge.
func _build_border(half_w: float, half_d: float) -> void:
	var stones: Array = []
	for entry: Variant in _models.get("rock", []):
		var stone_name: String = str((entry as Dictionary)["name"])
		for wanted: String in BORDER_MODELS:
			if stone_name.begins_with(wanted):
				stones.append(entry)
	var corners: Array[Vector3] = [
		Vector3(-half_w, 0.0, -half_d), Vector3(half_w, 0.0, -half_d),
		Vector3(half_w, 0.0, half_d), Vector3(-half_w, 0.0, half_d),
	]
	for i: int in range(4):
		var a: Vector3 = corners[i]
		var b: Vector3 = corners[(i + 1) % 4]
		var length: float = a.distance_to(b)
		# Just outside the line, so a stone never covers playable ground.
		var mid: Vector3 = (a + b) * 0.5
		var out: Vector3 = Vector3(signf(mid.x) if absf(mid.z) < 0.01 else 0.0, 0.0,
			signf(mid.z) if absf(mid.x) < 0.01 else 0.0)
		if stones.is_empty():
			var count: int = int(ceil(length / BORDER_STONE_M))
			for k: int in range(count):
				_add_stone(a.lerp(b, float(k) / float(count)) + out * 0.35,
					_rng.randf_range(0.32, 0.5), _rng.randf_range(0.3, 0.55))
			continue
		var max_h: float = BORDER_FRONT_HEIGHT if out.z > 0.5 else BORDER_HEIGHT
		var done: float = 0.0
		while done < length:
			var pick: Dictionary = stones[_rng.randi_range(0, stones.size() - 1)]
			var box: Vector3 = (pick["aabb"] as AABB).size
			var grow: float = minf(_rng.randf_range(0.8, 1.2) * BORDER_STONE_M / maxf(box.x, box.z), max_h / box.y)
			var width: float = maxf(box.x, box.z) * grow
			_place_model(pick, a.lerp(b, minf((done + width * 0.5) / length, 1.0)) + out * (0.08 + width * 0.5),
				grow, _rng.randf_range(0.0, TAU))
			done += width * 0.85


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
