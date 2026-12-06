class_name BugRig
extends Node3D
## One Bug Swarm bug: the rigged model from res://characters/bugs/<kind>.glb, animated in code. The models carry
## a skeleton but no clips (scripts/blender/build_bugs.py): every frame this poses the bones itself.
##
## - Walkers (tick, titan): a tripod gait. The cycle advances with the distance walked (and turned), so a planted
##   foot stays where it is on the ground while the body moves over it; each foot is placed with two-bone IK
##   (hip, knee). The body bobs and rolls with the steps, faster movement is a longer, lower run.
## - Flyer (mosquito): the wings beat, the body leans into its flight and banks into turns, legs and abdomen trail.
## - Acts from the server (`windup`, `charge`, `attack`) are poses on top: a tick lunges and snaps its jaws, a
##   mosquito curls up and spits, a titan paws the ground, lowers its horn, runs and throws its head up.
## - `crumble()`: the body breaks into shards that blacken, fall and shrink to nothing.
##
## Model space: forward +x, up +y, feet on y = 0, in the model's own units (EnemyView scales and places it).

const PATH: String = "res://characters/bugs/%s.glb"
const CRUMBLE_SHADER: Shader = preload("res://shaders/bug_crumble.gdshader")

## Per kind. `size` = metres of model per metre of the bug's body radius. Walkers: `cycle` = model units walked
## per full step cycle and `duty` = share of the cycle a foot is on the ground, at a walk and at a run
## (`run_from`..`run_at` model units per second); `stance` pulls the feet in under the body so they have reach
## left for a stride; `lift` = how high a foot swings.
const KINDS: Dictionary = {
	"tick": {
		"size": 1.75, "flyer": false, "height": 1.0,
		"cycle": 1.0, "duty": 0.6, "run_cycle": 1.3, "run_duty": 0.5, "run_from": 3.0, "run_at": 6.0,
		"stance": 0.8, "lift": 0.13, "bob": 0.025, "roll": 0.05, "sway": 0.06, "shard": 0.09,
	},
	"titan": {
		"size": 1.4, "flyer": false, "height": 1.4,
		"cycle": 1.4, "duty": 0.62, "run_cycle": 2.5, "run_duty": 0.36, "run_from": 2.4, "run_at": 6.0,
		"stance": 0.82, "lift": 0.2, "bob": 0.035, "roll": 0.04, "sway": 0.035, "shard": 0.09,
	},
	"mosquito": {
		"size": 2.3, "flyer": true, "height": 1.0, "shard": 0.05,
		"flap_hz": 13.0, "flap": 0.6, "lean": 0.35, "lean_fast": 0.8, "fast": 3.5,
	},
}
const UP: Vector3 = Vector3.UP
const FORWARD: Vector3 = Vector3.RIGHT   ## model forward is +x
const SIDE: Vector3 = Vector3.BACK       ## +z = the bug's right
## How long a bite or a spit pose takes (s), and a titan's head toss after a charge.
const ATTACK_S: float = 0.3
const TOSS_S: float = 0.55
const FLASH_S: float = 0.14

## One leg: hip bone `a`, knee bone `b`, and what the IK needs from the rest pose.
class Leg:
	var a: int
	var b: int
	var parent: int
	var hip_local: Vector3    ## hip in its parent bone's space
	var l1: float
	var l2: float
	var dir_a: Vector3        ## rest direction hip -> knee
	var dir_b: Vector3        ## rest direction knee -> foot
	var rest_a: Basis
	var rest_b: Basis
	var pole: Vector3         ## which way the knee points
	var home: Vector3         ## where the foot stands when the bug stands still
	var offset: float         ## its place in the step cycle, 0..1
	var side: float           ## -1 = left, 1 = right
	var index: int            ## 1 = front
	var jitter: float

static var _assets: Dictionary = {}   ## kind -> { scene, shatter, crumble }

var kind: String = ""
var spec: Dictionary = {}
var _tilt: Node3D          ## a flyer leans and banks around its middle
var _skel: Skeleton3D
var _mesh: MeshInstance3D
var _body: int = -1
var _head: int = -1
var _abdomen: int = -1
var _rest: Array[Transform3D] = []      ## bone -> rest, in skeleton space
var _g_body: Transform3D
var _g_head: Transform3D
var _legs: Array[Leg] = []
var _one: Dictionary = {}               ## single-bone parts: name -> bone ("jaw_L", "wing_R", "snout", ...)
var _wing_axis: Dictionary = {}         ## wing bone name -> its span direction at rest
var _t: float = 0.0
var _seed: float = 0.0
var _phase: float = 0.0
var _gait: float = 0.0                  ## 0 = standing, 1 = walking
var _lin: Vector3 = Vector3.ZERO        ## smoothed speed, model units per second
var _ang: float = 0.0                   ## smoothed turn rate, radians per second
var _act: String = ""
var _act_age: float = 0.0
var _attack_age: float = 99.0
var _toss_age: float = 99.0
var _lean: float = 0.0
var _bank: float = 0.0
var _glob: MeshInstance3D               ## the spit growing at a mosquito's mouth
var _flash: StandardMaterial3D
var _flash_age: float = 99.0
var _dead: bool = false


static func has_model(bug_kind: String) -> bool:
	return KINDS.has(bug_kind) and ResourceLoader.exists(PATH % bug_kind)


## The rig for a kind, or null when its model is missing.
static func create(bug_kind: String) -> BugRig:
	if not has_model(bug_kind):
		return null
	var assets: Dictionary = _kind_assets(bug_kind)
	if assets.is_empty():
		return null
	var rig: BugRig = BugRig.new()
	rig._build(bug_kind, assets)
	return rig


## Metres of model per metre of body radius.
static func size_of(bug_kind: String) -> float:
	return float((KINDS.get(bug_kind, {}) as Dictionary).get("size", 1.0))


static func _find(node: Node, type: String) -> Node:
	if node.is_class(type):
		return node
	for child: Node in node.get_children():
		var found: Node = _find(child, type)
		if found != null:
			return found
	return null


static func _kind_assets(bug_kind: String) -> Dictionary:
	if _assets.has(bug_kind):
		return _assets[bug_kind]
	var scene: PackedScene = load(PATH % bug_kind) as PackedScene
	if scene == null:
		return {}
	var probe: Node = scene.instantiate()
	var mi: MeshInstance3D = _find(probe, "MeshInstance3D") as MeshInstance3D
	var out: Dictionary = {}
	if mi != null and mi.mesh is ArrayMesh:
		var mesh: ArrayMesh = mi.mesh
		var texture: Texture2D = null
		# The materials are shared by every bug of the kind: matte, crisp pixels, see-through wings.
		for s: int in range(mesh.get_surface_count()):
			var mat: BaseMaterial3D = mesh.surface_get_material(s) as BaseMaterial3D
			if mat == null:
				continue
			mat.roughness = 0.9
			mat.metallic = 0.0
			mat.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST_WITH_MIPMAPS
			if mat.albedo_texture != null:
				texture = mat.albedo_texture
			else:
				mat.vertex_color_use_as_albedo = true   # the titan is painted per vertex
			if mat.resource_name == "wing":
				mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
				mat.albedo_color = Color(1.0, 1.0, 1.0, 0.55)
				mat.cull_mode = BaseMaterial3D.CULL_DISABLED
				mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		var crumble: ShaderMaterial = ShaderMaterial.new()
		crumble.shader = CRUMBLE_SHADER
		crumble.set_shader_parameter("use_texture", texture != null)
		if texture != null:
			crumble.set_shader_parameter("albedo_tex", texture)
		out = {
			"scene": scene,
			"shatter": _shatter(mesh, float((KINDS[bug_kind] as Dictionary)["shard"])),
			"crumble": crumble,
		}
	probe.free()
	_assets[bug_kind] = out
	return out


## The same mesh cut into tiny shards for `crumble()`: every triangle on its own, and any triangle with an edge
## longer than `cell` is cut in half again and again, so the body falls apart into small bits.
## CUSTOM0 = (vertex - middle of its shard, a random number per shard), which the crumble shader moves them by.
static func _shatter(mesh: ArrayMesh, cell: float) -> ArrayMesh:
	var verts: PackedVector3Array = PackedVector3Array()
	var normals: PackedVector3Array = PackedVector3Array()
	var uvs: PackedVector2Array = PackedVector2Array()
	var colors: PackedColorArray = PackedColorArray()
	var bones: PackedInt32Array = PackedInt32Array()
	var weights: PackedFloat32Array = PackedFloat32Array()
	var per: int = 4
	for s: int in range(mesh.get_surface_count()):
		var arr: Array = mesh.surface_get_arrays(s)
		var v: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
		var uv: Variant = arr[Mesh.ARRAY_TEX_UV]
		var col: Variant = arr[Mesh.ARRAY_COLOR]
		var b: Variant = arr[Mesh.ARRAY_BONES]
		var w: Variant = arr[Mesh.ARRAY_WEIGHTS]
		if b == null or w == null or v.is_empty():
			continue
		per = int((b as PackedInt32Array).size() / v.size())
		var index: Variant = arr[Mesh.ARRAY_INDEX]
		var count: int = (index as PackedInt32Array).size() if index != null else v.size()
		for i: int in range(0, count - 2, 3):
			# A corner = [position, uv, colour, the source vertex whose bones it follows].
			var first: Array = []
			for k: int in range(3):
				var vi: int = (index as PackedInt32Array)[i + k] if index != null else i + k
				first.append([
					v[vi],
					(uv as PackedVector2Array)[vi] if uv != null else Vector2.ZERO,
					(col as PackedColorArray)[vi] if col != null else Color.WHITE,
					vi,
				])
			var todo: Array = [[first, 0]]
			while not todo.is_empty():
				var item: Array = todo.pop_back()
				var tri: Array = item[0]
				var depth: int = item[1]
				var pa: Vector3 = tri[0][0]
				var pb: Vector3 = tri[1][0]
				var pc: Vector3 = tri[2][0]
				var longest: float = maxf(pa.distance_to(pb), maxf(pb.distance_to(pc), pc.distance_to(pa)))
				if longest > cell and depth < 9:
					# Cut the longest edge in half (so long thin slivers end up as short bits too).
					var e: int = 0
					if pb.distance_to(pc) >= longest:
						e = 1
					elif pc.distance_to(pa) >= longest:
						e = 2
					var c0: Array = tri[e]
					var c1: Array = tri[(e + 1) % 3]
					var c2: Array = tri[(e + 2) % 3]
					var half: Array = _between(c0, c1)
					todo.append([[c0, half, c2], depth + 1])
					todo.append([[half, c1, c2], depth + 1])
					continue
				var face_n: Vector3 = (pb - pa).cross(pc - pa)
				# Godot's front faces wind clockwise, so the outward normal is the reverse of this cross product.
				face_n = -face_n.normalized() if face_n.length() > 0.000001 else UP
				for corner: Array in tri:
					verts.append(corner[0])
					normals.append(face_n)
					uvs.append(corner[1])
					colors.append(corner[2])
					var src: int = corner[3]
					for j: int in range(per):
						bones.append((b as PackedInt32Array)[src * per + j])
						weights.append((w as PackedFloat32Array)[src * per + j])
	var custom: PackedFloat32Array = PackedFloat32Array()
	custom.resize(verts.size() * 4)
	for t: int in range(int(verts.size() / 3)):
		var middle: Vector3 = (verts[t * 3] + verts[t * 3 + 1] + verts[t * 3 + 2]) / 3.0
		var shard_seed: float = float(absi(hash(Vector2i(t, 7919))) % 1000) / 999.0
		for k: int in range(3):
			var at: int = t * 3 + k
			var off: Vector3 = verts[at] - middle
			custom[at * 4] = off.x
			custom[at * 4 + 1] = off.y
			custom[at * 4 + 2] = off.z
			custom[at * 4 + 3] = shard_seed
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_TEX_UV] = uvs
	arrays[Mesh.ARRAY_COLOR] = colors
	arrays[Mesh.ARRAY_BONES] = bones
	arrays[Mesh.ARRAY_WEIGHTS] = weights
	arrays[Mesh.ARRAY_CUSTOM0] = custom
	var flags: int = Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT
	if per == 8:
		flags |= Mesh.ARRAY_FLAG_USE_8_BONE_WEIGHTS
	var out: ArrayMesh = ArrayMesh.new()
	out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], {}, flags)
	if OS.is_debug_build() and OS.has_environment("SB_BUG_DEBUG"):
		print("[BugRig] shatter mesh: ", int(verts.size() / 3), " shards")
	return out


## The corner halfway between two corners of a triangle (it follows the first one's bones).
static func _between(a: Array, b: Array) -> Array:
	return [
		((a[0] as Vector3) + (b[0] as Vector3)) * 0.5,
		((a[1] as Vector2) + (b[1] as Vector2)) * 0.5,
		(a[2] as Color).lerp(b[2] as Color, 0.5),
		a[3],
	]


func _build(bug_kind: String, assets: Dictionary) -> void:
	kind = bug_kind
	spec = KINDS[bug_kind]
	_seed = randf()
	_t = _seed * 20.0
	_phase = _seed
	_tilt = Node3D.new()
	add_child(_tilt)
	var model: Node3D = (assets["scene"] as PackedScene).instantiate() as Node3D
	_tilt.add_child(model)
	_skel = _find(model, "Skeleton3D") as Skeleton3D
	_mesh = _find(model, "MeshInstance3D") as MeshInstance3D
	if spec["flyer"]:
		# Lean and bank around the middle of the body, not around the feet.
		var mid: float = float(spec["height"]) * 0.5
		_tilt.position.y = mid
		model.position.y = -mid

	for i: int in range(_skel.get_bone_count()):
		_rest.append(_skel.get_bone_global_rest(i))
	_body = _skel.find_bone("body")
	_head = _skel.find_bone("head")
	_abdomen = _skel.find_bone("abdomen")
	_g_body = _rest[_body]
	_g_head = _rest[_head] if _head >= 0 else Transform3D.IDENTITY
	for i: int in range(_skel.get_bone_count()):
		var bone: String = _skel.get_bone_name(i)
		if bone.begins_with("leg_") and bone.ends_with("_a"):
			_add_leg(bone.trim_suffix("_a"))
		elif i != _body and i != _head and i != _abdomen and not bone.ends_with("_tip") and not bone.begins_with("leg_"):
			_one[bone] = i
			if bone.begins_with("wing_"):
				var tip: int = _skel.find_bone(bone + "_tip")
				_wing_axis[bone] = (_rest[tip].origin - _rest[i].origin).normalized() if tip >= 0 else SIDE

	if _one.has("snout"):
		# The spit gathers at the mouth while a mosquito winds up.
		var at: BoneAttachment3D = BoneAttachment3D.new()
		at.bone_name = "snout_tip"
		_skel.add_child(at)
		_glob = MeshInstance3D.new()
		var ball: SphereMesh = SphereMesh.new()
		ball.radius = 0.07
		ball.height = 0.14
		ball.radial_segments = 8
		ball.rings = 4
		_glob.mesh = ball
		_glob.material_override = SpitView.goo_material()
		_glob.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_glob.visible = false
		at.add_child(_glob)


func _add_leg(base: String) -> void:
	var leg: Leg = Leg.new()
	leg.a = _skel.find_bone(base + "_a")
	leg.b = _skel.find_bone(base + "_b")
	var c: int = _skel.find_bone(base + "_c")
	if leg.b < 0 or c < 0:
		return
	leg.parent = _skel.get_bone_parent(leg.a)
	var hip: Vector3 = _rest[leg.a].origin
	var knee: Vector3 = _rest[leg.b].origin
	var foot: Vector3 = _rest[c].origin
	leg.hip_local = _rest[leg.parent].affine_inverse() * hip
	leg.l1 = hip.distance_to(knee)
	leg.l2 = knee.distance_to(foot)
	leg.dir_a = (knee - hip) / leg.l1
	leg.dir_b = (foot - knee) / leg.l2
	leg.rest_a = _rest[leg.a].basis
	leg.rest_b = _rest[leg.b].basis
	var reach: Vector3 = (foot - hip).normalized()
	var bend: Vector3 = (knee - hip) - reach * (knee - hip).dot(reach)
	leg.pole = bend.normalized() if bend.length() > 0.001 else UP
	# Feet a little under the body: a leg that is stretched out at rest has no reach left for a step.
	var stance: float = float(spec.get("stance", 1.0))
	leg.home = Vector3(hip.x + (foot.x - hip.x) * stance, foot.y, hip.z + (foot.z - hip.z) * stance)
	leg.side = -1.0 if base.contains("_L") else 1.0
	leg.index = int(base.right(1))
	# Tripod: front and back of one side step with the middle of the other.
	var tripod: bool = (leg.index % 2 == 1) == (leg.side < 0.0)
	leg.jitter = fposmod(float(leg.index) * 0.37 + (0.0 if leg.side < 0.0 else 0.19), 1.0)
	leg.offset = (0.0 if tripod else 0.5) + (leg.jitter - 0.5) * 0.06
	_legs.append(leg)


# --- every frame ----------------------------------------------------------------------

## `moved` = how far the bug moved this frame in its own frame (model units: x forward, z right), `turned` =
## how far it turned (radians around +y), `act` = what the server says it is doing ("" = nothing special).
func animate(delta: float, moved: Vector3, turned: float, act: String) -> void:
	if _dead or delta <= 0.0:
		return
	_t += delta
	if act != _act:
		if _act == "charge":
			_toss_age = 0.0   # the dash is over: the horn comes up
		if act == "attack":
			_attack_age = 0.0
		_act = act
		_act_age = 0.0
	_act_age += delta
	_attack_age += delta
	_toss_age += delta
	var blend: float = 1.0 - exp(-12.0 * delta)
	_lin = _lin.lerp(moved / delta, blend)
	_ang = lerpf(_ang, turned / delta, blend)
	if spec["flyer"]:
		_fly(delta)
	else:
		_walk(delta, moved, turned)
	_tick_flash(delta)


## A short white flash: the bug was hit.
func flash() -> void:
	if _dead:
		return
	if _flash == null:
		_flash = StandardMaterial3D.new()
		_flash.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		_flash.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		_flash.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	_flash_age = 0.0
	_mesh.material_overlay = _flash


func _tick_flash(delta: float) -> void:
	if _flash == null or _mesh.material_overlay == null:
		return
	_flash_age += delta
	if _flash_age >= FLASH_S:
		_mesh.material_overlay = null
		return
	_flash.albedo_color = Color(1.0, 1.0, 1.0, 0.7 * (1.0 - _flash_age / FLASH_S))


# --- bones ----------------------------------------------------------------------------

## Pose bone `i`: its rest (carried along by its parent, whose pose in skeleton space is `parent`) turned by
## `turn` (a rotation in skeleton space) and moved by `shift`. Returns the bone's new pose in skeleton space.
func _pose(i: int, parent: Transform3D, turn: Quaternion, shift: Vector3 = Vector3.ZERO) -> Transform3D:
	var carried: Transform3D = parent * _skel.get_bone_rest(i)
	var g: Transform3D = Transform3D(Basis(turn) * carried.basis, carried.origin + shift)
	var local: Transform3D = parent.affine_inverse() * g
	_skel.set_bone_pose_position(i, local.origin)
	_skel.set_bone_pose_rotation(i, local.basis.get_rotation_quaternion())
	return g


func _parent_pose(parent: int) -> Transform3D:
	if parent == _body:
		return _g_body
	if parent == _head:
		return _g_head
	return _rest[parent]


func _pose_body(turn: Quaternion, shift: Vector3) -> void:
	_g_body = Transform3D(Basis(turn) * _rest[_body].basis, _rest[_body].origin + shift)
	_skel.set_bone_pose_position(_body, _g_body.origin)
	_skel.set_bone_pose_rotation(_body, _g_body.basis.get_rotation_quaternion())


## Two-bone IK: put the foot of `leg` on `target` (skeleton space), the knee bent the way it is at rest.
func _reach(leg: Leg, target: Vector3) -> void:
	var parent: Transform3D = _parent_pose(leg.parent)
	var hip: Vector3 = parent * leg.hip_local
	var to: Vector3 = target - hip
	var far: float = to.length()
	if far < 0.0001:
		return
	var dir: Vector3 = to / far
	var d: float = clampf(far, absf(leg.l1 - leg.l2) + 0.01, (leg.l1 + leg.l2) * 0.995)
	var along: float = (leg.l1 * leg.l1 - leg.l2 * leg.l2 + d * d) / (2.0 * d)
	var out: float = sqrt(maxf(leg.l1 * leg.l1 - along * along, 0.0))
	var bend: Vector3 = leg.pole - dir * leg.pole.dot(dir)
	bend = bend.normalized() if bend.length() > 0.001 else UP
	var knee: Vector3 = hip + dir * along + bend * out
	var foot: Vector3 = hip + dir * d
	var ga: Basis = Basis(Quaternion(leg.dir_a, (knee - hip) / leg.l1)) * leg.rest_a
	var gb: Basis = Basis(Quaternion(leg.dir_b, (foot - knee) / leg.l2)) * leg.rest_b
	_skel.set_bone_pose_rotation(leg.a, (parent.basis.inverse() * ga).get_rotation_quaternion())
	_skel.set_bone_pose_rotation(leg.b, (ga.inverse() * gb).get_rotation_quaternion())


## A pose that swells up and dies away again over `length` seconds: 0 -> 1 -> 0.
static func _pulse(age: float, length: float) -> float:
	return sin(PI * clampf(age / length, 0.0, 1.0))


# --- walkers: tick and titan ----------------------------------------------------------------

func _walk(delta: float, moved: Vector3, turned: float) -> void:
	# Turning on the spot is walking too: the feet are about this far from the middle.
	var turn_radius: float = 0.55
	var dist: float = Vector2(moved.x, moved.z).length() + absf(turned) * turn_radius
	var speed: float = Vector2(_lin.x, _lin.z).length() + absf(_ang) * turn_radius
	var run: float = smoothstep(float(spec["run_from"]), float(spec["run_at"]), speed)
	var cycle: float = lerpf(float(spec["cycle"]), float(spec["run_cycle"]), run)
	var duty: float = lerpf(float(spec["duty"]), float(spec["run_duty"]), run)
	_phase = fposmod(_phase + dist / cycle, 1.0)
	_gait = move_toward(_gait, 1.0 if speed > 0.08 else 0.0, delta * 7.0)

	var windup: bool = _act == "windup"
	var charge: bool = _act == "charge"
	var bite: float = _pulse(_attack_age, ATTACK_S)
	var toss: float = _pulse(_toss_age, TOSS_S)
	var titan: bool = _head >= 0
	var wave: float = TAU * _phase

	# Body: two bobs and one roll per step cycle, a slow breath when it stands, and the acts on top.
	var shift: Vector3 = UP * (float(spec["bob"]) * (_gait * sin(2.0 * wave) + (1.0 - _gait) * 0.4 * sin(_t * 2.2)))
	var pitch: float = 0.0   # around SIDE: positive = nose up
	var roll: float = float(spec["roll"]) * _gait * sin(wave)
	var yaw: float = float(spec["sway"]) * _gait * sin(wave + PI * 0.5)
	if titan:
		if windup:
			# Crouched back on its legs, trembling with held force.
			var held: float = minf(1.0, _act_age / 0.25)
			shift += FORWARD * (-0.14 * held) + UP * (-0.06 * held)
			shift += Vector3(sin(_t * 61.0), 0.0, sin(_t * 47.0)) * 0.012 * held
			pitch += 0.07 * held
		pitch -= 0.1 * run          # low and forward at a run
		shift += UP * (-0.05 * run)
		pitch += 0.16 * toss
	else:
		shift += FORWARD * (0.22 * bite)   # the lunge of a bite
		pitch -= 0.12 * bite
	_pose_body(Quaternion(SIDE, pitch) * Quaternion(FORWARD, roll) * Quaternion(UP, yaw), shift)

	if titan:
		# The horned front half: down for the charge, thrown up when it ends.
		var nod: float = -0.22 * (minf(1.0, _act_age / 0.3) if windup else 0.0) - (0.2 if charge else 0.0)
		nod += 0.5 * toss + 0.03 * sin(_t * 1.7)
		_g_head = _pose(_head, _g_body, Quaternion(SIDE, nod))

	for part: String in _one:
		if part.begins_with("jaw_"):
			# Slow chewing; a bite snaps them shut. The left jaw sits on -z, so "inward" turns it the other way.
			var inward: float = 0.1 + 0.08 * sin(_t * 3.1 + _seed * 6.0) + 0.55 * bite
			var s: float = 1.0 if part.ends_with("_L") else -1.0
			_pose(int(_one[part]), _g_body, Quaternion(UP, -s * inward))

	var reach: float = duty * cycle / maxf(speed, 0.001)   # seconds a foot stays planted
	for leg: Leg in _legs:
		# How the ground slides under this foot: the bug's speed, plus its turning at the foot's distance.
		var slide: Vector3 = Vector3(_lin.x, 0.0, _lin.z) + Vector3(0.0, _ang, 0.0).cross(leg.home)
		var stride: Vector3 = (slide * reach).limit_length(cycle * duty * 1.15)
		var p: float = fposmod(_phase + leg.offset, 1.0)
		var along: float
		var lift: float = 0.0
		if p < duty:
			along = lerpf(0.5, -0.5, p / duty)   # planted: the ground carries it back
		else:
			var s: float = (p - duty) / (1.0 - duty)
			along = lerpf(-0.5, 0.5, s * s * (3.0 - 2.0 * s))   # swinging forward
			lift = sin(PI * s) * float(spec["lift"]) * (1.0 + 0.5 * run)
		var target: Vector3 = leg.home + (stride * along + UP * lift) * _gait
		if titan and windup and leg.index == 1:
			# Pawing the ground: the front feet scrape back, one after the other.
			var paw: float = fposmod(_act_age * 2.6 + (0.0 if leg.side < 0.0 else 0.5), 1.0)
			var scrape: float = smoothstep(0.0, 0.5, paw) if paw < 0.5 else 1.0 - smoothstep(0.5, 1.0, paw)
			target = leg.home + FORWARD * (0.16 - 0.34 * scrape) + UP * (0.12 * sin(PI * minf(1.0, paw * 2.0)) if paw < 0.5 else 0.0)
		_reach(leg, target)


# --- flyer: mosquito ------------------------------------------------------------------------

func _fly(delta: float) -> void:
	var windup: float = minf(1.0, _act_age / 0.3) if _act == "windup" else 0.0
	var spit: float = _pulse(_attack_age, ATTACK_S)
	var forward: float = clampf(_lin.x / float(spec["fast"]), -1.0, 1.0)
	var sideways: float = clampf(_lin.z / float(spec["fast"]), -1.0, 1.0)

	# The whole body leans into its flight, banks into a strafe, rears up to spit and snaps forward with it.
	var lean: float = lerpf(float(spec["lean"]), float(spec["lean_fast"]), maxf(forward, 0.0)) + 0.3 * minf(forward, 0.0)
	lean += -0.35 * windup + 0.45 * spit
	_lean = lerpf(_lean, lean, 1.0 - exp(-8.0 * delta))
	_bank = lerpf(_bank, 0.45 * sideways, 1.0 - exp(-6.0 * delta))
	_tilt.basis = Basis(Quaternion(SIDE, -_lean) * Quaternion(FORWARD, _bank))
	# A restless hover: never quite still.
	_tilt.position.x = 0.04 * sin(_t * 2.3 + _seed * 9.0) - 0.12 * windup + 0.2 * spit
	_tilt.position.z = 0.04 * sin(_t * 1.7 + _seed * 4.0)

	_pose_body(Quaternion.IDENTITY, Vector3.ZERO)
	var beat: float = TAU * float(spec["flap_hz"]) * (1.0 + 0.5 * windup) * _t
	for part: String in _one:
		var bone: int = int(_one[part])
		var s: float = -1.0 if part.ends_with("_L") else 1.0
		if part.begins_with("wing_"):
			# Each beat sweeps the wing around the body's long axis and twists it around its own span.
			var sweep: float = 0.25 + float(spec["flap"]) * sin(beat)
			var twist: float = 0.5 * cos(beat)
			var span: Vector3 = _wing_axis[part]
			_pose(bone, _g_body, Quaternion(UP, -s * sweep) * Quaternion(span, s * twist))
		elif part.begins_with("ant_"):
			var wag: float = 0.14 * sin(_t * 5.3 + s * 1.3 + _seed * 7.0) + 0.3 * spit
			_pose(bone, _g_body, Quaternion(SIDE, -wag) * Quaternion(FORWARD, s * 0.1 * sin(_t * 3.7 + s)))
		elif part.begins_with("arm_"):
			_pose(bone, _g_body, Quaternion(SIDE, 0.2 * sin(_t * 4.1 + s * 2.0) - 0.5 * windup))
		elif part == "snout":
			# Drawn in, then thrust out with the spit.
			_pose(bone, _g_body, Quaternion(SIDE, 0.35 * windup - 0.5 * spit), FORWARD * (-0.02 * windup + 0.05 * spit))

	if _abdomen >= 0:
		# The abdomen swings like a pendulum behind the flight, curls under to pump the spit, and swells with it.
		var swing: float = -0.35 * forward + 0.08 * sin(_t * 2.9 + _seed * 5.0) + 0.6 * windup - 0.5 * spit
		_pose(_abdomen, _g_body, Quaternion(SIDE, swing) * Quaternion(FORWARD, 0.4 * sideways))
		var swell: float = 1.0 + 0.22 * windup * (0.8 + 0.2 * sin(_t * 30.0)) - 0.15 * spit
		_skel.set_bone_pose_scale(_abdomen, Vector3(swell, 1.0, swell))

	for leg: Leg in _legs:
		# Legs hang and trail: back when it flies forward, out when it strafes, a tremble all the time.
		var trail: float = -0.5 * forward + 0.1 * sin(_t * 3.3 + leg.jitter * TAU) - 0.25 * windup + 0.3 * spit
		var splay: float = 0.3 * sideways + 0.06 * sin(_t * 2.1 + leg.jitter * 11.0)
		var qa: Quaternion = Quaternion(SIDE, trail) * Quaternion(FORWARD, splay)
		var ga: Transform3D = _pose(leg.a, _g_body, qa)
		_pose(leg.b, ga, qa * Quaternion(SIDE, 0.5 * trail + 0.12 * sin(_t * 4.4 + leg.jitter * 5.0)))

	if _glob != null:
		_glob.visible = windup > 0.0
		if _glob.visible:
			_glob.scale = Vector3.ONE * (0.3 + 1.5 * windup) * (1.0 + 0.12 * sin(_t * 40.0))


# --- death ------------------------------------------------------------------------------------

## Break into shards that blacken, fall to `ground_y` (world) and shrink away, over `seconds`.
func crumble(ground_y: float, seconds: float) -> void:
	if _dead:
		return
	_dead = true
	if _glob != null:
		_glob.visible = false
	var assets: Dictionary = _kind_assets(kind)
	var mat: ShaderMaterial = (assets["crumble"] as ShaderMaterial).duplicate() as ShaderMaterial
	var size: float = global_transform.basis.get_scale().y
	mat.set_shader_parameter("ground_y", ground_y)
	mat.set_shader_parameter("centre", _mesh.global_transform * _rest[_body].origin)
	mat.set_shader_parameter("size", size)
	mat.set_shader_parameter("top", float(spec["height"]) * size + maxf(0.0, global_position.y - ground_y))
	mat.set_shader_parameter("progress", 0.0)
	_mesh.mesh = assets["shatter"]
	_mesh.material_overlay = null
	_mesh.material_override = mat
	_mesh.extra_cull_margin = 6.0   # the shader moves the shards far from where the mesh says they are
	var tween: Tween = create_tween()
	tween.tween_method(func(v: float) -> void: mat.set_shader_parameter("progress", v), 0.0, 1.0, seconds)
