class_name GlyphMesh
extends RefCounted
## Builds the neon line mesh of a drawn glyph, exactly as drawn.
##
## Input: the wire glyph strokes, `[x0, y0, x1, y1, ...]` uint8 pairs in 0..255, y pointing DOWN
## (same as `decodeGlyph` in packages/shared/src/glyph.ts). Output: an ArrayMesh in the local XY plane,
## centred on the origin, 1 m across, +y up, facing +z. Two surfaces: a coloured glow ribbon and a
## thinner, brighter core. Both are unshaded with HDR colour so the WorldEnvironment glow makes them shine.

const WIDTH: float = 0.09        ## glow ribbon width, metres per 1 m glyph
const CORE_WIDTH: float = 0.035
const GLOW_ENERGY: float = 2.6
const CORE_ENERGY: float = 3.2

static var _materials: Dictionary = {}  ## "rgb|core" -> StandardMaterial3D


## Wire strokes -> arrays of Vector2 in -0.5..0.5, +y up.
static func decode(strokes: Array) -> Array[PackedVector2Array]:
	var out: Array[PackedVector2Array] = []
	for s: Variant in strokes:
		if not s is Array:
			continue
		var values: Array = s
		var pts: PackedVector2Array = PackedVector2Array()
		var i: int = 0
		while i + 1 < values.size():
			var x: float = float(values[i]) / Protocol.GLYPH_QUANT_MAX
			var y: float = float(values[i + 1]) / Protocol.GLYPH_QUANT_MAX
			pts.append(Vector2(x - 0.5, 0.5 - y))
			i += 2
		if pts.size() > 0:
			out.append(pts)
	return out


static func build(strokes: Array, color: Color) -> ArrayMesh:
	var decoded: Array[PackedVector2Array] = decode(strokes)
	var mesh: ArrayMesh = ArrayMesh.new()
	_add_surface(mesh, decoded, WIDTH, 0.0, material(color, false))
	_add_surface(mesh, decoded, CORE_WIDTH, 0.004, material(color, true))
	return mesh


static func material(color: Color, core: bool) -> StandardMaterial3D:
	var key: String = "%s|%s" % [color.to_html(false), core]
	if _materials.has(key):
		return _materials[key]
	var m: StandardMaterial3D = StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	var c: Color = color.lerp(Color.WHITE, 0.65) if core else color
	var energy: float = CORE_ENERGY if core else GLOW_ENERGY
	m.albedo_color = Color(c.r * energy, c.g * energy, c.b * energy, 1.0)
	m.disable_receive_shadows = true
	_materials[key] = m
	return m


static func _add_surface(mesh: ArrayMesh, strokes: Array[PackedVector2Array], width: float, z: float,
		mat: Material) -> void:
	var verts: PackedVector3Array = PackedVector3Array()
	var indices: PackedInt32Array = PackedInt32Array()
	var half: float = width * 0.5
	for pts: PackedVector2Array in strokes:
		var path: PackedVector2Array = _dedupe(pts)
		if path.size() == 1:
			# A dot: a small square.
			var p: Vector2 = path[0]
			var base: int = verts.size()
			verts.append(Vector3(p.x - half, p.y - half, z))
			verts.append(Vector3(p.x + half, p.y - half, z))
			verts.append(Vector3(p.x + half, p.y + half, z))
			verts.append(Vector3(p.x - half, p.y + half, z))
			indices.append_array(PackedInt32Array([base, base + 1, base + 2, base, base + 2, base + 3]))
			continue
		var start: int = verts.size()
		var n: int = path.size()
		for i: int in range(n):
			var prev: Vector2 = path[maxi(i - 1, 0)]
			var next: Vector2 = path[mini(i + 1, n - 1)]
			var tangent: Vector2 = (next - prev).normalized()
			var normal: Vector2 = Vector2(-tangent.y, tangent.x) * half
			var p: Vector2 = path[i]
			# Extend the two ends a little so the line looks capped.
			if i == 0:
				p -= tangent * half
			elif i == n - 1:
				p += tangent * half
			verts.append(Vector3(p.x + normal.x, p.y + normal.y, z))
			verts.append(Vector3(p.x - normal.x, p.y - normal.y, z))
		for i: int in range(n - 1):
			var a: int = start + i * 2
			indices.append_array(PackedInt32Array([a, a + 1, a + 2, a + 1, a + 3, a + 2]))
	if verts.is_empty():
		return
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_INDEX] = indices
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	mesh.surface_set_material(mesh.get_surface_count() - 1, mat)


static func _dedupe(pts: PackedVector2Array) -> PackedVector2Array:
	var out: PackedVector2Array = PackedVector2Array()
	for p: Vector2 in pts:
		if out.is_empty() or out[out.size() - 1].distance_squared_to(p) > 1e-6:
			out.append(p)
	return out
