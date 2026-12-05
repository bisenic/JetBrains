extends SceneTree
## Renders one portrait per character (data/characters.json): the fighter on a pedestal, transparent background.
## The phone's pick screen shows them (apps/controller/public/portraits/<id>.png).
##
##   godot --path apps/screen -s tests/portraits.gd -- --no-server          (needs a window: not --headless)
##
## Run it again after a model changes or a character gets its model. A character without a model gets the
## placeholder body in its colour. The stage itself (pedestal, lights, camera) is scripts/pedestal_stage.gd,
## the same one the big screen's lobby shows live.

const OUT_DIR: String = "../controller/public/portraits"
const SIZE: Vector2i = Vector2i(400, 500)
const WARMUP_FRAMES: int = 40
const Stage: GDScript = preload("res://scripts/pedestal_stage.gd")

var _frames: int = 0
var _viewports: Dictionary = {}  ## CharacterId -> SubViewport


func _initialize() -> void:
	var path: String = ProjectSettings.globalize_path("res://").path_join("../../data/characters.json")
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not parsed is Array:
		push_error("cannot read %s" % path)
		quit(1)
		return
	for entry: Variant in parsed:
		var c: Dictionary = entry
		var vp: SubViewport = Stage.call("viewport", SIZE, str(c.get("id", "")), Color(str(c.get("color", "#ffffff"))))
		root.add_child(vp)
		_viewports[str(c.get("id", ""))] = vp


func _process(_delta: float) -> bool:
	_frames += 1
	if _frames < WARMUP_FRAMES:
		return false
	var dir: String = ProjectSettings.globalize_path("res://").path_join(OUT_DIR).simplify_path()
	DirAccess.make_dir_recursive_absolute(dir)
	for id: String in _viewports:
		var image: Image = (_viewports[id] as SubViewport).get_texture().get_image()
		var err: Error = image.save_png(dir.path_join(id + ".png"))
		print("[portraits] %s.png: %s" % [id, error_string(err)])
	quit()
	return true
