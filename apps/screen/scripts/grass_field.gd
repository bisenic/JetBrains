extends RefCounted
## Cartoon grass for the arena: short tufts over the whole meadow and the ground around it, thicker in some
## places and thinner in others, drawn as two MultiMeshes with shaders/grass.gdshader (wind waves from a
## scrolling noise, lighter tips). Decoration only: the tufts are low enough to never hide a fighter, cast no
## shadow, and keep off the ponds, the rocks and the sand.

const GRASS_SHADER: Shader = preload("res://shaders/grass.gdshader")

const BLADES: int = 5
const BLADE_HEIGHT: float = 0.36
const BLADE_WIDTH: float = 0.17
## How far the tip of a blade leans away from the middle of its tuft (m): the camera looks almost straight
## down, so a blade standing upright would hardly show.
const BLADE_LEAN: float = 0.26
## Tufts per square metre where the grass is thickest, and how much thinner the thinnest places are (0..1).
const MEADOW_PER_M2: float = 13.0
const OUTSIDE_PER_M2: float = 7.0
const THIN_SPOTS: float = 0.45

## Adds the grass to `parent`. `water` and `obstacles` are the arena shapes from the data ("everything within
## radiusM of a point or a line"); `outside_m` is how far past the edge the grass goes, `outside_y` how high the
## ground is there, `on_plateau(x, z)` whether a spot outside the arena is on the raised ground.
static func build(parent: Node3D, half_w: float, half_d: float, outside_m: float, outside_y: float, water: Array,
		obstacles: Array, meadow: Color, outside: Color, rng: RandomNumberGenerator, on_plateau: Callable) -> void:
	var mesh: ArrayMesh = _tuft_mesh(rng)
	var noise: FastNoiseLite = FastNoiseLite.new()
	noise.seed = 11
	noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	noise.frequency = 0.11
	var keep_out: Array = []
	for o: Variant in water:
		if o is Dictionary:
			keep_out.append([o, 0.15])
	for o: Variant in obstacles:
		if o is Dictionary and str((o as Dictionary).get("kind", "rock")) != "tree":
			keep_out.append([o, -0.1])

	var inside: Array[Transform3D] = []
	var around: Array[Transform3D] = []
	var tries: int = int(4.0 * half_w * half_d * MEADOW_PER_M2)
	for i: int in range(tries):
		var p: Vector2 = Vector2(rng.randf_range(-half_w, half_w), rng.randf_range(-half_d, half_d))
		# The last strip in front is sand.
		if p.y < half_d - 1.6 and _grows(noise, p, rng) and not _blocked(p, keep_out):
			inside.append(_tuft_at(p, 0.0, rng))
	var w: float = half_w + outside_m
	var d: float = half_d + outside_m
	tries = int((4.0 * w * d - 4.0 * half_w * half_d) * OUTSIDE_PER_M2)
	for i: int in range(tries):
		var p: Vector2 = Vector2(rng.randf_range(-w, w), rng.randf_range(-d, d))
		# Only on the raised ground: not on the cliff rocks, the beach or the sea.
		if not on_plateau.call(p.x, p.y):
			continue
		if _grows(noise, p, rng):
			around.append(_tuft_at(p, outside_y, rng))
	_add_field(parent, "GrassMeadow", mesh, inside, meadow, rng)
	_add_field(parent, "GrassOutside", mesh, around, outside, rng)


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


static func _tuft_at(p: Vector2, y: float, rng: RandomNumberGenerator) -> Transform3D:
	var s: float = rng.randf_range(0.75, 1.3)
	var basis: Basis = Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(s, s * rng.randf_range(0.8, 1.2), s))
	return Transform3D(basis, Vector3(p.x, y, p.y))


static func _add_field(parent: Node3D, node_name: String, mesh: Mesh, tufts: Array[Transform3D], ground: Color,
		rng: RandomNumberGenerator) -> void:
	if tufts.is_empty():
		return
	var mm: MultiMesh = MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	mm.mesh = mesh
	mm.instance_count = tufts.size()
	# The shader reads the instance colour as it is, so hand it over already linear.
	var base: Color = ground.srgb_to_linear()
	for i: int in range(tufts.size()):
		mm.set_instance_transform(i, tufts[i])
		mm.set_instance_color(i, base * rng.randf_range(0.94, 1.06))
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = GRASS_SHADER
	mat.set_shader_parameter("wind_noise", _wind_noise())
	var node: MultiMeshInstance3D = MultiMeshInstance3D.new()
	node.name = node_name
	node.multimesh = mm
	node.material_override = mat
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(node)


## One tuft: a few tapered blades fanning out from one spot. UV.y runs from the root (0) to the tip (1).
static func _tuft_mesh(rng: RandomNumberGenerator) -> ArrayMesh:
	var st: SurfaceTool = SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	st.set_normal(Vector3.UP)
	for i: int in range(BLADES):
		var yaw: float = TAU * (float(i) + rng.randf_range(-0.3, 0.3)) / float(BLADES)
		var out: Vector3 = Vector3(cos(yaw), 0.0, sin(yaw))
		var side: Vector3 = Vector3(-out.z, 0.0, out.x)
		var h: float = BLADE_HEIGHT * rng.randf_range(0.7, 1.15)
		var lean: float = BLADE_LEAN * rng.randf_range(0.6, 1.2)
		var half: float = BLADE_WIDTH * 0.5 * rng.randf_range(0.85, 1.15)
		var root: Vector3 = out * 0.03
		var mid: Vector3 = root + out * lean * 0.4 + Vector3.UP * h * 0.55
		var tip: Vector3 = root + out * lean + Vector3.UP * h
		var pts: Array = [
			[root - side * half, 0.0], [root + side * half, 0.0],
			[mid - side * half * 0.75, 0.55], [mid + side * half * 0.75, 0.55], [tip, 1.0],
		]
		for k: int in [0, 1, 2, 1, 3, 2, 2, 3, 4]:
			st.set_uv(Vector2(0.5, float(pts[k][1])))
			st.add_vertex(pts[k][0])
	return st.commit()


## The texture the wind is read from: seamless Perlin FBM, as the shader's source recommends.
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
