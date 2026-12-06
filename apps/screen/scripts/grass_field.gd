extends RefCounted
## Grass for the arena: thin curved blades over the whole meadow and the ground around it, drawn as MultiMeshes
## of small tufts with shaders/grass.gdshader. The ideas follow 2Retr0's GodotGrass (our own code):
## - every blade is a curved, tapered strip (a quadratic Bezier from root to tip), not a flat card;
## - blades grow in clumps: tufts gather towards clump centres, share the clump's height and shade and flare
##   away from its middle, so the meadow reads as tussocks instead of an even carpet;
## - the wind bends each blade around its root (rotation growing towards the tip), so it keeps its length and
##   the light on it changes as it bends.
## Decoration only: the blades are low enough to never hide a fighter, cast no shadow, and keep off the ponds,
## the rocks and the sand.
## Kept light on the GPU: one tuft mesh per field (inside: more blades and segments, outside, where the forest
## hides most of it: fewer), wind read once per tuft, no extra passes.

const GRASS_SHADER: Shader = preload("res://shaders/grass.gdshader")

## Inside the arena: blades per tuft and segments per blade.
const BLADES: int = 5
const SEGMENTS: int = 2
## Around the arena, mostly under the forest: a cheaper tuft.
const BLADES_OUTSIDE: int = 3
const SEGMENTS_OUTSIDE: int = 2
## Long blades: from the steep camera only long strokes read as tall grass (short ones look like moss).
## Still well under a fighter's height.
const BLADE_HEIGHT: float = 0.42
## Width at the root (m): chunky cartoon blades, few and wide rather than many thin ones (cheaper, and from
## the camera a wide blade does not shimmer).
const BLADE_WIDTH: float = 0.16
## How far the tip of a blade leans out from its root at rest (share of its height): the camera looks almost
## straight down, so an upright blade would hardly show.
const BLADE_LEAN: float = 1.15
## The blades lean towards the back of the arena (-z, the top of the screen), spread by up to this many radians
## either way; a few (STRAY_BLADES) point anywhere. Leaning away from the camera a blade shows its whole length,
## and a field combed one way reads as grass where blades fanning out in every direction read as moss.
const LEAN_DIR: Vector2 = Vector2(0.0, -1.0)
const BLADE_SPREAD: float = 0.45
const STRAY_BLADES: float = 0.15
## How far apart the blades of one tuft grow (m).
const TUFT_RADIUS: float = 0.14
## Tufts per square metre where the grass is thickest, and how much thinner the thinnest places are (0..1).
const MEADOW_PER_M2: float = 13.0
const OUTSIDE_PER_M2: float = 6.0
const THIN_SPOTS: float = 0.12
## Short grass covers less ground per tuft (the blades are shorter in every direction), so where it is short
## more tufts grow: density times 1 / height^2, between these limits. MEADOW_PER_M2 is the density at height 1.
const FILL_MIN: float = 0.7
const FILL_MAX: float = 2.6
## Clumps: one per cell of this size (m), jittered. Tufts are pulled this share of the way to their clump's
## centre and flare away from it by up to CLUMP_FLARE (radians of extra lean at the edge of the clump).
const CLUMP_CELL_M: float = 1.3
const CLUMP_PULL: float = 0.2
const CLUMP_FLARE: float = 0.15
## Patches of short and long grass: tuft height between these factors, from a slow noise over the ground.
const PATCH_HEIGHT: Vector2 = Vector2(0.6, 1.2)
## On top of that the meadow is lower in the middle and taller towards its edges: height factor in the middle
## and at the edge, reached this far (m) in from the edge. Around the arena it is as tall as at the edge.
const MIDDLE_HEIGHT: float = 0.75
const EDGE_HEIGHT: float = 1.2
const EDGE_BAND_M: float = 7.0
## On the cliff tops: short, thick grass (height factor).
const CLIFF_HEIGHT: float = 0.45
const PATCH_HEIGHT_FREQ: float = 0.16
## A little colour change over the ground: drier, yellower patches and lusher, darker ones.
const DRY_TINT: Color = Color(1.18, 1.08, 0.55)
const LUSH_TINT: Color = Color(0.82, 0.98, 0.9)
const PATCH_TINT_FREQ: float = 0.22

## Adds the grass to `parent`. `water` and `obstacles` are the arena shapes from the data ("everything within
## radiusM of a point or a line"); `outside_m` is how far past the edge the grass goes, `outside_y` how high the
## ground is there, `on_plateau(x, z)` whether a spot outside the arena is on the raised ground.
## `cliff_tops` are spots on the flat tops of the cliffs, where short grass of `cliff_color` grows.
## Returns the grass materials, for set_movers().
static func build(parent: Node3D, half_w: float, half_d: float, outside_m: float, outside_y: float, water: Array,
		obstacles: Array, meadow: Color, outside: Color, rng: RandomNumberGenerator,
		on_plateau: Callable, cliff_tops: PackedVector3Array, cliff_color: Color) -> Array[ShaderMaterial]:
	var noise: FastNoiseLite = FastNoiseLite.new()
	noise.seed = 11
	noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	noise.frequency = 0.11
	var patches: Array[FastNoiseLite] = [_noise(23, PATCH_HEIGHT_FREQ), _noise(37, PATCH_TINT_FREQ)]
	var keep_out: Array = []
	for o: Variant in water:
		if o is Dictionary:
			keep_out.append([o, 0.15])
	for o: Variant in obstacles:
		if o is Dictionary and str((o as Dictionary).get("kind", "rock")) != "tree":
			keep_out.append([o, -0.1])

	var inside: Array = []
	var tries: int = int(4.0 * half_w * half_d * MEADOW_PER_M2 * FILL_MAX)
	for i: int in range(tries):
		var p: Vector2 = _clumped(Vector2(rng.randf_range(-half_w, half_w), rng.randf_range(-half_d, half_d)))
		# The last strip in front is sand.
		if absf(p.x) >= half_w or absf(p.y) >= half_d or p.y >= half_d - 1.6:
			continue
		var from_edge: float = minf(half_w - absf(p.x), half_d - absf(p.y))
		var tall: float = lerpf(EDGE_HEIGHT, MIDDLE_HEIGHT, smoothstep(0.0, EDGE_BAND_M, from_edge))
		if _fills(p, patches, tall, rng) and _grows(noise, p, rng) and not _blocked(p, keep_out):
			inside.append(_tuft_at(p, 0.0, rng, patches, tall))
	var around: Array = []
	var w: float = half_w + outside_m
	var d: float = half_d + outside_m
	tries = int((4.0 * w * d - 4.0 * half_w * half_d) * OUTSIDE_PER_M2 * FILL_MAX)
	for i: int in range(tries):
		var p: Vector2 = _clumped(Vector2(rng.randf_range(-w, w), rng.randf_range(-d, d)))
		# Only on the raised ground: not on the cliff rocks, the beach or the sea.
		if on_plateau.call(p.x, p.y) and _fills(p, patches, EDGE_HEIGHT, rng) and _grows(noise, p, rng):
			around.append(_tuft_at(p, outside_y, rng, patches, EDGE_HEIGHT))
	var tops: Array = []
	for at: Vector3 in cliff_tops:
		tops.append(_tuft_at(Vector2(at.x, at.z), at.y, rng, patches, CLIFF_HEIGHT))
	var mats: Array[ShaderMaterial] = []
	_add_field(parent, "GrassMeadow", _tuft_mesh(rng, BLADES, SEGMENTS), inside, meadow, mats)
	var cheap: ArrayMesh = _tuft_mesh(rng, BLADES_OUTSIDE, SEGMENTS_OUTSIDE)
	_add_field(parent, "GrassOutside", cheap, around, outside, mats)
	_add_field(parent, "GrassCliffTops", cheap, tops, cliff_color, mats)
	return mats


static func _noise(seed_value: int, frequency: float) -> FastNoiseLite:
	var n: FastNoiseLite = FastNoiseLite.new()
	n.seed = seed_value
	n.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	n.frequency = frequency
	return n


## The height of the grass at `p` from the patches alone (no clump or tuft variation), times `height`.
static func _patch_height(p: Vector2, patches: Array[FastNoiseLite], height: float) -> float:
	var patch: float = smoothstep(-0.45, 0.45, patches[0].get_noise_2d(p.x, p.y))
	return height * lerpf(PATCH_HEIGHT.x, PATCH_HEIGHT.y, patch)


## Whether a candidate spot (drawn FILL_MAX times as often as the base density) gets a tuft: more often where
## the grass is short (see FILL_MIN, FILL_MAX).
static func _fills(p: Vector2, patches: Array[FastNoiseLite], height: float, rng: RandomNumberGenerator) -> bool:
	var h: float = _patch_height(p, patches, height)
	return rng.randf() * FILL_MAX < clampf(1.0 / (h * h), FILL_MIN, FILL_MAX)


static func _grows(noise: FastNoiseLite, p: Vector2, rng: RandomNumberGenerator) -> bool:
	var n: float = noise.get_noise_2d(p.x, p.y) * 0.5 + 0.5
	return rng.randf() < 1.0 - THIN_SPOTS * (1.0 - smoothstep(0.25, 0.7, n))


static func _blocked(p: Vector2, keep_out: Array) -> bool:
	for entry: Variant in keep_out:
		var shape: Dictionary = (entry as Array)[0]
		var a: Vector2 = Vector2(float(shape.get("x", 0.0)), float(shape.get("z", 0.0)))
		var b: Vector2 = Vector2(float(shape.get("toX", a.x)), float(shape.get("toZ", a.y)))
		var r: float = float(shape.get("radiusM", 1.0)) + float((entry as Array)[1])
		if Geometry2D.get_closest_point_to_segment(p, a, b).distance_to(p) < r:
			return true
	return false


# --- clumps ---------------------------------------------------------------------------------

## A repeatable random number 0..1 for a grid cell and a channel.
static func _hash(cell: Vector2i, k: int) -> float:
	var h: int = (cell.x * 73856093) ^ (cell.y * 19349663) ^ (k * 83492791)
	h = (h ^ (h >> 13)) * 1274126177
	h = h ^ (h >> 16)
	return float(h & 0xffff) / 65535.0


static func _clump_centre(cell: Vector2i) -> Vector2:
	return (Vector2(cell) + Vector2(0.15 + 0.7 * _hash(cell, 1), 0.15 + 0.7 * _hash(cell, 2))) * CLUMP_CELL_M


## The clump nearest to `p` (jittered grid, so a cheap Voronoi): its cell.
static func _clump_of(p: Vector2) -> Vector2i:
	var home: Vector2i = Vector2i(floori(p.x / CLUMP_CELL_M), floori(p.y / CLUMP_CELL_M))
	var best: Vector2i = home
	var best_d: float = INF
	for dx: int in range(-1, 2):
		for dy: int in range(-1, 2):
			var c: Vector2i = home + Vector2i(dx, dy)
			var dist: float = _clump_centre(c).distance_squared_to(p)
			if dist < best_d:
				best_d = dist
				best = c
	return best


## `p` pulled part of the way towards its clump's centre.
static func _clumped(p: Vector2) -> Vector2:
	return p.lerp(_clump_centre(_clump_of(p)), CLUMP_PULL)


## One tuft: [transform, colour multiplier, custom data for the shader]. Custom: xy = the way the tuft leans
## (away from its clump's middle, stronger towards the edge), z = a random 0..1 for the wind phase,
## w = stiffness (how much the wind moves it).
static func _tuft_at(p: Vector2, y: float, rng: RandomNumberGenerator, patches: Array[FastNoiseLite],
		height: float) -> Array:
	var cell: Vector2i = _clump_of(p)
	var centre: Vector2 = _clump_centre(cell)
	var away: Vector2 = p - centre
	var edge: float = clampf(away.length() / (CLUMP_CELL_M * 0.6), 0.0, 1.0)
	var flare: Vector2 = away.normalized() * edge * CLUMP_FLARE if away.length() > 0.001 else Vector2.ZERO
	# Patches of short and long grass, the clump varies that a little and each tuft a little more.
	var tall: float = _patch_height(p, patches, height) * lerpf(0.85, 1.15, _hash(cell, 3)) * rng.randf_range(0.9, 1.1)
	# Colour: drier or lusher patches, a lighter or darker clump, a hint of difference per tuft.
	var t: float = patches[1].get_noise_2d(p.x, p.y)
	var tint: Color = Color.WHITE.lerp(DRY_TINT, smoothstep(0.1, 0.6, t) * 0.6) \
		.lerp(LUSH_TINT, smoothstep(-0.1, -0.6, t) * 0.7)
	var shade: Color = tint * lerpf(0.85, 1.12, _hash(cell, 4)) * rng.randf_range(0.96, 1.04)
	var s: float = rng.randf_range(0.85, 1.15)
	# Only a small turn: the blades in the mesh already lean towards the back.
	# The whole tuft grows with `tall` (a short blade is also a short one lying down, not a long flat one).
	var basis: Basis = Basis(Vector3.UP, rng.randf_range(-0.35, 0.35)).scaled(Vector3(s * tall, tall, s * tall))
	var custom: Color = Color(flare.x, flare.y, rng.randf(), rng.randf_range(0.75, 1.15))
	return [Transform3D(basis, Vector3(p.x, y, p.y)), shade, custom]


static func _add_field(parent: Node3D, node_name: String, mesh: Mesh, tufts: Array, ground: Color,
		mats: Array[ShaderMaterial]) -> void:
	if tufts.is_empty():
		return
	# In a random order (always the same one), so drawing only the first part of them (set_share) thins the
	# field evenly instead of cutting a piece out of it.
	var order: RandomNumberGenerator = RandomNumberGenerator.new()
	order.seed = 29
	for i: int in range(tufts.size() - 1, 0, -1):
		var j: int = order.randi_range(0, i)
		var swap: Variant = tufts[i]
		tufts[i] = tufts[j]
		tufts[j] = swap
	var mm: MultiMesh = MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	mm.use_custom_data = true
	mm.mesh = mesh
	mm.instance_count = tufts.size()
	# The shader reads the instance colour as it is, so hand it over already linear.
	var base: Color = ground.srgb_to_linear()
	for i: int in range(tufts.size()):
		var t: Array = tufts[i]
		mm.set_instance_transform(i, t[0])
		var m: Color = t[1]
		var c: Color = Color(base.r * m.r, base.g * m.g, base.b * m.b, 1.0)
		mm.set_instance_color(i, c)
		mm.set_instance_custom_data(i, t[2])
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = GRASS_SHADER
	mat.set_shader_parameter("wind_noise", _wind_noise())
	mats.append(mat)
	var node: MultiMeshInstance3D = MultiMeshInstance3D.new()
	node.name = node_name
	node.multimesh = mm
	node.material_override = mat
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(node)


## Draws only `share` (0..1) of the tufts of every grass field under `parent`: the low graphics quality.
static func set_share(parent: Node3D, share: float) -> void:
	for child: Node in parent.get_children():
		if child is MultiMeshInstance3D and str(child.name).begins_with("Grass"):
			var mm: MultiMesh = (child as MultiMeshInstance3D).multimesh
			mm.visible_instance_count = -1 if share >= 0.999 else int(float(mm.instance_count) * clampf(share, 0.0, 1.0))


# --- characters in the grass ---------------------------------------------------------------

## Most things the grass parts around at once (the shader's `movers` array is this long).
const MAX_MOVERS: int = 24

## Hands the grass the spots it parts around: each Vector4 is x, y, z and how strongly (0..1).
static func set_movers(mats: Array[ShaderMaterial], movers: PackedVector4Array) -> void:
	var count: int = mini(movers.size(), MAX_MOVERS)
	var padded: PackedVector4Array = movers.slice(0, count)
	padded.resize(MAX_MOVERS)
	for mat: ShaderMaterial in mats:
		mat.set_shader_parameter("movers", padded)
		mat.set_shader_parameter("mover_count", count)


# --- the tuft mesh -------------------------------------------------------------------------

## One tuft: `blades` curved, tapered blades growing from a small patch and leaning along the wind. Each blade is a quadratic Bezier from
## the root up and out to the tip, `segments` quads high with a single point at the tip.
## UV.x runs across the blade (0..1), UV.y from the root (0) to the tip (1); UV2 is the blade's root (local
## x, z), which the shader bends the blade around. Normals are rounded across the blade (the edges turn away),
## so a flat strip shades like a slightly folded leaf.
static func _tuft_mesh(rng: RandomNumberGenerator, blades: int, segments: int) -> ArrayMesh:
	var st: SurfaceTool = SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i: int in range(blades):
		var yaw: float = LEAN_DIR.angle() + rng.randf_range(-BLADE_SPREAD, BLADE_SPREAD)
		if rng.randf() < STRAY_BLADES:
			yaw = rng.randf_range(0.0, TAU)
		var out: Vector3 = Vector3(cos(yaw), 0.0, sin(yaw))
		# The blade's flat side faces mostly along `out`, twisted a little so they do not all look alike.
		var twist: float = rng.randf_range(-0.5, 0.5)
		var side: Vector3 = Vector3(-out.z, 0.0, out.x).rotated(Vector3.UP, twist)
		var h: float = BLADE_HEIGHT * rng.randf_range(0.65, 1.15)
		var lean: float = h * BLADE_LEAN * rng.randf_range(0.6, 1.25)
		var half: float = BLADE_WIDTH * 0.5 * rng.randf_range(0.8, 1.2)
		var spot: float = rng.randf_range(0.0, TAU)
		var root: Vector3 = Vector3(cos(spot), 0.0, sin(spot)) * TUFT_RADIUS * sqrt(rng.randf())
		var p1: Vector3 = root + out * lean * 0.15 + Vector3.UP * h * 0.65
		var p2: Vector3 = root + out * lean + Vector3.UP * h * (1.0 - 0.35 * BLADE_LEAN)
		var rows: Array = []  # per row: [left, right, uv_y, normal left, normal right]
		for k: int in range(segments + 1):
			var t: float = float(k) / float(segments)
			var pos: Vector3 = root * (1.0 - t) * (1.0 - t) + p1 * 2.0 * (1.0 - t) * t + p2 * t * t
			var tangent: Vector3 = ((p1 - root) * (1.0 - t) + (p2 - p1) * t).normalized()
			var face: Vector3 = side.cross(tangent).normalized()
			if face.y < 0.0:
				face = -face
			# Full width most of the way up, then a short rounded point: a cartoon blade, not a needle.
			var w: float = half * (1.0 - pow(t, 2.6))
			rows.append([pos - side * w, pos + side * w, t,
				(face - side * 0.55).normalized(), (face + side * 0.55).normalized()])
		var r2: Vector2 = Vector2(root.x, root.z)
		for k: int in range(segments):
			var a: Array = rows[k]
			var b: Array = rows[k + 1]
			if k == segments - 1:
				# The tip: one triangle up to the point.
				var tip_n: Vector3 = ((b[3] as Vector3) + (b[4] as Vector3)).normalized()
				_vert(st, a[0], a[3], Vector2(0.0, a[2]), r2)
				_vert(st, a[1], a[4], Vector2(1.0, a[2]), r2)
				_vert(st, ((b[0] as Vector3) + (b[1] as Vector3)) * 0.5, tip_n, Vector2(0.5, 1.0), r2)
			else:
				_vert(st, a[0], a[3], Vector2(0.0, a[2]), r2)
				_vert(st, a[1], a[4], Vector2(1.0, a[2]), r2)
				_vert(st, b[0], b[3], Vector2(0.0, b[2]), r2)
				_vert(st, a[1], a[4], Vector2(1.0, a[2]), r2)
				_vert(st, b[1], b[4], Vector2(1.0, b[2]), r2)
				_vert(st, b[0], b[3], Vector2(0.0, b[2]), r2)
	# Shared corners become one vertex: the grass vertex shader (wind, characters) then runs about half as often.
	st.index()
	return st.commit()


static func _vert(st: SurfaceTool, pos: Vector3, n: Vector3, uv: Vector2, root: Vector2) -> void:
	st.set_normal(n)
	st.set_uv(uv)
	st.set_uv2(root)
	st.add_vertex(pos)


## The texture the wind is read from: seamless Perlin FBM.
static func _wind_noise() -> NoiseTexture2D:
	var noise: FastNoiseLite = FastNoiseLite.new()
	noise.seed = 5
	noise.noise_type = FastNoiseLite.TYPE_PERLIN
	noise.fractal_type = FastNoiseLite.FRACTAL_FBM
	noise.fractal_octaves = 3
	noise.fractal_gain = 0.5
	noise.fractal_lacunarity = 1.5
	noise.frequency = 0.012
	var tex: NoiseTexture2D = NoiseTexture2D.new()
	tex.width = 256
	tex.height = 256
	tex.seamless = true
	tex.noise = noise
	return tex
