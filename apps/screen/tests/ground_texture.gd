extends SceneTree
## Generates the texture of the grassy ground under the grass blades (shaders/ground.gdshader, see arena.gd):
##   assets/models/terrain/ground/meadow_detail.png   SIZE x SIZE, seamless; a colour multiplier, 0.5 = no change
##
##   godot --headless --path apps/screen -s tests/ground_texture.gd
##
## Thousands of tiny blades, leaning towards the top of the texture (the back of the arena, like the real
## blades), lighter and darker, yellower and bluer, over a darker bed. From the camera it reads as short
## grass between the tufts instead of a flat green.

const OUT_FILE: String = "../../assets/models/terrain/ground/meadow_detail.png"
const SIZE: int = 512
const STROKES: int = 9000
## Stroke length (px) and width at the root (px).
const STROKE_LEN: Vector2 = Vector2(9.0, 20.0)
const STROKE_WIDTH: Vector2 = Vector2(1.6, 2.8)
## How far a stroke may turn away from straight up (radians).
const SPREAD: float = 0.55
const SEED: int = 3


func _initialize() -> void:
	var rng: RandomNumberGenerator = RandomNumberGenerator.new()
	rng.seed = SEED
	var img: Image = Image.create(SIZE, SIZE, false, Image.FORMAT_RGB8)
	# The bed: a little darker than the ground colour, with a faint mottle.
	var mottle: FastNoiseLite = FastNoiseLite.new()
	mottle.seed = SEED
	mottle.frequency = 0.03
	for y: int in range(SIZE):
		for x: int in range(SIZE):
			# Seamless: blend the noise read at the four wrapped corners.
			var fx: float = float(x) / SIZE
			var fy: float = float(y) / SIZE
			var n: float = lerpf(lerpf(mottle.get_noise_2d(x, y), mottle.get_noise_2d(x - SIZE, y), fx),
				lerpf(mottle.get_noise_2d(x, y - SIZE), mottle.get_noise_2d(x - SIZE, y - SIZE), fx), fy)
			var v: float = 0.36 + 0.05 * n
			img.set_pixel(x, y, Color(v, v * 1.02, v * 0.95))
	for i: int in range(STROKES):
		_stroke(img, rng)
	var path: String = ProjectSettings.globalize_path("res://").path_join(OUT_FILE).simplify_path()
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	print("[ground_texture] %s: %s" % [path.get_file(), error_string(img.save_png(path))])
	quit()


## One tiny blade from its root up towards the top of the texture, tapering to a point, lighter at the tip.
func _stroke(img: Image, rng: RandomNumberGenerator) -> void:
	var root: Vector2 = Vector2(rng.randf() * SIZE, rng.randf() * SIZE)
	var length: float = rng.randf_range(STROKE_LEN.x, STROKE_LEN.y)
	var width: float = rng.randf_range(STROKE_WIDTH.x, STROKE_WIDTH.y)
	var angle: float = -PI * 0.5 + rng.randf_range(-SPREAD, SPREAD)
	var dir: Vector2 = Vector2(cos(angle), sin(angle))
	var bend: float = rng.randf_range(-0.012, 0.012)
	var shade: float = rng.randf_range(0.8, 1.2)
	var warm: float = pow(rng.randf(), 2.5)
	var cool: float = pow(rng.randf(), 3.0) * (1.0 - warm)
	var steps: int = int(length * 2.0)
	for k: int in range(steps):
		var t: float = float(k) / float(steps)
		var along: float = t * length
		var p: Vector2 = root + dir * along + Vector2(-dir.y, dir.x) * bend * along * along
		var w: float = width * (1.0 - t) * 0.5
		# Dark at the root, light at the tip.
		var v: float = lerpf(0.34, 0.66, pow(t, 0.8)) * shade
		var c: Color = Color(v * 0.96, v, v * 0.9)
		c = c.lerp(Color(v * 1.18, v * 1.08, v * 0.55), warm * 0.8)
		c = c.lerp(Color(v * 0.82, v * 0.98, v * 1.02), cool * 0.8)
		var r: int = int(ceil(w))
		for oy: int in range(-r, r + 1):
			for ox: int in range(-r, r + 1):
				if Vector2(ox, oy).length() > w + 0.35:
					continue
				img.set_pixel(posmod(int(p.x) + ox, SIZE), posmod(int(p.y) + oy, SIZE), c)
