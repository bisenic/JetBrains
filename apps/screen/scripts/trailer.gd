extends Node
## Films the trailer: plays a recorded round (Net replay) and drives the camera through a list of shots, each
## one its own moment of the round and its own angle. Meant for `--write-movie`, where every frame takes as long
## as it needs. Run once per part of the shot list:
##
##   godot --path apps/screen --write-movie <out>.avi --fixed-fps 60 --resolution 1920x1080 -- \
##       --windowed --no-server --trailer=<shots.json> --trailer-part=<name> [--trailer-stills=<dir>]
##
## The movie starts with PREROLL_S seconds that are cut away afterwards (fighters appear, sounds settle), then
## the shots follow back to back. The shot list (apps/screen/trailer.json):
##
##   { "parts": { "<name>": { "replay": "<recording, from the repo root>", "shots": [ <shot>, ... ] } } }
##
## A shot: `from` = seconds into the recorded round where it starts (absent = carry on from the shot before),
## `dur` = seconds. The camera looks at `target` from `yaw` degrees round it (0 = where the game's camera stands,
## 90 = from the right), tilted `pitch` degrees down, `dist` metres away, with `fov`; each of these is a number or
## [start, end]. `target` = "follow" (one fighter in the thick of it), "pack" (the middle of all fighters) or
## [x, y, z]; `to` = [x, y, z] glides a fixed target there; `lift` raises the target. `"cam": "game"` is the game's
## own camera instead. `"title": true` puts the game's name over the shot.

const PREROLL_S: float = 2.0
## How quickly the camera's target follows a moving fighter (per second).
const FOLLOW_HZ: float = 3.5
## Fighters and bugs this close count as "in the fight" when a shot picks whom to follow.
const FIGHT_RADIUS_M: float = 7.0
## A camera lower than CLEAR_Y is down among the cliffs and the forest: it stays inside the arena (the beach in
## front is open too) and above the cliff tops, still looking at its target.
const CLEAR_Y: float = 9.0
const MIN_CAMERA_Y: float = 3.4
const EDGE_ROOM_M: float = 1.5
const BEACH_ROOM_M: float = 7.0
const TITLE_FONT: Font = preload("res://fonts/LilitaOne-Regular.ttf")
const MONO_FONT: Font = preload("res://fonts/JetBrainsMono-ExtraBold.ttf")
const TITLE_FADE_S: float = 0.45

var _main: Node
var _camera: Camera3D
var _world: WorldView
var _shots: Array[Dictionary] = []
var _starts: PackedFloat32Array = PackedFloat32Array()
var _length: float = 0.0
var _round_ms: float = 0.0
var _t: float = -PREROLL_S
var _index: int = -1
var _queued: int = 0
var _was_preroll: bool = true
var _focus: Vector3 = Vector3.ZERO
var _has_focus: bool = false
var _game_camera: bool = false
var _title: Control
var _stills_dir: String = ""
var _stills_done: Dictionary = {}
var _part: String = ""


## The shot list and part named on the command line, or {} when this run is not a trailer.
static func args() -> Dictionary:
	var out: Dictionary = {}
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--trailer="):
			out["file"] = arg.trim_prefix("--trailer=")
		elif arg.begins_with("--trailer-part="):
			out["part"] = arg.trim_prefix("--trailer-part=")
		elif arg.begins_with("--trailer-stills="):
			out["stills"] = arg.trim_prefix("--trailer-stills=")
	return out if out.has("file") else {}


func setup(main: Node, camera: Camera3D, world: WorldView, options: Dictionary) -> bool:
	_main = main
	_camera = camera
	_world = world
	_stills_dir = str(options.get("stills", ""))
	# After every other node: the fighters of this frame are placed before the camera looks for them.
	process_priority = 100
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(str(options["file"])))
	var parts: Dictionary = (parsed as Dictionary).get("parts", {}) if parsed is Dictionary else {}
	_part = str(options.get("part", parts.keys()[0] if not parts.is_empty() else ""))
	if not parts.has(_part):
		push_error("[Trailer] no part '%s' in %s" % [_part, options["file"]])
		return false
	var part: Dictionary = parts[_part]
	for shot: Variant in part.get("shots", []):
		_starts.append(_length)
		_shots.append(shot)
		_length += float((shot as Dictionary).get("dur", 3.0))
	var root: String = Config.repo_root if Config.repo_root != "" else Config.data_dir.get_base_dir()
	if _shots.is_empty() or not Net.load_replay(root.path_join(str(part.get("replay", "")))):
		return false
	_round_ms = Net.replay_round_start_ms()
	Net.replay_seek(_round_ms + (float(_shots[0].get("from", 0.0)) - PREROLL_S) * 1000.0)
	_build_title()
	return true


## True while a shot places the camera itself (main.gd then leaves it alone).
func owns_camera() -> bool:
	return not _game_camera


func _process(delta: float) -> void:
	_t += delta
	if _t >= _length:
		print("[Trailer] part %s done: cut the first %.3f s, then %.3f s of film" % [_part, PREROLL_S, _length])
		set_process(false)
		get_tree().quit()
		return
	var now: float = maxf(_t, 0.0)
	var i: int = _shots.size() - 1
	while i > 0 and _starts[i] > now:
		i -= 1
	if i != _index or (_was_preroll and _t >= 0.0):
		_index = i
		_enter(_shots[i])
	_was_preroll = _t < 0.0
	var shot: Dictionary = _shots[i]
	var dur: float = maxf(float(shot.get("dur", 3.0)), 0.001)
	var u: float = clampf((now - _starts[i]) / dur, 0.0, 1.0)
	if not _game_camera:
		_drive(shot, u, delta)
	_world.set_camera_basis(_camera.global_basis)
	_show_title(shot, now - _starts[i], dur)
	_save_stills(i, u)
	# The cut is prepared one frame early: the next frame already draws the new moment.
	if i + 1 < _shots.size() and i + 1 > _queued and _t + delta >= _starts[i + 1]:
		_queued = i + 1
		if _shots[i + 1].has("from"):
			Net.replay_seek(_round_ms + float(_shots[i + 1]["from"]) * 1000.0)


func _enter(shot: Dictionary) -> void:
	_has_focus = false
	_game_camera = str(shot.get("cam", "")) == "game"
	if _game_camera:
		_main.call("snap_game_camera")


func _drive(shot: Dictionary, u: float, delta: float) -> void:
	var e: float = u if str(shot.get("ease", "")) == "linear" else smoothstep(0.0, 1.0, u)
	var yaw: float = deg_to_rad(_span(shot, "yaw", 0.0, e))
	var pitch: float = deg_to_rad(_span(shot, "pitch", 45.0, e))
	var basis: Basis = Basis.from_euler(Vector3(-pitch, yaw, 0.0))
	var target: Vector3 = _target(shot, e, delta) + Vector3(0.0, float(shot.get("lift", 0.0)), 0.0)
	_camera.fov = _span(shot, "fov", 38.0, e)
	var at: Vector3 = target + basis.z * _span(shot, "dist", 20.0, e)
	if at.y < CLEAR_Y:
		var w: float = Config.arena_half_width() - EDGE_ROOM_M
		var d: float = Config.arena_half_depth() - EDGE_ROOM_M
		at = Vector3(clampf(at.x, -w, w), maxf(at.y, MIN_CAMERA_Y), clampf(at.z, -d, d + EDGE_ROOM_M + BEACH_ROOM_M))
		_camera.look_at_from_position(at, target)
	else:
		_camera.basis = basis
		_camera.position = at


## A shot value that is a number or [start, end].
static func _span(shot: Dictionary, key: String, fallback: float, e: float) -> float:
	var v: Variant = shot.get(key, fallback)
	if v is Array and (v as Array).size() >= 2:
		return lerpf(float((v as Array)[0]), float((v as Array)[1]), e)
	return float(v)


static func _point(v: Variant) -> Vector3:
	var a: Array = v if v is Array else []
	return Vector3(float(a[0]), float(a[1]), float(a[2])) if a.size() >= 3 else Vector3.ZERO


func _target(shot: Dictionary, e: float, delta: float) -> Vector3:
	var target: Variant = shot.get("target", "pack")
	if target is Array:
		return _point(target).lerp(_point(shot["to"]), e) if shot.has("to") else _point(target)
	var fighters: PackedVector3Array = _world.focus_points()
	if fighters.is_empty():
		return _focus
	var goal: Vector3 = Vector3.ZERO
	if str(target) == "follow":
		goal = _nearest(fighters, _focus) if _has_focus else _busiest(fighters, int(shot.get("pick", 0)))
	else:
		for p: Vector3 in fighters:
			goal += p / float(fighters.size())
	goal.y = 0.0
	_focus = _focus.lerp(goal, 1.0 - exp(-FOLLOW_HZ * delta)) if _has_focus else goal
	_has_focus = true
	return _focus


static func _nearest(points: PackedVector3Array, to: Vector3) -> Vector3:
	var best: Vector3 = points[0]
	for p: Vector3 in points:
		if p.distance_squared_to(to) < best.distance_squared_to(to):
			best = p
	return best


## The fighter with the most going on around it (`pick` = 1 takes the second busiest, and so on).
func _busiest(fighters: PackedVector3Array, pick: int) -> Vector3:
	var around: PackedVector3Array = _world.grass_movers()
	var scored: Array = []
	for p: Vector3 in fighters:
		var score: float = 0.0
		for q: Vector3 in around:
			var d: float = p.distance_to(q)
			if d > 0.05 and d < FIGHT_RADIUS_M:
				score += 1.0 - d / FIGHT_RADIUS_M * 0.5
		scored.append([score, p])
	scored.sort_custom(func(a: Array, b: Array) -> bool: return a[0] > b[0])
	return scored[mini(pick, scored.size() - 1)][1]


# --- the title ------------------------------------------------------------------------------------

func _build_title() -> void:
	var layer: CanvasLayer = CanvasLayer.new()
	layer.layer = 20
	add_child(layer)
	var box: VBoxContainer = VBoxContainer.new()
	box.set_anchors_preset(Control.PRESET_FULL_RECT)
	box.alignment = BoxContainer.ALIGNMENT_CENTER
	box.add_theme_constant_override("separation", 0)
	layer.add_child(box)
	var px: float = float(get_viewport().get_visible_rect().size.y) / 1080.0
	var name_label: Label = Label.new()
	name_label.text = str(Config.event.get("eventName", "JetPit"))
	name_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	name_label.label_settings = LabelSettings.new()
	name_label.label_settings.font = TITLE_FONT
	name_label.label_settings.font_size = int(300.0 * px)
	name_label.label_settings.font_color = Color.WHITE
	name_label.label_settings.outline_size = int(34.0 * px)
	name_label.label_settings.outline_color = Color(0.07, 0.07, 0.1)
	name_label.label_settings.shadow_size = int(16.0 * px)
	name_label.label_settings.shadow_color = Color(0, 0, 0, 0.45)
	name_label.label_settings.shadow_offset = Vector2(0.0, 12.0 * px)
	box.add_child(name_label)
	var tagline: Label = Label.new()
	tagline.text = "scan() → draw() → smash()"
	tagline.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	tagline.label_settings = LabelSettings.new()
	tagline.label_settings.font = MONO_FONT
	tagline.label_settings.font_size = int(58.0 * px)
	tagline.label_settings.font_color = Color.WHITE
	tagline.label_settings.outline_size = int(16.0 * px)
	tagline.label_settings.outline_color = Color(0, 0, 0, 0.85)
	box.add_child(tagline)
	_title = box
	_title.modulate.a = 0.0


func _show_title(shot: Dictionary, at: float, _dur: float) -> void:
	var want: float = 0.0
	if _t >= 0.0 and bool(shot.get("title", false)):
		want = clampf((at - float(shot.get("title_at", 0.3))) / TITLE_FADE_S, 0.0, 1.0)
	_title.modulate.a = want
	_title.scale = Vector2.ONE * lerpf(1.12, 1.0, ease(want, 0.35))
	_title.pivot_offset = _title.size * 0.5


# --- test stills ------------------------------------------------------------------------------------

## `--trailer-stills=<dir>`: three small pictures of every shot (near its start, middle and end), for checking
## the framing without watching the film.
func _save_stills(i: int, u: float) -> void:
	if _stills_dir == "" or _t < 0.0:
		return
	for mark: float in [0.12, 0.5, 0.9]:
		var key: String = "%s_%02d_%d" % [_part, i, int(mark * 100.0)]
		if u >= mark and not _stills_done.has(key):
			_stills_done[key] = true
			var image: Image = get_viewport().get_texture().get_image()
			image.resize(960, 540, Image.INTERPOLATE_BILINEAR)
			image.save_jpg(_stills_dir.path_join(key + ".jpg"), 0.85)
