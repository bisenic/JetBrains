class_name AimIndicator
extends Node3D
## The subtle aim indicator. It shows the attack that fires next (the head of the player's loaded queue) at its
## REAL size, from the attack's `geometry` in data/attacks.json (see Config.aim_shape, the mirror of
## `aimShapeOf` in packages/shared/src/attackGeometry.ts):
##   - a faint band exactly as long as the range and as wide as the shot's hit width, with the round cap of
##     the shot's body at the far end;
##   - a thin dashed centre line of the same length;
##   - for a fan or a cone, two edge ticks at the real angle, as long as the range;
##   - a thin, clearer outline around the band (both sides and the round cap).
## Drawn over everything (no depth test), so the grass, a cliff or a fighter never hides where a shot goes.
## Attacks that do not travel (heal, reflect, trap, wall) show nothing.
## Only opacities, dash sizes and the fade time are style, and they come from data/event.json (`aim`).
## Lies flat on the floor; local +x is the aim direction.

const FLOOR_Y: float = 0.03
const CAP_SEGMENTS: int = 12

var _band: MeshInstance3D
var _centre: MeshInstance3D
var _ticks: Array[MeshInstance3D] = []
var _edge: MeshInstance3D
var _edge_mat: StandardMaterial3D
var _band_mat: StandardMaterial3D
var _centre_mat: StandardMaterial3D
var _tick_mat: StandardMaterial3D
var _alpha: float = 0.0        ## 0..1 fade
var _angle: float = 0.0
var _start_m: float = 0.0
## The shape the meshes were built for: Vector3(length, width, cone_half).
var _built: Vector3 = Vector3(-1.0, -1.0, -1.0)
var _opacity: float = 0.12
var _centre_opacity: float = 0.3
var _tick_opacity: float = 0.2
var _edge_opacity: float = 0.75
var _fade_s: float = 0.1


func setup(color: Color, start_m: float) -> void:
	_opacity = Config.aim_num("opacity")
	_centre_opacity = Config.aim_num("centreOpacity")
	_tick_opacity = Config.aim_num("coneTickOpacity")
	_edge_opacity = Config.aim_num("edgeOpacity")
	_fade_s = maxf(0.001, Config.aim_num("fadeMs") / 1000.0)
	_start_m = start_m
	_band_mat = _make_material(color)
	_centre_mat = _make_material(color)
	_tick_mat = _make_material(color)
	_edge_mat = _make_material(color)
	_band = _mesh_node(_band_mat)
	_edge = _mesh_node(_edge_mat)
	_centre = _mesh_node(_centre_mat)
	add_child(_band)
	add_child(_centre)
	add_child(_edge)
	for i: int in range(2):
		var tick: MeshInstance3D = _mesh_node(_tick_mat)
		add_child(tick)
		_ticks.append(tick)
	position.y = FLOOR_Y
	visible = false


func set_color(color: Color) -> void:
	if _band_mat == null:
		return
	for m: StandardMaterial3D in [_band_mat, _centre_mat, _tick_mat, _edge_mat]:
		m.albedo_color = Color(color, m.albedo_color.a)


## Where the line starts: just outside the body (a bigger body starts further out).
func set_start(start_m: float) -> void:
	if not is_equal_approx(start_m, _start_m):
		_start_m = start_m
		_built = Vector3(-1.0, -1.0, -1.0)


## `shape` = Config.aim_shape(next attack): { length, width, cone_half }, or {} for nothing to show.
## `has_aim` false (or an empty shape) = fade out.
func update_aim(has_aim: bool, angle: float, shape: Dictionary, delta: float) -> void:
	var show: bool = has_aim and not shape.is_empty()
	if show:
		_angle = angle
		var wanted: Vector3 = Vector3(float(shape["length"]), float(shape["width"]), float(shape["cone_half"]))
		if not wanted.is_equal_approx(_built):
			_build(wanted)
	_alpha = move_toward(_alpha, 1.0 if show else 0.0, delta / _fade_s)
	visible = _alpha > 0.001
	if not visible:
		return
	# Angles are atan2(z, x); local +x forward, so the yaw is -angle.
	_band.rotation.y = -_angle
	_centre.rotation.y = -_angle
	_edge.rotation.y = -_angle
	_band_mat.albedo_color.a = _opacity * _alpha
	_edge_mat.albedo_color.a = _edge_opacity * _alpha
	_centre_mat.albedo_color.a = _centre_opacity * _alpha
	_tick_mat.albedo_color.a = _tick_opacity * _alpha
	var cone_half: float = _built.z
	_ticks[0].rotation.y = -(_angle - cone_half)
	_ticks[1].rotation.y = -(_angle + cone_half)


## The geometry currently drawn, for tests: { length, width, cone_half, band_end } in metres / radians.
## `band_end` is the far tip of the band including its round cap.
func drawn() -> Dictionary:
	return { "length": _built.x, "width": _built.y, "cone_half": _built.z, "band_end": _band_end }


var _band_end: float = 0.0


func _build(shape: Vector3) -> void:
	_built = shape
	var length: float = shape.x
	var width: float = shape.y
	var cone_half: float = shape.z
	var centre_w: float = Config.aim_num("centreWidthM")
	var dash: float = maxf(0.01, Config.aim_num("dashM"))
	var gap: float = maxf(0.0, Config.aim_num("gapM"))
	var start: float = minf(_start_m, length)

	# Band: the path of the shot's body. A quad to the range, then the half disc of the body at max range.
	var bv: PackedVector3Array = PackedVector3Array()
	var bi: PackedInt32Array = PackedInt32Array()
	_band_end = length
	if width > 0.0:
		var r: float = width * 0.5
		_quad(bv, bi, start, length, width)
		var centre_index: int = bv.size()
		bv.append(Vector3(length, 0.0, 0.0))
		for i: int in range(CAP_SEGMENTS + 1):
			var a: float = -PI * 0.5 + PI * float(i) / float(CAP_SEGMENTS)
			bv.append(Vector3(length + cos(a) * r, 0.0, sin(a) * r))
		for i: int in range(CAP_SEGMENTS):
			bi.append_array(PackedInt32Array([centre_index, centre_index + 1 + i, centre_index + 2 + i]))
		_band_end = length + r
	_set_mesh(_band, bv, bi)

	# Outline of the band: a thin strip along both sides, then round the cap.
	var ev: PackedVector3Array = PackedVector3Array()
	var ei: PackedInt32Array = PackedInt32Array()
	if width > 0.0:
		var r: float = width * 0.5
		var ew: float = Config.aim_num("edgeWidthM")
		for side: float in [-1.0, 1.0]:
			_strip(ev, ei, Vector3(start, 0.0, side * r), Vector3(length, 0.0, side * r), ew)
		for i: int in range(CAP_SEGMENTS):
			var a1: float = -PI * 0.5 + PI * float(i) / float(CAP_SEGMENTS)
			var a2: float = -PI * 0.5 + PI * float(i + 1) / float(CAP_SEGMENTS)
			_strip(ev, ei, Vector3(length + cos(a1) * r, 0.0, sin(a1) * r),
				Vector3(length + cos(a2) * r, 0.0, sin(a2) * r), ew)
	_set_mesh(_edge, ev, ei)

	# Dashed centre line. Dashes are laid from the far end back, so the last dash ends exactly at the range.
	var cv: PackedVector3Array = PackedVector3Array()
	var ci: PackedInt32Array = PackedInt32Array()
	var x2: float = length
	while x2 > start:
		var x1: float = maxf(x2 - dash, start)
		_quad(cv, ci, x1, x2, centre_w)
		x2 = x1 - gap
	_set_mesh(_centre, cv, ci)

	for tick: MeshInstance3D in _ticks:
		var tv: PackedVector3Array = PackedVector3Array()
		var ti: PackedInt32Array = PackedInt32Array()
		if cone_half > 0.0:
			_quad(tv, ti, start, length, centre_w)
		_set_mesh(tick, tv, ti)


static func _make_material(color: Color) -> StandardMaterial3D:
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.albedo_color = Color(color, 0.0)
	m.disable_receive_shadows = true
	# Always on top: grass, cliffs and fighters never hide it.
	m.no_depth_test = true
	m.render_priority = 4
	return m


## A flat strip `width` wide from `a` to `b` (on the floor).
static func _strip(verts: PackedVector3Array, indices: PackedInt32Array, a: Vector3, b: Vector3, width: float) -> void:
	var along: Vector3 = b - a
	if along.length() < 0.0001:
		return
	var across: Vector3 = Vector3(-along.z, 0.0, along.x).normalized() * width * 0.5
	# A little longer at both ends, so neighbouring strips of the cap join without gaps.
	var ext: Vector3 = along.normalized() * width * 0.5
	var base: int = verts.size()
	verts.append(a - ext - across)
	verts.append(b + ext - across)
	verts.append(b + ext + across)
	verts.append(a - ext + across)
	indices.append_array(PackedInt32Array([base, base + 1, base + 2, base, base + 2, base + 3]))


static func _quad(verts: PackedVector3Array, indices: PackedInt32Array, x1: float, x2: float, width: float) -> void:
	var h: float = width * 0.5
	var base: int = verts.size()
	verts.append(Vector3(x1, 0.0, -h))
	verts.append(Vector3(x2, 0.0, -h))
	verts.append(Vector3(x2, 0.0, h))
	verts.append(Vector3(x1, 0.0, h))
	indices.append_array(PackedInt32Array([base, base + 1, base + 2, base, base + 2, base + 3]))


static func _mesh_node(mat: Material) -> MeshInstance3D:
	var node: MeshInstance3D = MeshInstance3D.new()
	node.mesh = ArrayMesh.new()
	node.material_override = mat
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return node


static func _set_mesh(node: MeshInstance3D, verts: PackedVector3Array, indices: PackedInt32Array) -> void:
	var mesh: ArrayMesh = ArrayMesh.new()
	if not verts.is_empty():
		var arrays: Array = []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = verts
		arrays[Mesh.ARRAY_INDEX] = indices
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	node.mesh = mesh
