extends SceneTree
## Generates the leaf textures every tree crown wears (shaders/wind_foliage.gdshader, see arena.gd):
##   assets/models/terrain/tree/textures/leaves_albedo.png   leaf colour detail (a multiplier, ~0.5 = no change)
##   assets/models/terrain/tree/textures/leaves_normal.png   bumps of the overlapping leaves (normal map)
## Both SIZE x SIZE and seamless. The shader maps them from above and the sides by world position, so the
## models' own UVs (a palette) do not matter.
##
##   godot --headless --path apps/screen -s tests/leaf_textures.gd
##
## Hundreds of pointed leaves are laid on top of each other in random directions; each one is a small dome
## (higher in the middle, lower at its edges) with a midrib, a little lighter or darker than the next. Where
## no leaf lies, the texture is dark: a gap into the crown.

const OUT_DIR: String = "../../assets/models/terrain/tree/textures"
const SIZE: int = 512
const LEAVES: int = 900
## Leaf length (half, px) and width (as a share of the length).
const LEAF_HALF_LEN: Vector2 = Vector2(16.0, 30.0)
const LEAF_WIDTH: Vector2 = Vector2(0.38, 0.55)
## How strong the bumps are in the normal map.
const BUMP: float = 3.0
const SEED: int = 7

var _height: PackedFloat32Array
var _shade: PackedFloat32Array
var _warm: PackedFloat32Array


func _initialize() -> void:
	var rng: RandomNumberGenerator = RandomNumberGenerator.new()
	rng.seed = SEED
	var n: int = SIZE * SIZE
	_height = PackedFloat32Array()
	_height.resize(n)
	_height.fill(-1.0)
	_shade = PackedFloat32Array()
	_shade.resize(n)
	_warm = PackedFloat32Array()
	_warm.resize(n)
	# Leaves laid later lie higher: painter's order with a rising base height.
	for i: int in range(LEAVES):
		_leaf(rng, float(i) / float(LEAVES))
	var albedo: Image = Image.create(SIZE, SIZE, false, Image.FORMAT_RGB8)
	var normal: Image = Image.create(SIZE, SIZE, false, Image.FORMAT_RGB8)
	for y: int in range(SIZE):
		for x: int in range(SIZE):
			var i: int = y * SIZE + x
			var c: Color
			if _height[i] < 0.0:
				# A gap between the leaves: shadow deep in the crown.
				c = Color(0.16, 0.2, 0.17)
			else:
				var s: float = _shade[i]
				c = Color(0.5 * s, 0.52 * s, 0.46 * s).lerp(Color(0.62 * s, 0.6 * s, 0.32 * s), _warm[i])
			albedo.set_pixel(x, y, c)
			var dx: float = _h(x + 1, y) - _h(x - 1, y)
			var dy: float = _h(x, y + 1) - _h(x, y - 1)
			var nrm: Vector3 = Vector3(-dx * BUMP, -dy * BUMP, 1.0).normalized()
			normal.set_pixel(x, y, Color(nrm.x * 0.5 + 0.5, nrm.y * 0.5 + 0.5, nrm.z * 0.5 + 0.5))
	var dir: String = ProjectSettings.globalize_path("res://").path_join(OUT_DIR).simplify_path()
	DirAccess.make_dir_recursive_absolute(dir)
	print("[leaf_textures] albedo: %s" % error_string(albedo.save_png(dir.path_join("leaves_albedo.png"))))
	print("[leaf_textures] normal: %s" % error_string(normal.save_png(dir.path_join("leaves_normal.png"))))
	quit()


## Height at a pixel, wrapping around (the texture tiles); a gap counts as low.
func _h(x: int, y: int) -> float:
	var h: float = _height[posmod(y, SIZE) * SIZE + posmod(x, SIZE)]
	return h if h >= 0.0 else -0.15


## One pointed leaf at a random spot and angle: a dome along its length, a faint groove down the middle.
func _leaf(rng: RandomNumberGenerator, base: float) -> void:
	var cx: int = rng.randi_range(0, SIZE - 1)
	var cy: int = rng.randi_range(0, SIZE - 1)
	var half_len: float = rng.randf_range(LEAF_HALF_LEN.x, LEAF_HALF_LEN.y)
	var half_w: float = half_len * rng.randf_range(LEAF_WIDTH.x, LEAF_WIDTH.y)
	var angle: float = rng.randf() * TAU
	var along: Vector2 = Vector2(cos(angle), sin(angle))
	var across: Vector2 = Vector2(-along.y, along.x)
	var shade: float = rng.randf_range(0.82, 1.18)
	var warm: float = pow(rng.randf(), 3.0)
	var r: int = int(ceil(half_len))
	for oy: int in range(-r, r + 1):
		for ox: int in range(-r, r + 1):
			var d: Vector2 = Vector2(ox, oy)
			var u: float = d.dot(along) / half_len    # -1 stem .. 1 tip
			if absf(u) >= 1.0:
				continue
			var t: float = (u + 1.0) * 0.5
			var w: float = half_w * pow(sin(PI * t), 0.75) * (1.0 - 0.25 * t)
			var v: float = d.dot(across)
			if w <= 0.0 or absf(v) >= w:
				continue
			var vn: float = v / w                       # -1 .. 1 across
			var dome: float = sqrt(1.0 - vn * vn) * (1.0 - u * u * 0.6)
			var groove: float = 0.12 * exp(-vn * vn * 40.0)
			var i: int = posmod(cy + oy, SIZE) * SIZE + posmod(cx + ox, SIZE)
			var h: float = base + 0.08 * (dome - groove)
			if h < _height[i]:
				continue
			_height[i] = h
			# Edges and the groove a little darker, the tip catches more light.
			_shade[i] = shade * (0.78 + 0.22 * dome) * (1.0 - groove) * (0.92 + 0.12 * t)
			_warm[i] = warm
