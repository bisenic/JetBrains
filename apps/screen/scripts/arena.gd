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
## The arena lies in a hollow: the ground around it is this much higher and ends in a rock face at the arena
## edge at the back and the sides, so nobody looks able to just step out. In front the arena opens to a beach.
const PLATEAU_HEIGHT: float = 2.3
## The rocks of that face: about this wide, and this much taller or shorter than the plateau.
const BORDER_STONE_M: float = 1.9
## How wide the band of rocks between the arena edge and the grass of the plateau is.
const BORDER_BAND_M: float = 1.5
const BORDER_RISE: Vector2 = Vector2(0.95, 1.3)
## Rock models (by the start of their name) small and simple enough to line the arena edge.
const BORDER_MODELS: Array[String] = ["rock_round", "rock_06", "rock_02", "rock_03"]

## The greens come from the palette of the tree and cliff models (tree_palette.png, maze_palette.png), so the
## meadow, the ground around it, the cliff tops and the crowns read as one place: grass blades at the cliff
## caps' middle green, the ground under them about the colour of a lit blade, so it reads as more grass.
const GRASS: Color = Color("#4fb83a")
const GRASS_OUTSIDE: Color = Color("#46aa37")
## The ground under the meadow's grass: between the blades' body and their lighter tips, not a dark floor.
const MEADOW_SOIL: Color = Color("#53b13b")
const STONE: Color = Color("#9a9a93")
const STONE_DARK: Color = Color("#7d7f7a")
## Between the rocks of the cliff around the arena: the grey of the rock models' shaded sides.
const CLIFF_FILL: Color = Color("#a9abb0")
const HILL: Color = Color("#8a7a52")
const TRUNK: Color = Color("#c8623a")
const LEAVES: Color = Color("#3fbf3f")
const HILL_TOP: Color = Color("#5f9a44")
const SHORE: Color = Color("#d8c89a")

## Terrain models built by scripts/blender/build_rock.py and build_tree.py, read straight from the repo's
## assets/models/terrain/<kind>/*.glb. A missing folder just means the primitive placeholders stay.
const TERRAIN_MODELS_DIR: String = "assets/models/terrain"
## Decorative trees stand only outside the playable rectangle (back and sides, never between the camera and
## the meadow), so they need no collision and the server knows nothing about them.
const SCENERY_GAP_M: float = 2.6
const SCENERY_BAND_M: float = 12.0
## What stands on the plateau around the meadow: [models folder, how many behind, how many on each side, room
## each needs (m), smallest and largest scale, model names to pick from (empty = all in the folder)]. Big
## things first, so the small ones fill the gaps. The first tree row is the big round crowns that stand out
## of the forest at the back; the second is the forest itself, packed close. Behind the arena and along the
## top of the sides the dense forest (FOREST_*) comes first, so these only fill what it leaves.
const SCENERY: Array = [
	["rock_big", 2, 1, 6.0, 0.9, 1.1, []],
	["tree", 0, 5, 3.6, 1.5, 2.0, ["tree_round", "tree_umbrella", "tree_cube"]],
	["tree", 0, 34, 1.6, 0.85, 1.3, []],
	["camp", 4, 2, 2.6, 2.1, 2.5, []],
	["rock", 4, 2, 2.2, 0.8, 1.2, []],
	["camp_kit", 4, 2, 1.8, 4.2, 4.8, []],
	["bush", 20, 10, 1.2, 0.8, 1.3, []],
]
## A dense forest of big-crowned trees (no pines, no small sparse crowns) behind the arena and down the top
## part of both sides: trunks this far apart at least (m), so the crowns overlap into one canopy, scaled
## between the two numbers. On the sides it thins out and stops FOREST_SIDE_SHARE of the way to the front.
const FOREST_MODELS: Array[String] = ["tree_round", "tree_umbrella", "tree_cube"]
const FOREST_ROOM_M: float = 2.5
const FOREST_SCALE: Vector2 = Vector2(1.45, 2.1)
const FOREST_SIDE_SHARE: float = 0.6
const FOREST_TRIES: int = 6000
## How far past the cliff rocks the first trunks stand (m).
const FOREST_EDGE_M: float = 0.3
## How high above the plateau the camera keeps the forest behind the arena in the picture (m).
const FOREST_CROWN_IN_VIEW_M: float = 4.0
## In front of the arena there is no plateau but a beach and the sea (shaders/beach.gdshader). At the front
## corners the cliffs turn away to the sides in a quarter circle of this radius, so the beach widens into a bay.
const HEADLAND_M: float = 7.0
## Rocks standing in the shallows and lying on the sand: x as a share of the way from the middle to where the
## cliff has finished its turn (1 = there), scale in y, metres past the arena's front edge in z.
const SEA_ROCKS: Array[Vector3] = [
	Vector3(-0.93, 1.0, 4.6), Vector3(-0.7, 0.7, 3.2), Vector3(-0.3, 0.8, 5.4),
	Vector3(0.45, 0.75, 4.4), Vector3(0.78, 1.0, 3.4), Vector3(0.97, 0.8, 5.6),
]
const BEACH_ROCKS: Array[Vector3] = [
	Vector3(-0.8, 1.0, 1.0), Vector3(-0.86, 0.7, 2.2), Vector3(-0.72, 0.6, 0.5), Vector3(-0.2, 0.5, 0.6),
	Vector3(0.8, 1.1, 1.1), Vector3(0.87, 0.75, 2.4), Vector3(0.7, 0.6, 0.5), Vector3(0.35, 0.5, 0.6),
]
## How much of the beach and the sea the camera keeps in the picture, past the front edge.
const BEACH_IN_VIEW_M: float = 2.8
const BEACH_SHADER: Shader = preload("res://shaders/beach.gdshader")
## Small things to walk through (flowers, mushrooms): how many on the meadow and around it, and their scale.
## The prop packs are modelled much smaller than our own models, hence the scales (see PROPS_LICENSE.md).
const FLOWERS_INSIDE: int = 90
const FLOWERS_OUTSIDE: int = 110
const FLOWER_SCALE: Vector2 = Vector2(2.0, 2.8)
## On and around every pond: lily pads on the water, reeds at the bank.
const LILIES_PER_POND: int = 3
const LILY_SCALE: Vector2 = Vector2(2.2, 3.0)
const REEDS_PER_POND: int = 5
const REED_SCALE: Vector2 = Vector2(3.0, 4.0)

## Trees and bushes sway in the wind (shaders/wind_foliage.gdshader): [how far the top leans (m), the height
## that lean is measured at (m), leaf shiver (m)] per models folder.
const WIND_SHADER: Shader = preload("res://shaders/wind_foliage.gdshader")
const WATER_SHADER: Shader = preload("res://shaders/water.gdshader")
const GROUND_SHADER: Shader = preload("res://shaders/ground.gdshader")
## Textures read straight from the repo (made by tests/leaf_textures.gd and tests/ground_texture.gd). Missing
## files just mean plain colours.
const LEAF_ALBEDO: String = "assets/models/terrain/tree/textures/leaves_albedo.png"
const LEAF_NORMAL: String = "assets/models/terrain/tree/textures/leaves_normal.png"
const GROUND_DETAIL: String = "assets/models/terrain/ground/meadow_detail.png"
const GrassField = preload("res://scripts/grass_field.gd")
const WIND: Dictionary = {
	"tree": [0.14, 3.0, 0.025],
	"bush": [0.05, 1.0, 0.02],
}
## Grass tufts grow this far past the arena edge (the camera sees little more).
const GRASS_OUTSIDE_M: float = 16.0
## Short grass on the flat tops of the maze cliffs: tries per square metre of a cliff's footprint, the colour
## of the cliff's grassy cap, and how flat (normal y) and high (m) a spot must be to count as the top.
const CLIFF_GRASS_PER_M2: float = 34.0
const CLIFF_GRASS: Color = Color("#5cc840")
const CLIFF_TOP_MIN_NORMAL_Y: float = 0.8
const CLIFF_TOP_MIN_Y: float = 0.4
## Grass a character walked through stands up again over this many seconds; a new trail spot is left every
## GRASS_TRAIL_STEP_M metres.
const GRASS_RECOVER_S: float = 0.9
const GRASS_TRAIL_STEP_M: float = 0.6

var _rng: RandomNumberGenerator = RandomNumberGenerator.new()
## kind -> Array of { "node": Node3D template, "aabb": AABB }
var _models: Dictionary = {}
var _grass_mats: Array[ShaderMaterial] = []
var _leaf_albedo: Texture2D
## Average colour of each texture, so the shaders use them as detail around 1 (no darker, no change of hue).
var _texture_means: Dictionary = {}
var _leaf_normal: Texture2D
var _ground_detail: Texture2D
var _ground_patches: NoiseTexture2D
## The maze cliffs placed from the data's `scenery`, for the grass on their tops.
var _cliff_nodes: Array[Node3D] = []
## Where characters walked through the grass lately: x, y, z and how bent it still is (1 -> 0).
var _grass_trail: Array[Vector4] = []


func build() -> void:
	for child: Node in get_children():
		child.queue_free()
	_rng.seed = 7  # the same stones every run
	_free_models()
	_leaf_albedo = _load_texture(LEAF_ALBEDO)
	_leaf_normal = _load_texture(LEAF_NORMAL)
	_ground_detail = _load_texture(GROUND_DETAIL)
	_models = {}
	_cliff_nodes.clear()
	for kind: String in ["rock", "rock_big", "tree", "bush", "wall", "hill", "maze", "shore",
			"flower", "lily", "reed", "camp", "camp_kit"]:
		_models[kind] = _load_models(kind)
	var half_w: float = Config.arena_half_width()
	var half_d: float = Config.arena_half_depth()

	_build_plateau(half_w, half_d)
	_add_box("Meadow", Vector3(0.0, -GROUND_THICKNESS * 0.5, 0.0),
		Vector3(half_w * 2.0, GROUND_THICKNESS, half_d * 2.0), MEADOW_SOIL, false)
	_build_border(half_w, half_d)

	for o: Variant in Config.water():
		if o is Dictionary:
			_build_pond(o)
	for o: Variant in Config.obstacles():
		if not o is Dictionary:
			continue
		var ob: Dictionary = o
		match str(ob.get("kind", "rock")):
			"cliff":
				pass  # the solid part of a model in `scenery`, drawn by _build_placed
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
	_build_placed(Config.arena().get("scenery", []))
	_build_scenery(half_w, half_d)
	_build_flowers(half_w, half_d)
	if "--show-collision" in OS.get_cmdline_user_args():
		_show_collision()
	_grass_mats = GrassField.build(self, half_w, half_d, GRASS_OUTSIDE_M, PLATEAU_HEIGHT, Config.water(), Config.obstacles(),
		GRASS, GRASS_OUTSIDE, _rng, func(x: float, z: float) -> bool: return _on_plateau(x, z, half_w + 0.5, half_d + 0.5),
		_cliff_tops(), CLIFF_GRASS)


## How much of the grass is drawn (1 = all of it): the graphics quality (graphics.gd).
func set_grass_share(share: float) -> void:
	GrassField.set_share(self, share)


## Parts the grass around `points` (where the characters are now) and along the trail they leave behind.
func update_grass(points: PackedVector3Array, delta: float) -> void:
	if _grass_mats.is_empty():
		return
	var kept: Array[Vector4] = []
	for t: Vector4 in _grass_trail:
		t.w -= delta / GRASS_RECOVER_S
		if t.w > 0.0:
			kept.append(t)
	_grass_trail = kept
	for p: Vector3 in points:
		# A new trail spot once the character is a step away from every spot still there.
		var fresh: bool = true
		for t: Vector4 in _grass_trail:
			if Vector2(t.x - p.x, t.z - p.z).length() < GRASS_TRAIL_STEP_M:
				fresh = false
				break
		if fresh:
			_grass_trail.append(Vector4(p.x, p.y, p.z, 1.0))
	_grass_trail.sort_custom(func(a: Vector4, b: Vector4) -> bool: return a.w > b.w)
	var movers: PackedVector4Array = PackedVector4Array()
	for p: Vector3 in points:
		movers.append(Vector4(p.x, p.y, p.z, 1.0))
	for t: Vector4 in _grass_trail:
		movers.append(t)
	GrassField.set_movers(_grass_mats, movers)


## Points on the arena outline (+ a little height) for the camera to frame.
func frame_points() -> PackedVector3Array:
	var pts: PackedVector3Array = PackedVector3Array()
	var w: float = Config.arena_half_width() + 0.4
	var d: float = Config.arena_half_depth() + 0.4
	for corner: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(-1, 1), Vector2(1, 1)]:
		pts.append(Vector3(corner.x * w, 0.0, corner.y * d))
	# Heads/name tags at the back edge must stay on screen too.
	pts.append(Vector3(0.0, 2.4, -d))
	# The first crowns of the forest behind the cliff: the top of the screen shows canopy, not bare trunks.
	pts.append(Vector3(0.0, PLATEAU_HEIGHT + FOREST_CROWN_IN_VIEW_M, -d - BORDER_BAND_M - FOREST_EDGE_M))
	# In front the view runs on over the beach to the first of the sea.
	pts.append(Vector3(-w, 0.0, d + BEACH_IN_VIEW_M))
	pts.append(Vector3(w, 0.0, d + BEACH_IN_VIEW_M))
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
		if not file.get_extension().to_lower() in ["glb", "gltf"]:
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
		if WIND.has(kind):
			_add_wind(scene, WIND[kind], kind == "tree")
		out.append({"node": scene, "aabb": box, "name": file.get_basename()})
	return out


## Swaps every material of a model for the wind shader, keeping its colours and palette texture. `leaves`:
## the green parts also wear the leaf textures.
func _add_wind(node: Node, wind: Array, leaves: bool) -> void:
	if node is MeshInstance3D and (node as MeshInstance3D).mesh != null:
		var mi: MeshInstance3D = node
		for i: int in range(mi.mesh.get_surface_count()):
			var old: BaseMaterial3D = mi.get_active_material(i) as BaseMaterial3D
			var mat: ShaderMaterial = ShaderMaterial.new()
			mat.shader = WIND_SHADER
			mat.set_shader_parameter("sway", wind[0])
			mat.set_shader_parameter("sway_height", wind[1])
			mat.set_shader_parameter("flutter", wind[2])
			mat.set_shader_parameter("use_tex", old != null and old.albedo_texture != null)
			if old != null:
				mat.set_shader_parameter("albedo", old.albedo_color)
				mat.set_shader_parameter("roughness", old.roughness)
				if old.albedo_texture != null:
					mat.set_shader_parameter("albedo_tex", old.albedo_texture)
			if leaves and _leaf_albedo != null and _leaf_normal != null:
				mat.set_shader_parameter("use_leaves", true)
				mat.set_shader_parameter("leaf_albedo", _leaf_albedo)
				mat.set_shader_parameter("leaf_mean", _texture_means.get(_leaf_albedo, Vector3(0.5, 0.5, 0.5)))
				mat.set_shader_parameter("leaf_normal", _leaf_normal)
			mi.set_surface_override_material(i, mat)
	for child: Node in node.get_children():
		_add_wind(child, wind, leaves)


## An image from the repo as a mipmapped texture, or null if it is not there.
func _load_texture(rel_path: String) -> Texture2D:
	var root: String = Config.repo_root if Config.repo_root != "" else Config.data_dir.get_base_dir()
	var path: String = root.path_join(rel_path)
	if root == "" or not FileAccess.file_exists(path):
		return null
	var img: Image = Image.load_from_file(path)
	if img == null or img.is_empty():
		return null
	var small: Image = img.duplicate() as Image
	small.resize(32, 32, Image.INTERPOLATE_BILINEAR)
	var sum: Vector3 = Vector3.ZERO
	for y: int in range(32):
		for x: int in range(32):
			# Linear, as the shaders read a source_color texture.
			var c: Color = small.get_pixel(x, y).srgb_to_linear()
			sum += Vector3(c.r, c.g, c.b)
	img.generate_mipmaps()
	var tex: ImageTexture = ImageTexture.create_from_image(img)
	_texture_means[tex] = sum / 1024.0
	return tex


## The material of a surface: grassy ground (MEADOW_SOIL, GRASS_OUTSIDE) gets the ground shader with its
## texture of tiny blades, anything else a plain colour.
func _surface_material(color: Color) -> Material:
	if _ground_detail != null and (color == MEADOW_SOIL or color == GRASS_OUTSIDE):
		if _ground_patches == null:
			var noise: FastNoiseLite = FastNoiseLite.new()
			noise.seed = 17
			noise.frequency = 0.02
			_ground_patches = NoiseTexture2D.new()
			_ground_patches.width = 128
			_ground_patches.height = 128
			_ground_patches.seamless = true
			_ground_patches.noise = noise
		var ground: ShaderMaterial = ShaderMaterial.new()
		ground.shader = GROUND_SHADER
		ground.set_shader_parameter("color", color)
		ground.set_shader_parameter("detail", _ground_detail)
		ground.set_shader_parameter("detail_mean", _texture_means.get(_ground_detail, Vector3(0.5, 0.5, 0.5)))
		ground.set_shader_parameter("patches", _ground_patches)
		return ground
	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.albedo_color = color
	mat.roughness = 1.0
	return mat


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


## The models the map lists at fixed spots (`arena.scenery`): the big cliff pieces. Their solid part is in the
## obstacles as `cliff` shapes, so nothing here needs to know their outline.
func _build_placed(list: Variant) -> void:
	if not list is Array:
		return
	for item: Variant in list:
		if not item is Dictionary:
			continue
		var path: String = str((item as Dictionary).get("model", ""))
		var found: bool = false
		for entry: Variant in _models.get(path.get_base_dir(), []):
			if str((entry as Dictionary)["name"]) == path.get_file():
				var node: Node3D = ((entry as Dictionary)["node"] as Node3D).duplicate() as Node3D
				node.position = _start(item)
				node.rotation.y = deg_to_rad(float((item as Dictionary).get("yawDeg", 0.0)))
				add_child(node)
				if path.begins_with("maze/"):
					_cliff_nodes.append(node)
				found = true
				break
		if not found:
			push_warning("[Arena] scenery model not found: %s" % path)


## Spots on the flat tops of the maze cliffs, found by dropping rays onto their meshes from above.
func _cliff_tops() -> PackedVector3Array:
	var out: PackedVector3Array = PackedVector3Array()
	for cliff: Node3D in _cliff_nodes:
		var faces: PackedVector3Array = PackedVector3Array()
		_collect_faces(cliff, faces)
		if faces.is_empty():
			continue
		var arrays: Array = []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = faces
		var mesh: ArrayMesh = ArrayMesh.new()
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
		var tri: TriangleMesh = mesh.generate_triangle_mesh()
		var box: AABB = AABB(faces[0], Vector3.ZERO)
		for v: Vector3 in faces:
			box = box.expand(v)
		var tries: int = int(box.size.x * box.size.z * CLIFF_GRASS_PER_M2)
		for i: int in range(tries):
			var from: Vector3 = Vector3(_rng.randf_range(box.position.x, box.end.x), box.end.y + 1.0,
				_rng.randf_range(box.position.z, box.end.z))
			var hit: Dictionary = tri.intersect_ray(from, Vector3.DOWN)
			if hit.is_empty():
				continue
			var at: Vector3 = hit["position"]
			var n: Vector3 = (hit["normal"] as Vector3).normalized()
			if absf(n.y) >= CLIFF_TOP_MIN_NORMAL_Y and at.y >= CLIFF_TOP_MIN_Y:
				out.append(at)
	return out


## Every triangle of the meshes under `node`, in world space.
func _collect_faces(node: Node, faces: PackedVector3Array) -> void:
	if node is MeshInstance3D and (node as MeshInstance3D).mesh != null:
		var xf: Transform3D = (node as MeshInstance3D).global_transform
		for v: Vector3 in (node as MeshInstance3D).mesh.get_faces():
			faces.append(xf * v)
	for child: Node in node.get_children():
		_collect_faces(child, faces)


## True when a spot is on a pond or inside an obstacle (or closer to one than `margin`).
func _taken(p: Vector3, margin: float) -> bool:
	var shapes: Array = Config.obstacles() + Config.water()
	for o: Variant in shapes:
		if not o is Dictionary:
			continue
		var near: Vector3 = Geometry3D.get_closest_point_to_segment(p, _start(o), _end(o))
		if near.distance_to(p) < float((o as Dictionary).get("radiusM", 1.0)) + margin:
			return true
	return false


## Flowers and mushrooms scattered over the meadow and around it, lily pads and reeds at the ponds.
func _build_flowers(half_w: float, half_d: float) -> void:
	var flowers: Array = _models.get("flower", [])
	if not flowers.is_empty():
		var reach: Vector2 = Vector2(half_w + GRASS_OUTSIDE_M, half_d + GRASS_OUTSIDE_M)
		for i: int in range(FLOWERS_INSIDE + FLOWERS_OUTSIDE):
			var inside: bool = i < FLOWERS_INSIDE
			var at: Vector3 = Vector3(_rng.randf_range(-half_w, half_w), 0.0, _rng.randf_range(-half_d, half_d))
			if not inside:
				at = Vector3(_rng.randf_range(-reach.x, reach.x), 0.0, _rng.randf_range(-reach.y, reach.y))
				if absf(at.x) < half_w + 2.0 and absf(at.z) < half_d + 2.0:
					continue
				if not _on_plateau(at.x, at.z, half_w + 0.5, half_d + 0.5):
					continue  # the cliff rocks, the beach and the sea
				at.y = PLATEAU_HEIGHT
			elif _taken(at, 0.3) or at.z > half_d - 1.6:
				continue
			# Flowers come in little groups of the same kind.
			var pick: Dictionary = flowers[_rng.randi_range(0, flowers.size() - 1)]
			for k: int in range(_rng.randi_range(1, 4)):
				var spot: Vector3 = at + Vector3(_rng.randf_range(-0.6, 0.6), 0.0, _rng.randf_range(-0.6, 0.6))
				if k == 0 or not inside or not _taken(spot, 0.2):
					_place_model(pick, spot, _rng.randf_range(FLOWER_SCALE.x, FLOWER_SCALE.y), _rng.randf_range(0.0, TAU))
	var lilies: Array = _models.get("lily", [])
	var reeds: Array = _models.get("reed", [])
	for o: Variant in Config.water():
		if not o is Dictionary:
			continue
		var a: Vector3 = _start(o)
		var b: Vector3 = _end(o)
		var r: float = float((o as Dictionary).get("radiusM", 1.0)) - 0.18  # the water, inside the sand
		for k: int in range(LILIES_PER_POND if not lilies.is_empty() else 0):
			var ang: float = _rng.randf_range(0.0, TAU)
			var at: Vector3 = a.lerp(b, _rng.randf()) + Vector3(cos(ang), 0.0, sin(ang)) * r * _rng.randf_range(0.1, 0.6)
			_place_model(lilies[_rng.randi_range(0, lilies.size() - 1)], at + Vector3(0.0, 0.05, 0.0),
				_rng.randf_range(LILY_SCALE.x, LILY_SCALE.y), _rng.randf_range(0.0, TAU))
		for k: int in range(REEDS_PER_POND if not reeds.is_empty() else 0):
			var ang: float = _rng.randf_range(0.0, TAU)
			var at: Vector3 = (a if k % 2 == 0 else b) + Vector3(cos(ang), 0.0, sin(ang)) * (r - 0.05)
			_place_model(reeds[_rng.randi_range(0, reeds.size() - 1)], at + Vector3(0.0, 0.03, 0.0),
				_rng.randf_range(REED_SCALE.x, REED_SCALE.y), _rng.randf_range(0.0, TAU))


## Debug (`--show-collision`): every solid shape as the server sees it, as a red bar floating above the map.
func _show_collision() -> void:
	for o: Variant in Config.obstacles():
		if o is Dictionary:
			_add_flat_bar(_start(o), _end(o), float((o as Dictionary).get("radiusM", 1.0)), 4.2, Color(1.0, 0.1, 0.1))


## Trees, bushes, rocks and camp things on the plateau behind and beside the meadow, the sides running on
## along the headlands. In front there is only the beach.
func _build_scenery(half_w: float, half_d: float) -> void:
	var gap: float = SCENERY_GAP_M
	var band: float = SCENERY_BAND_M
	var areas: Array[Rect2] = [
		Rect2(-half_w - band, -half_d - gap - band, (half_w + band) * 2.0, band),
		Rect2(-half_w - gap - band, -half_d, band, half_d * 2.0 + HEADLAND_M),
		Rect2(half_w + gap, -half_d, band, half_d * 2.0 + HEADLAND_M),
		Rect2(-half_w - HEADLAND_M - band, half_d, band, HEADLAND_M),
		Rect2(half_w + HEADLAND_M, half_d, band, HEADLAND_M),
	]
	var placed: Array[Vector3] = []  # x, z and, in y, the room that thing needs
	_build_forest(half_w, half_d, placed)
	for row: Array in SCENERY:
		var list: Array = []
		for entry: Variant in _models.get(str(row[0]), []):
			var wanted: Array = row[6]
			var fits: bool = wanted.is_empty()
			for prefix: Variant in wanted:
				fits = fits or str((entry as Dictionary)["name"]).begins_with(str(prefix))
			if fits:
				list.append(entry)
		if list.is_empty():
			continue
		var room: float = row[3]
		for i: int in range(areas.size()):
			var area: Rect2 = areas[i]
			var count: int = row[1] if i == 0 else (row[2] if i < 3 else int(row[2] / 3))
			var tries: int = count * 40
			while count > 0 and tries > 0:
				tries -= 1
				var x: float = _rng.randf_range(area.position.x, area.end.x)
				var z: float = _rng.randf_range(area.position.y, area.end.y)
				var free_spot: bool = _on_plateau(x, z, half_w + 0.8, half_d + 0.8)
				for other: Vector3 in placed:
					if Vector2(other.x - x, other.z - z).length() < (other.y + room) * 0.5:
						free_spot = false
						break
				if not free_spot:
					continue
				placed.append(Vector3(x, room, z))
				count -= 1
				_place_model(list[_rng.randi_range(0, list.size() - 1)], Vector3(x, PLATEAU_HEIGHT, z),
					_rng.randf_range(float(row[4]), float(row[5])), _rng.randf_range(0.0, TAU))


## The dense forest (FOREST_*): as many big-crowned trees as fit behind the arena, and on the sides as many as
## fit near the top, fewer and fewer towards the front. Adds every tree to `placed`.
func _build_forest(half_w: float, half_d: float, placed: Array[Vector3]) -> void:
	var list: Array = []
	for entry: Variant in _models.get("tree", []):
		for prefix: String in FOREST_MODELS:
			if str((entry as Dictionary)["name"]).begins_with(prefix):
				list.append(entry)
				break
	if list.is_empty():
		return
	var side_end: float = -half_d + 2.0 * half_d * FOREST_SIDE_SHARE
	# Right behind the cliff (closer than the other scenery): from the steep camera a tall tree's crown shows
	# well beyond its foot, so trees any further back would be off the top of the screen.
	var near: float = BORDER_BAND_M + FOREST_EDGE_M
	var band: float = SCENERY_BAND_M
	var forest: Array[Rect2] = [
		Rect2(-half_w - near - band, -half_d - near - band, (half_w + near + band) * 2.0, band),
		Rect2(-half_w - near - band, -half_d - near, band, half_d * 2.0),
		Rect2(half_w + near, -half_d - near, band, half_d * 2.0),
	]
	for area: Rect2 in forest:
		for i: int in range(FOREST_TRIES):
			var x: float = _rng.randf_range(area.position.x, area.end.x)
			var z: float = _rng.randf_range(area.position.y, area.end.y)
			# Thinner towards the front, gone past side_end (always full behind the arena).
			if z > -half_d and _rng.randf() > 1.0 - smoothstep(-half_d + 2.0, side_end, z):
				continue
			if not _on_plateau(x, z, half_w + FOREST_EDGE_M, half_d + FOREST_EDGE_M) \
					or _crowded(placed, x, z, FOREST_ROOM_M):
				continue
			placed.append(Vector3(x, FOREST_ROOM_M, z))
			_place_model(list[_rng.randi_range(0, list.size() - 1)], Vector3(x, PLATEAU_HEIGHT, z),
				_rng.randf_range(FOREST_SCALE.x, FOREST_SCALE.y), _rng.randf_range(0.0, TAU))


func _crowded(placed: Array[Vector3], x: float, z: float, room: float) -> bool:
	for other: Vector3 in placed:
		if Vector2(other.x - x, other.z - z).length() < (other.y + room) * 0.5:
			return true
	return false


# --- pieces -----------------------------------------------------------------------------------

func _start(shape: Dictionary) -> Vector3:
	return Vector3(float(shape.get("x", 0.0)), 0.0, float(shape.get("z", 0.0)))


func _end(shape: Dictionary) -> Vector3:
	var a: Vector3 = _start(shape)
	return Vector3(float(shape.get("toX", a.x)), 0.0, float(shape.get("toZ", a.z)))


## True where the raised ground is: behind and beside the arena, and on the two headlands that curve away
## from the front corners. False on the arena itself, on the beach and in the sea.
func _on_plateau(x: float, z: float, half_w: float, half_d: float) -> bool:
	if z <= half_d:
		return absf(x) > half_w + BORDER_BAND_M or z < -half_d - BORDER_BAND_M
	var inner: float = HEADLAND_M - BORDER_BAND_M
	var from_turn: float = absf(x) - (half_w + HEADLAND_M)
	if from_turn >= 0.0:
		return z < half_d + inner
	return Vector2(from_turn, z - half_d).length() < inner


## The raised ground: slabs with a grass top that start BORDER_BAND_M outside the arena edge. The band in
## between is the rock face (_build_border), with plain stone under and behind the rocks. At the front corners
## the cliff does not stop dead: it turns away to the side in a quarter circle of HEADLAND_M and runs on along
## the coast, so the beach opens into a bay.
func _build_plateau(half_w: float, half_d: float) -> void:
	var h: float = PLATEAU_HEIGHT + GROUND_THICKNESS
	var y: float = PLATEAU_HEIGHT - h * 0.5
	var in_w: float = half_w + BORDER_BAND_M
	var in_d: float = half_d + BORDER_BAND_M
	var deep: float = SURROUND_M - BORDER_BAND_M
	var out_w: float = half_w + SURROUND_M
	var fill: float = PLATEAU_HEIGHT * 0.9
	var band: float = BORDER_BAND_M - 0.35
	var mid: float = 0.35 + band * 0.5
	var inner: float = HEADLAND_M - BORDER_BAND_M
	_add_box("PlateauBack", Vector3(0.0, y, -in_d - deep * 0.5), Vector3(out_w * 2.0, h, deep), GRASS_OUTSIDE, true)
	# Stone behind the rocks, lower than they are, so the gaps between them show stone and never grass.
	_add_box("FaceBack", Vector3(0.0, fill * 0.5, -half_d - mid), Vector3(in_w * 2.0, fill, band), CLIFF_FILL, true)
	for side: float in [-1.0, 1.0]:
		_add_box("PlateauSide", Vector3(side * (in_w + deep * 0.5), y, (half_d - in_d) * 0.5),
			Vector3(deep, h, in_d + half_d), GRASS_OUTSIDE, true)
		_add_box("FaceSide", Vector3(side * (half_w + mid), fill * 0.5, 0.0), Vector3(band, fill, half_d * 2.0), CLIFF_FILL, true)
		# The headland: a quarter disc where the cliff turns, then a strip along the coast.
		var turn: Vector3 = Vector3(side * (half_w + HEADLAND_M), 0.0, half_d)
		var far: float = SURROUND_M - HEADLAND_M
		_add_quarter("HeadlandTurn", turn, side, 0.0, inner, PLATEAU_HEIGHT, GRASS_OUTSIDE)
		_add_quarter("FaceTurn", turn, side, inner - 0.05, HEADLAND_M - 0.35, fill, CLIFF_FILL)
		_add_box("HeadlandCoast", Vector3(turn.x + side * far * 0.5, y, half_d + inner * 0.5), Vector3(far, h, inner), GRASS_OUTSIDE, true)
		_add_box("FaceCoast", Vector3(turn.x + side * far * 0.5, fill * 0.5, half_d + inner + band * 0.5), Vector3(far, fill, band), CLIFF_FILL, true)
	_build_beach(half_w, half_d)


## A flat quarter ring around `centre`, from the arena side (toward -x * side) round to the front (+z), with
## its top at `height` and a wall down its outer rim. `from_r` 0 makes it a quarter disc.
func _add_quarter(node_name: String, centre: Vector3, side: float, from_r: float, to_r: float, height: float, color: Color) -> void:
	var st: SurfaceTool = SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var steps: int = 14
	for k: int in range(steps):
		var dirs: Array[Vector3] = []
		for ang: float in [PI * 0.5 * float(k) / float(steps), PI * 0.5 * float(k + 1) / float(steps)]:
			dirs.append(Vector3(-side * cos(ang), 0.0, sin(ang)))
		var up: Vector3 = Vector3(0.0, height, 0.0)
		var quads: Array = [
			[dirs[0] * from_r + up, dirs[0] * to_r + up, dirs[1] * to_r + up, dirs[1] * from_r + up, Vector3.UP],
			[dirs[0] * to_r + up, dirs[0] * to_r, dirs[1] * to_r, dirs[1] * to_r + up, (dirs[0] + dirs[1]).normalized()],
		]
		for quad: Array in quads:
			st.set_normal(quad[4])
			# Both windings, so the sheet shows from either side whichever way `side` turned it.
			for i: int in [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]:
				st.add_vertex(quad[i])
	var node: MeshInstance3D = MeshInstance3D.new()
	node.name = node_name
	node.mesh = st.commit()
	node.material_override = _surface_material(color)
	node.position = centre
	add_child(node)


## The beach and the sea in front: one flat sheet from just inside the front edge out to where the ground
## ends. The shader draws the wavy end of the grass, the sand and the moving water from the world position.
func _build_beach(half_w: float, half_d: float) -> void:
	var mesh: PlaneMesh = PlaneMesh.new()
	var from_z: float = half_d - 2.2
	var to_z: float = half_d + SURROUND_M
	mesh.size = Vector2((half_w + SURROUND_M) * 2.0, to_z - from_z)
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = BEACH_SHADER
	mat.set_shader_parameter("edge_z", half_d)
	var node: MeshInstance3D = MeshInstance3D.new()
	node.name = "Beach"
	node.mesh = mesh
	node.material_override = mat
	node.position = Vector3(0.0, 0.015, (from_z + to_z) * 0.5)
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(node)
	# Rocks in the shallows and on the sand, most of them toward the two ends of the bay.
	var in_sea: Array = []
	for entry: Variant in _models.get("shore", []):
		if str((entry as Dictionary)["name"]).begins_with("sea_rock"):
			in_sea.append(entry)
	for spot: Vector3 in SEA_ROCKS:
		if not in_sea.is_empty():
			_place_model(in_sea[_rng.randi_range(0, in_sea.size() - 1)],
				Vector3(spot.x * (half_w + HEADLAND_M), 0.03, half_d + spot.z), spot.y, _rng.randf_range(0.0, TAU))
	var loose: Array = _models.get("rock", [])
	for spot: Vector3 in BEACH_ROCKS:
		if not loose.is_empty():
			_place_model(loose[_rng.randi_range(0, loose.size() - 1)],
				Vector3(spot.x * (half_w + HEADLAND_M), 0.0, half_d + spot.z), spot.y, _rng.randf_range(0.0, TAU))


## The rock face of the plateau: rock models as tall as the plateau, side by side along the back and the
## sides of the arena, filling the band between the edge and the grass. At the front corners each side row
## follows the cliff round its turn and along the coast. Without rock models the plain stone is all there is.
func _build_border(half_w: float, half_d: float) -> void:
	var stones: Array = []
	for entry: Variant in _models.get("rock", []):
		var stone_name: String = str((entry as Dictionary)["name"])
		for wanted: String in BORDER_MODELS:
			if stone_name.begins_with(wanted):
				stones.append(entry)
	if stones.is_empty():
		return
	# Every row is a line of [spot, the way out of the open ground] a quarter of a metre apart.
	var step: float = 0.25
	var rows: Array = [[]]
	for k: int in range(int(half_w * 2.0 / step) + 1):
		(rows[0] as Array).append([Vector3(-half_w + float(k) * step, 0.0, -half_d), Vector3(0.0, 0.0, -1.0)])
	for side: float in [-1.0, 1.0]:
		var row: Array = []
		for k: int in range(int(half_d * 2.0 / step)):
			row.append([Vector3(side * half_w, 0.0, -half_d + float(k) * step), Vector3(side, 0.0, 0.0)])
		var turn: Vector3 = Vector3(side * (half_w + HEADLAND_M), 0.0, half_d)
		var arc: int = int(PI * 0.5 * HEADLAND_M / step)
		for k: int in range(arc):
			var ang: float = PI * 0.5 * float(k) / float(arc)
			var away: Vector3 = Vector3(-side * cos(ang), 0.0, sin(ang))
			row.append([turn + away * HEADLAND_M, -away])
		for k: int in range(int(14.0 / step)):
			row.append([turn + Vector3(side * float(k) * step, 0.0, HEADLAND_M), Vector3(0.0, 0.0, -1.0)])
		rows.append(row)
	for row: Array in rows:
		var at: float = 0.0
		while int(at / step) < row.size():
			var spot: Array = row[int(at / step)]
			var pick: Dictionary = stones[_rng.randi_range(0, stones.size() - 1)]
			var box: Vector3 = (pick["aabb"] as AABB).size
			var width: float = BORDER_STONE_M * _rng.randf_range(0.8, 1.25)
			# As wide as asked on its narrow side, so the rocks overlap and the row has no gaps.
			var wide: float = width / minf(box.x, box.z)
			var node: Node3D = (pick["node"] as Node3D).duplicate() as Node3D
			# Just outside the line, so a rock never covers playable ground.
			node.position = (spot[0] as Vector3) + (spot[1] as Vector3) * (width * 0.5 - 0.12 + _rng.randf_range(0.0, 0.25))
			node.rotation.y = _rng.randf_range(0.0, TAU)
			node.scale = Vector3(wide, PLATEAU_HEIGHT * _rng.randf_range(BORDER_RISE.x, BORDER_RISE.y) / box.y, wide)
			add_child(node)
			at += width * 0.6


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


## A pond: a sandy shore as wide as the collision shape with animated cartoon water inside it.
func _build_pond(shape: Dictionary) -> void:
	var a: Vector3 = _start(shape)
	var b: Vector3 = _end(shape)
	var r: float = float(shape.get("radiusM", 1.0))
	_add_flat_bar(a, b, r, 0.02, SHORE)
	_add_water(a, b, r - 0.18, 0.045)


## The water of a pond: one flat sheet in the pond's shape. shaders/water.gdshader draws the foam at the bank,
## the ripples and the sparkles from the same line and radius.
func _add_water(a: Vector3, b: Vector3, r: float, y: float) -> void:
	var along: float = atan2(b.z - a.z, b.x - a.x) if a.distance_to(b) > 0.01 else 0.0
	var mid: Vector3 = (a + b) * 0.5 + Vector3(0.0, y, 0.0)
	# The outline: half a circle around b, then half a circle around a.
	var rim: PackedVector3Array = PackedVector3Array()
	var steps: int = 16
	for end: int in range(2):
		var centre: Vector3 = (b if end == 0 else a) + Vector3(0.0, y, 0.0)
		var from: float = along - PI * 0.5 + PI * float(end)
		for k: int in range(steps + 1):
			var ang: float = from + PI * float(k) / float(steps)
			rim.append(centre + Vector3(cos(ang), 0.0, sin(ang)) * r)
	var st: SurfaceTool = SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	st.set_normal(Vector3.UP)
	for k: int in range(rim.size()):
		st.add_vertex(mid)
		st.add_vertex(rim[k])
		st.add_vertex(rim[(k + 1) % rim.size()])
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = WATER_SHADER
	mat.set_shader_parameter("seg_a", Vector2(a.x, a.z))
	mat.set_shader_parameter("seg_b", Vector2(b.x, b.z))
	mat.set_shader_parameter("radius", r)
	var node: MeshInstance3D = MeshInstance3D.new()
	node.name = "PondWater"
	node.mesh = st.commit()
	node.material_override = mat
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(node)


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
	var node: MeshInstance3D = MeshInstance3D.new()
	node.name = node_name
	node.mesh = mesh
	node.material_override = _surface_material(color)
	node.position = at
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if shadow \
		else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(node)
	return node
