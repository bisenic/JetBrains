extends Node3D
## Linter's ground slam (`Σ`, geometry `cone`, effect `quake`). Over the real cone (`rangeM`, `coneDeg`) in front of
## him: a shockwave sweeps the ground, jagged fissures tear outward from his feet, glowing for a moment, a wave of
## big rock spikes bursts out of the ground and drops back, and the picture shakes. What stays is the broken ground (the fissures and loose stones) for `crackMs` (effect
## param); then the fissures close back towards him and the stones sink.
## The server dealt the damage when he struck. The broken ground stays where he struck, it does not follow him, and
## it outlives the server's short picture of the cone: WorldView calls `release` and this removes itself.

const SlashView: GDScript = preload("res://scripts/slash_view.gd")
const QUAKE_SHADER: Shader = preload("res://shaders/quake.gdshader")
## The break runs from his feet to the far end in this long.
const WAVE_S: float = 0.16
const SPIKE_RISE_S: float = 0.09
const SPIKE_HOLD_S: float = 0.7
const SPIKE_SINK_S: float = 0.3
const GLOW_S: float = 0.45
## The last part of the life: the ground closes.
const HEAL_S: float = 0.6
const GRAVITY: float = 14.0
## Spike clusters per row, from the nearest row to the farthest, and where the rows are (share of the range).
const ROWS: Array[int] = [2, 3, 4, 5]
const ROW_AT: Array[float] = [0.22, 0.45, 0.68, 0.92]
const STONES: int = 26
const CLODS: int = 34
## The picture shakes this long, by up to this much (m at the arena floor, roughly).
const SHAKE_S: float = 0.3
const SHAKE_M: float = 0.16
const SHOCK_S: float = 0.22
const CRACK_STEP_M: float = 0.28
const CRACK_WIDTH_M: float = 0.2
const STONE: Array[Color] = [Color("#6f6a61"), Color("#5c5850"), Color("#807a70")]
const EARTH: Array[Color] = [Color("#5b4630"), Color("#6b5238"), Color("#4a3826")]
const CRACK_RIM: Color = Color("#3d2e1f")
const CRACK_CORE: Color = Color("#0d0907")

static var _prism: ArrayMesh
static var _stone_mats: Array[StandardMaterial3D] = []

var _range: float = 5.0
var _half: float = 0.44
var _life: float = 4.0
var _age: float = 0.0
var _placed: bool = false
var _rim_mat: ShaderMaterial
var _core_mat: ShaderMaterial
var _spikes: Array[Node3D] = []
var _spike_at: Array[float] = []
var _stones: Array[Node3D] = []
var _stone_at: Array[float] = []
var _stone_size: Array[float] = []
var _clods: Array[MeshInstance3D] = []
var _clod_vel: Array[Vector3] = []
var _clod_at: Array[float] = []
var _dust: Array[MeshInstance3D] = []
var _dust_at: Array[float] = []
var _shock: MeshInstance3D
var _shock_mat: StandardMaterial3D
var _shaking: bool = false


func setup(color: Color, geometry: Dictionary) -> void:
	_range = float(geometry.get("rangeM", 5.0))
	_half = deg_to_rad(float(geometry.get("coneDeg", 50.0))) * 0.5
	_life = maxf(float(geometry.get("crackMs", 4000.0)) / 1000.0, WAVE_S + SPIKE_RISE_S + SPIKE_HOLD_S + SPIKE_SINK_S + HEAL_S)
	visible = false
	var rng: RandomNumberGenerator = RandomNumberGenerator.new()
	rng.randomize()
	_build_shock(color)
	_build_cracks(rng, color)
	_build_spikes(rng)
	_build_stones(rng)
	_build_clods(rng)


## `origin` = the fighter's rendered position (feet), `angle` = the aim direction (atan2(z, x)). Only the first
## call counts: the ground breaks where he stood.
func update_slash(origin: Vector3, angle: float, _delta: float) -> void:
	if _placed:
		return
	_placed = true
	position = Vector3(origin.x, 0.0, origin.z)
	rotation.y = -angle
	visible = true


## The server's picture of the cone is over. The broken ground stays until its own time is up.
func release() -> void:
	pass


func _process(delta: float) -> void:
	if not _placed:
		return
	_age += delta
	_shake()
	if _age >= _life:
		queue_free()
		return
	# The shockwave: a bright fan that sweeps out over the cone and is gone.
	var swept: float = clampf(_age / SHOCK_S, 0.0, 1.0)
	_shock.visible = swept < 1.0
	_shock.scale = Vector3.ONE * lerpf(0.15, 1.0, 1.0 - pow(1.0 - swept, 2.0))
	_shock_mat.albedo_color.a = 0.75 * (1.0 - swept)
	var heal: float = clampf((_age - (_life - HEAL_S)) / HEAL_S, 0.0, 1.0)
	# Fissures tear outward, then close back towards the fighter.
	var reveal: float = minf(_age / WAVE_S, 1.0 - heal)
	var glow: float = clampf(1.0 - _age / GLOW_S, 0.0, 1.0)
	_rim_mat.set_shader_parameter("reveal", reveal)
	_core_mat.set_shader_parameter("reveal", reveal)
	_core_mat.set_shader_parameter("glow", glow * glow * 1.3)

	for i: int in range(_spikes.size()):
		var t: float = _age - _spike_at[i]
		var spike: Node3D = _spikes[i]
		var s: float = 0.0
		if t >= 0.0 and t < SPIKE_RISE_S:
			# Bursts out past its height and settles.
			var up: float = t / SPIKE_RISE_S
			s = 1.2 * (1.0 - pow(1.0 - up, 3.0))
		elif t >= SPIKE_RISE_S and t < SPIKE_RISE_S + SPIKE_HOLD_S:
			s = lerpf(1.2, 1.0, minf((t - SPIKE_RISE_S) / 0.08, 1.0))
		elif t >= SPIKE_RISE_S + SPIKE_HOLD_S:
			var down: float = (t - SPIKE_RISE_S - SPIKE_HOLD_S) / SPIKE_SINK_S
			s = 1.0 - clampf(down, 0.0, 1.0) * clampf(down, 0.0, 1.0)
		spike.visible = s > 0.01
		spike.scale = Vector3(lerpf(0.7, 1.0, minf(s, 1.0)), maxf(s, 0.01), lerpf(0.7, 1.0, minf(s, 1.0)))

	for i: int in range(_stones.size()):
		var t: float = _age - _stone_at[i]
		var stone: Node3D = _stones[i]
		if t < 0.0:
			continue
		stone.visible = true
		# Tossed up by the break, lands and lies there; the ground swallows it when it closes.
		var hop: float = clampf(t / 0.3, 0.0, 1.0)
		var far: float = Vector2(stone.position.x, stone.position.z).length() / _range
		var gone: float = clampf((heal - (1.0 - far) * 0.6) / 0.4, 0.0, 1.0)
		stone.position.y = _stone_size[i] * 0.3 + sin(hop * PI) * 0.45
		stone.scale = Vector3.ONE * _stone_size[i] * minf(t / 0.06, 1.0) * (1.0 - gone)
		if hop < 1.0:
			stone.rotation += Vector3(9.0, 4.0, 6.0) * delta

	for i: int in range(_clods.size()):
		var clod: MeshInstance3D = _clods[i]
		if _age < _clod_at[i] or clod.position.y < -0.2:
			continue
		clod.visible = true
		var v: Vector3 = _clod_vel[i]
		v.y -= GRAVITY * delta
		_clod_vel[i] = v
		clod.position += v * delta
		clod.rotation += Vector3(8.0, 5.0, 3.0) * delta

	for i: int in range(_dust.size()):
		var t: float = (_age - _dust_at[i]) / 0.7
		var puff: MeshInstance3D = _dust[i]
		puff.visible = t >= 0.0 and t < 1.0
		if not puff.visible:
			continue
		var grown: float = 1.0 - pow(1.0 - t, 3.0)
		puff.scale = Vector3.ONE * lerpf(0.25, 1.0, grown)
		puff.position.y = 0.2 + grown * 0.5
		(puff.material_override as StandardMaterial3D).albedo_color.a = 0.55 * (1.0 - t)


## Shakes the picture for a moment by sliding the camera's frame (its position is main.gd's business).
func _shake() -> void:
	var camera: Camera3D = get_viewport().get_camera_3d() if is_inside_tree() else null
	if camera == null:
		return
	if _age < SHAKE_S:
		var left: float = 1.0 - _age / SHAKE_S
		_shaking = true
		camera.h_offset = randf_range(-1.0, 1.0) * SHAKE_M * left
		camera.v_offset = randf_range(-1.0, 1.0) * SHAKE_M * left
	elif _shaking:
		_shaking = false
		camera.h_offset = 0.0
		camera.v_offset = 0.0


func _exit_tree() -> void:
	if _shaking and get_viewport() != null and get_viewport().get_camera_3d() != null:
		get_viewport().get_camera_3d().h_offset = 0.0
		get_viewport().get_camera_3d().v_offset = 0.0


func _build_shock(color: Color) -> void:
	_shock_mat = StandardMaterial3D.new()
	_shock_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_shock_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_shock_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	_shock_mat.albedo_color = Color(color.lerp(Color.WHITE, 0.6), 0.75)
	# The sweep over the real cone must always show: drawn over the grass (and anything else in the way).
	_shock_mat.no_depth_test = true
	_shock_mat.render_priority = 3
	_shock = MeshInstance3D.new()
	_shock.mesh = SlashView.call("_sector", _range * 0.55, _range, _half)
	_shock.material_override = _shock_mat
	_shock.position.y = 0.07
	_shock.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_shock)


# --- fissures ---------------------------------------------------------------------------------

## Five main fissures fan out from the fighter's feet to the far end, zigzagging and throwing off side branches.
## Drawn twice: a wider strip of torn earth, and the black depth inside it.
func _build_cracks(rng: RandomNumberGenerator, color: Color) -> void:
	var lines: Array = []
	for side: float in [-0.82, -0.42, 0.0, 0.42, 0.82]:
		var heading: float = side * _half + rng.randf_range(-0.05, 0.05)
		var reach: float = _range * (0.98 if side == 0.0 else 0.9)
		_walk(rng, Vector2(0.35, 0.0).rotated(heading), heading, reach - 0.35, CRACK_WIDTH_M, 0, lines)
	_rim_mat = _crack_material(CRACK_RIM, color)
	_core_mat = _crack_material(CRACK_CORE, color)
	_add_strip(_strip(lines, 1.8), _rim_mat, 0.03)
	_add_strip(_strip(lines, 1.0), _core_mat, 0.05)


## One fissure as a list of [point, width]: it wanders around `heading`, never leaves the cone, thins to a tip.
func _walk(rng: RandomNumberGenerator, start: Vector2, heading: float, length: float, width: float, depth: int, lines: Array) -> void:
	var line: Array = []
	var p: Vector2 = start
	var a: float = heading
	var done: float = 0.0
	while done < length:
		var w: float = width * (1.0 - 0.8 * done / length)
		line.append([p, w])
		a = lerp_angle(a + rng.randf_range(-0.9, 0.9), heading, 0.45)
		var step: float = CRACK_STEP_M * rng.randf_range(0.7, 1.3)
		var q: Vector2 = p + Vector2(cos(a), sin(a)) * step
		if absf(q.angle()) > _half:
			# About to leave the cone sideways: a main fissure turns back in, a branch ends there.
			if depth > 0:
				break
			a = heading - signf(q.angle()) * 0.3
			q = p + Vector2(cos(a), sin(a)) * step
		if q.length() > _range or q.x <= 0.0:
			break
		if depth < 2 and done > 0.3 and rng.randf() < (0.5 if depth == 0 else 0.25):
			var turn: float = rng.randf_range(0.55, 1.1) * (1.0 if rng.randf() < 0.5 else -1.0)
			_walk(rng, p, a + turn, (length - done) * rng.randf_range(0.2, 0.42), w * 0.6, depth + 1, lines)
		p = q
		done += step
	line.append([p, 0.0])
	if line.size() >= 2:
		lines.append(line)


## All the fissures as one flat mesh, each `widen` times its width. UV.x = distance from the fighter / range.
func _strip(lines: Array, widen: float) -> ArrayMesh:
	var verts: PackedVector3Array = PackedVector3Array()
	var normals: PackedVector3Array = PackedVector3Array()
	var uvs: PackedVector2Array = PackedVector2Array()
	var indices: PackedInt32Array = PackedInt32Array()
	for line: Array in lines:
		var base: int = verts.size()
		for i: int in range(line.size()):
			var p: Vector2 = line[i][0]
			var before: Vector2 = line[maxi(i - 1, 0)][0]
			var after: Vector2 = line[mini(i + 1, line.size() - 1)][0]
			var across: Vector2 = (after - before).normalized().orthogonal() * float(line[i][1]) * widen * 0.5
			for edge: Vector2 in [p - across, p + across]:
				verts.append(Vector3(edge.x, 0.0, edge.y))
				normals.append(Vector3.UP)
				uvs.append(Vector2(p.length() / _range, 0.0))
		for i: int in range(line.size() - 1):
			var b: int = base + i * 2
			indices.append_array(PackedInt32Array([b, b + 1, b + 3, b, b + 3, b + 2]))
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_TEX_UV] = uvs
	arrays[Mesh.ARRAY_INDEX] = indices
	var mesh: ArrayMesh = ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return mesh


func _crack_material(base: Color, owner_color: Color) -> ShaderMaterial:
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = QUAKE_SHADER
	mat.set_shader_parameter("color", base)
	mat.set_shader_parameter("glow_color", owner_color.lerp(Color(1.0, 0.6, 0.2), 0.6))
	mat.set_shader_parameter("reveal", 0.0)
	return mat


func _add_strip(mesh: ArrayMesh, mat: ShaderMaterial, y: float) -> void:
	var node: MeshInstance3D = MeshInstance3D.new()
	node.mesh = mesh
	node.material_override = mat
	node.position.y = y
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(node)


# --- rock ---------------------------------------------------------------------------------------

## Rows of spike clusters across the cone. Each cluster leans away from the fighter, like the ground was shoved.
func _build_spikes(rng: RandomNumberGenerator) -> void:
	for row: int in range(ROWS.size()):
		var d: float = ROW_AT[row] * _range
		for k: int in range(ROWS[row]):
			var spread: float = 0.0 if ROWS[row] == 1 else lerpf(-0.8, 0.8, float(k) / float(ROWS[row] - 1))
			var a: float = spread * _half + rng.randf_range(-0.06, 0.06)
			var at: Vector2 = Vector2(cos(a), sin(a)) * (d + rng.randf_range(-0.2, 0.2))
			var cluster: Node3D = Node3D.new()
			cluster.position = Vector3(at.x, 0.0, at.y)
			cluster.rotation.y = -a  # local +x points away from the fighter
			cluster.visible = false
			# The tallest spikes stand in the middle of the slam.
			var tall: float = lerpf(1.1, 2.1, sin(ROW_AT[row] * PI)) * rng.randf_range(0.85, 1.15)
			for n: int in range(3):
				var h: float = tall * [1.0, 0.62, 0.4][n]
				var spike: MeshInstance3D = _rock(n + k + row)
				spike.scale = Vector3(h * 0.42, h, h * 0.42)
				spike.position = Vector3(0.0, -0.05, 0.0) if n == 0 else Vector3(rng.randf_range(-0.3, 0.3), -0.05, [0.0, -0.38, 0.38][n])
				spike.rotation = Vector3(rng.randf_range(-0.25, 0.25) + [0.0, -0.3, 0.3][n], rng.randf() * TAU, -rng.randf_range(0.3, 0.55))
				spike.rotation_order = EULER_ORDER_ZXY
				cluster.add_child(spike)
			add_child(cluster)
			_spikes.append(cluster)
			_spike_at.append(WAVE_S * at.length() / _range)
			# A puff of dust where it breaks through.
			var puff: MeshInstance3D = _puff(rng)
			puff.position = Vector3(at.x, 0.2, at.y)
			add_child(puff)
			_dust.append(puff)
			_dust_at.append(WAVE_S * at.length() / _range)


## Loose stones the break leaves lying around.
func _build_stones(rng: RandomNumberGenerator) -> void:
	for i: int in range(STONES):
		var a: float = rng.randf_range(-_half, _half) * 0.9
		var d: float = lerpf(0.15, 0.97, (float(i) + rng.randf()) / float(STONES)) * _range
		var stone: MeshInstance3D = _rock(i)
		stone.position = Vector3(cos(a) * d, 0.0, sin(a) * d)
		stone.rotation = Vector3(rng.randf() * TAU, rng.randf() * TAU, rng.randf() * TAU)
		stone.scale = Vector3.ZERO
		stone.visible = false
		add_child(stone)
		_stones.append(stone)
		_stone_at.append(WAVE_S * d / _range + rng.randf_range(0.0, 0.05))
		_stone_size.append(rng.randf_range(0.2, 0.45))


## Small bits of earth thrown into the air.
func _build_clods(rng: RandomNumberGenerator) -> void:
	for i: int in range(CLODS):
		var a: float = rng.randf_range(-_half, _half)
		var d: float = rng.randf_range(0.15, 1.0) * _range
		var box: BoxMesh = BoxMesh.new()
		box.size = Vector3.ONE * rng.randf_range(0.09, 0.2)
		var mat: StandardMaterial3D = StandardMaterial3D.new()
		mat.albedo_color = EARTH[i % EARTH.size()]
		mat.roughness = 1.0
		var clod: MeshInstance3D = MeshInstance3D.new()
		clod.mesh = box
		clod.material_override = mat
		clod.position = Vector3(cos(a) * d, 0.05, sin(a) * d)
		clod.visible = false
		add_child(clod)
		_clods.append(clod)
		_clod_vel.append(Vector3(cos(a) * rng.randf_range(0.5, 2.5), rng.randf_range(5.0, 9.0), sin(a) * rng.randf_range(0.5, 2.5)))
		_clod_at.append(WAVE_S * d / _range)


func _puff(rng: RandomNumberGenerator) -> MeshInstance3D:
	var sphere: SphereMesh = SphereMesh.new()
	sphere.radius = rng.randf_range(0.55, 0.8)
	sphere.height = sphere.radius * 1.6
	sphere.radial_segments = 10
	sphere.rings = 5
	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.albedo_color = Color(0.72, 0.66, 0.55, 0.6)
	mat.roughness = 1.0
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	var puff: MeshInstance3D = MeshInstance3D.new()
	puff.mesh = sphere
	puff.material_override = mat
	puff.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	puff.visible = false
	return puff


## A piece of rock: the shared faceted prism (1 m tall, 1 m across at the foot) in one of the stone colours.
static func _rock(variant: int) -> MeshInstance3D:
	if _prism == null:
		_prism = _build_prism()
		for c: Color in STONE:
			var mat: StandardMaterial3D = StandardMaterial3D.new()
			mat.albedo_color = c
			mat.roughness = 0.95
			_stone_mats.append(mat)
	var node: MeshInstance3D = MeshInstance3D.new()
	node.mesh = _prism
	node.material_override = _stone_mats[variant % _stone_mats.size()]
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	return node


## A five-sided rock shard with flat faces: wide foot at y = 0, narrower shoulder, an off-centre point at y = 1.
static func _build_prism() -> ArrayMesh:
	var sides: int = 5
	var foot: Array[Vector3] = []
	var shoulder: Array[Vector3] = []
	for i: int in range(sides):
		var a: float = TAU * float(i) / float(sides)
		var wobble: float = 1.0 + 0.18 * sin(float(i) * 2.3)
		foot.append(Vector3(cos(a) * 0.5 * wobble, 0.0, sin(a) * 0.5 * wobble))
		shoulder.append(Vector3(cos(a) * 0.3 * wobble, 0.72 + 0.08 * cos(float(i) * 1.7), sin(a) * 0.3 * wobble))
	var tip: Vector3 = Vector3(0.1, 1.0, -0.06)
	var st: SurfaceTool = SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i: int in range(sides):
		var j: int = (i + 1) % sides
		for v: Vector3 in [foot[i], shoulder[j], shoulder[i], foot[i], foot[j], shoulder[j], shoulder[i], shoulder[j], tip, foot[j], foot[i], Vector3.ZERO]:
			st.add_vertex(v)
	st.generate_normals()
	return st.commit()
