extends Node3D
## A flying shot in the "nature" style: a real-looking object instead of the neon drawing. Wood, stone, ice,
## leaves and a little animal, lit by the sun and casting shadows like the arena. A small band in the owner's
## colour says whose shot it is. Local +x is the flight direction (WorldView yaws the node); `animate` spins,
## tumbles, wiggles or hops it.
## `has_model(shape)` is false for shapes without a model: WorldView then shows the drawn glyph as before.

## Size of each model (the spinner is scaled). The game camera is far away (~30 m): real-world sizes would be
## a few pixels, so the shots are toy-sized up to roughly the old glyphs (about 0.6-0.9 m across).
const SCALE: Dictionary = {
	"lambda": 1.7, "safe_call": 1.9, "go": 1.6, "amp": 1.5, "shr": 1.8, "ushr": 1.8,
	"tilde": 1.8, "braces": 1.8, "dollar": 1.7, "sigma": 2.6,
}
## WorldView flies shots at this height (PROJECTILE_Y); the critter runs on the ground instead.
const FLY_Y: float = 1.0
## Half the critter's body height before scaling: its feet touch the floor.
const CRITTER_HALF_H: float = 0.155

const MODELS: Array[String] = ["lambda", "safe_call", "go", "amp", "shr", "ushr", "tilde", "braces", "dollar", "sigma"]

const WOOD: Color = Color("#8a5a2e")
const LIGHT_WOOD: Color = Color("#c39a64")
const STONE: Color = Color("#8e8b84")
const DARK_STONE: Color = Color("#4b4945")
const FUR: Color = Color("#7a5230")
const SNAKE: Color = Color("#4f7d2b")
const BELLY: Color = Color("#b9c46a")
const ICE: Color = Color("#d4ecf6")
const ACORN: Color = Color("#8b5e34")
const ACORN_CAP: Color = Color("#5a4026")

var _shape: String = ""
var _age: float = 0.0
var _spinner: Node3D          ## spins / tumbles in place
var _segments: Array[Node3D] = []   ## snake body, head first
var _spark: MeshInstance3D
var _ground_y: float = 0.0     ## the critter's spinner height that puts its feet on the floor
var _scale: float = 1.0


static func has_model(shape: String) -> bool:
	return MODELS.has(shape)


func setup(shape: String, owner_color: Color) -> void:
	_shape = shape
	_spinner = Node3D.new()
	add_child(_spinner)
	_scale = float(SCALE.get(shape, 1.0))
	_spinner.scale = Vector3.ONE * _scale
	match shape:
		"lambda", "safe_call":
			_boomerang(LIGHT_WOOD if shape == "safe_call" else WOOD, owner_color)
		"go":
			_critter(owner_color)
		"amp":
			_bomb(owner_color)
		"shr", "ushr":
			_pebble(1.25 if shape == "ushr" else 1.0, owner_color)
		"tilde":
			_snake(owner_color)
		"braces", "dollar":
			_ice(2 if shape == "dollar" else 1, 1.3 if shape == "dollar" else 1.0, owner_color)
		"sigma":
			_acorn(owner_color)


func animate(delta: float) -> void:
	_age += delta
	match _shape:
		"lambda", "safe_call":
			_spinner.rotation.y = _age * 14.0
		"go":
			# Little hops while it runs.
			_spinner.position.y = _ground_y + absf(sin(_age * 14.0)) * 0.18 * _scale
			_spinner.rotation.z = sin(_age * 14.0) * 0.15
		"amp":
			_spinner.rotation = Vector3(_age * 5.0, 0.0, _age * 7.0)
			if _spark != null:
				_spark.scale = Vector3.ONE * (0.7 + 0.5 * absf(sin(_age * 40.0)))
		"shr", "ushr":
			_spinner.rotation.y = _age * 18.0
		"tilde":
			for i: int in range(_segments.size()):
				var seg: Node3D = _segments[i]
				seg.position.z = sin(_age * 12.0 - float(i) * 0.8) * 0.12 * (0.4 + float(i) * 0.12)
		"braces", "dollar":
			_spinner.rotation.x = _age * 9.0
		"sigma":
			_spinner.rotation = Vector3(_age * 11.0, _age * 7.0, 0.0)


# --- models -------------------------------------------------------------------------------

func _boomerang(wood: Color, owner_color: Color) -> void:
	var mat: StandardMaterial3D = _mat(wood, 0.75)
	for side: float in [-1.0, 1.0]:
		var arm: MeshInstance3D = _box(Vector3(0.5, 0.045, 0.12), mat)
		arm.rotation.y = -side * deg_to_rad(52.0)  # +x turned towards side*z: the arms meet at the band
		arm.position = Vector3(cos(deg_to_rad(52.0)) * 0.2, 0.0, side * sin(deg_to_rad(52.0)) * 0.2)
		_spinner.add_child(arm)
	# A painted band in the owner's colour across the elbow.
	var band: MeshInstance3D = _box(Vector3(0.1, 0.05, 0.13), _mat(owner_color, 0.6))
	band.position.y = 0.005
	_spinner.add_child(band)


func _critter(owner_color: Color) -> void:
	_ground_y = CRITTER_HALF_H * _scale - FLY_Y  # runs on the ground
	_spinner.position.y = _ground_y
	var fur: StandardMaterial3D = _mat(FUR, 0.95)
	var body: MeshInstance3D = _sphere(0.17, fur)
	body.scale = Vector3(1.35, 0.9, 1.0)
	_spinner.add_child(body)
	var head: MeshInstance3D = _sphere(0.11, fur)
	head.position = Vector3(0.22, 0.08, 0.0)
	_spinner.add_child(head)
	for side: float in [-1.0, 1.0]:
		var ear: MeshInstance3D = _sphere(0.04, fur)
		ear.position = Vector3(0.2, 0.18, side * 0.06)
		_spinner.add_child(ear)
		var eye: MeshInstance3D = _sphere(0.022, _mat(Color("#111111"), 0.2))
		eye.position = Vector3(0.31, 0.11, side * 0.045)
		_spinner.add_child(eye)
	var scarf: MeshInstance3D = _torus(0.09, 0.12, _mat(owner_color, 0.7))
	scarf.position = Vector3(0.14, 0.04, 0.0)
	scarf.rotation.z = PI * 0.5
	_spinner.add_child(scarf)


func _bomb(owner_color: Color) -> void:
	var stone: MeshInstance3D = _sphere(0.22, _mat(DARK_STONE, 1.0))
	_spinner.add_child(stone)
	var ring: MeshInstance3D = _torus(0.2, 0.235, _mat(owner_color, 0.7))
	_spinner.add_child(ring)
	var fuse: MeshInstance3D = _cylinder(0.025, 0.14, _mat(Color("#6b4b2a"), 0.9))
	fuse.position.y = 0.27
	_spinner.add_child(fuse)
	# The burning fuse tip: the one small warm light of the style.
	var spark_mat: StandardMaterial3D = StandardMaterial3D.new()
	spark_mat.albedo_color = Color("#ffb347")
	spark_mat.emission_enabled = true
	spark_mat.emission = Color("#ff8a1f")
	spark_mat.emission_energy_multiplier = 1.2
	_spark = _sphere(0.04, spark_mat)
	_spark.position.y = 0.35
	_spinner.add_child(_spark)


func _pebble(size: float, owner_color: Color) -> void:
	var stone: MeshInstance3D = _sphere(0.16 * size, _mat(STONE.darkened(0.1 * (size - 1.0) * 4.0), 0.9))
	stone.scale = Vector3(1.3, 0.45, 1.0)
	_spinner.add_child(stone)
	var mark: MeshInstance3D = _box(Vector3(0.06, 0.02, 0.2) * size, _mat(owner_color, 0.7))
	mark.position.y = 0.07 * size
	_spinner.add_child(mark)


func _snake(owner_color: Color) -> void:
	var skin: StandardMaterial3D = _mat(SNAKE.lerp(owner_color, 0.15), 0.6)
	var belly: StandardMaterial3D = _mat(BELLY, 0.7)
	for i: int in range(9):
		var seg: Node3D = Node3D.new()
		seg.position.x = 0.18 - float(i) * 0.085
		_spinner.add_child(seg)
		var r: float = 0.075 if i == 0 else 0.065 - float(i) * 0.005
		var ball: MeshInstance3D = _sphere(r, skin if i % 3 != 2 else belly)
		if i == 0:
			ball.scale = Vector3(1.4, 0.8, 1.0)
		seg.add_child(ball)
		_segments.append(seg)
	for side: float in [-1.0, 1.0]:
		var eye: MeshInstance3D = _sphere(0.016, _mat(Color("#e8d24a"), 0.3))
		eye.position = Vector3(0.05, 0.035, side * 0.04)
		_segments[0].add_child(eye)


func _ice(count: int, size: float, owner_color: Color) -> void:
	var ice: StandardMaterial3D = _mat(ICE, 0.08)
	ice.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	ice.albedo_color.a = 0.85
	ice.metallic_specular = 0.9
	for i: int in range(count):
		var shard: MeshInstance3D = _cylinder(0.0, 0.42 * size, ice, 0.07 * size)
		shard.rotation.z = -PI * 0.5  # point forward (+x)
		shard.position = Vector3(0.0, 0.0, (float(i) - float(count - 1) * 0.5) * 0.14)
		_spinner.add_child(shard)
	var frost: MeshInstance3D = _sphere(0.035 * size, _mat(owner_color.lerp(Color.WHITE, 0.4), 0.5))
	frost.position.x = -0.2 * size
	_spinner.add_child(frost)


func _acorn(owner_color: Color) -> void:
	var nut: MeshInstance3D = _sphere(0.07, _mat(ACORN, 0.6))
	nut.scale = Vector3(1.0, 1.25, 1.0)
	_spinner.add_child(nut)
	var cap: MeshInstance3D = _sphere(0.06, _mat(ACORN_CAP.lerp(owner_color, 0.2), 1.0))
	cap.scale = Vector3(1.25, 0.6, 1.25)
	cap.position.y = 0.06
	_spinner.add_child(cap)


# --- helpers --------------------------------------------------------------------------------

static func _mat(color: Color, roughness: float) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.albedo_color = color
	m.roughness = roughness
	return m


static func _shadowed(node: MeshInstance3D) -> MeshInstance3D:
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	return node


static func _box(size: Vector3, mat: Material) -> MeshInstance3D:
	var mesh: BoxMesh = BoxMesh.new()
	mesh.size = size
	var n: MeshInstance3D = MeshInstance3D.new()
	n.mesh = mesh
	n.material_override = mat
	return _shadowed(n)


static func _sphere(radius: float, mat: Material) -> MeshInstance3D:
	var mesh: SphereMesh = SphereMesh.new()
	mesh.radius = radius
	mesh.height = radius * 2.0
	mesh.radial_segments = 14
	mesh.rings = 8
	var n: MeshInstance3D = MeshInstance3D.new()
	n.mesh = mesh
	n.material_override = mat
	return _shadowed(n)


## A cylinder (or a cone when `top` is 0) standing on local y.
static func _cylinder(top: float, height: float, mat: Material, bottom: float = -1.0) -> MeshInstance3D:
	var mesh: CylinderMesh = CylinderMesh.new()
	mesh.top_radius = top
	mesh.bottom_radius = top if bottom < 0.0 else bottom
	mesh.height = height
	mesh.radial_segments = 8
	mesh.rings = 1
	var n: MeshInstance3D = MeshInstance3D.new()
	n.mesh = mesh
	n.material_override = mat
	return _shadowed(n)


static func _torus(inner: float, outer: float, mat: Material) -> MeshInstance3D:
	var mesh: TorusMesh = TorusMesh.new()
	mesh.inner_radius = inner
	mesh.outer_radius = outer
	mesh.rings = 20
	mesh.ring_segments = 6
	var n: MeshInstance3D = MeshInstance3D.new()
	n.mesh = mesh
	n.material_override = mat
	return _shadowed(n)
