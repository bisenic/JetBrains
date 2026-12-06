extends Node
## Autoload `Graphics`: the big screen's graphics quality. Two settings:
##   high  everything on: the look the game was made with (the default)
##   low   about twice the frame rate, for laptops without a real graphics card: the 3D world is drawn with
##         fewer pixels and scaled up, cheaper anti-aliasing and shadows, no contact shadows, thinner grass
## The game itself is the same in both: this only changes how the picture is drawn.
##
## Where the setting comes from, strongest first:
##   1. `--graphics=low|high` after `--` on the command line (not remembered)
##   2. the Esc menu (GRAPHICS), remembered on this machine in `user://settings.json`
##   3. "graphics": "low" in screen_config.json
##   4. high
## main.gd applies the numbers (viewport, environment, sun, grass) at start and again on `changed`.

signal changed

const HIGH: String = "high"
const LOW: String = "low"
const SETTINGS_FILE: String = "user://settings.json"

## What each quality sets. Read with `num()` / `flag()`.
##   pixels_3d      most pixels the 3D world is rendered with; a bigger window is scaled up from that
##   min_scale      never render the 3D world at less than this share of the window's width and height
##   msaa           Viewport.MSAA_* for the 3D world
##   fxaa           screen-space anti-aliasing instead (cheap, a little softer)
##   ssao           contact shadows (Environment.ssao_enabled)
##   glow           the bloom around bright things (shots, lasers, lightning)
##   shadow_splits  1, 2 or 4 cascades for the sun's shadow
##   shadow_atlas   size in pixels of the sun's shadow map
##   shadow_soft    RenderingServer.SHADOW_QUALITY_* for the shadow's edge
##   sun_disc       the sun's size in degrees: above 0 the shadow edge widens with distance (costly)
##   shadow_far     how far from the camera the sun still casts shadows (m)
##   grass          share of the grass tufts drawn (0..1)
##   outline        the thin dark line around fighters
const PROFILES: Dictionary = {
	HIGH: {
		"pixels_3d": 1920.0 * 1080.0, "min_scale": 0.5,
		"msaa": Viewport.MSAA_4X, "fxaa": false,
		"ssao": true, "glow": true,
		"shadow_splits": 4, "shadow_atlas": 4096, "shadow_soft": RenderingServer.SHADOW_QUALITY_SOFT_LOW,
		"sun_disc": 0.6, "shadow_far": 110.0,
		"grass": 1.0, "outline": true,
	},
	LOW: {
		"pixels_3d": 1280.0 * 720.0, "min_scale": 0.35,
		"msaa": Viewport.MSAA_DISABLED, "fxaa": true,
		"ssao": false, "glow": true,
		"shadow_splits": 2, "shadow_atlas": 2048, "shadow_soft": RenderingServer.SHADOW_QUALITY_SOFT_VERY_LOW,
		"sun_disc": 0.0, "shadow_far": 80.0,
		"grass": 0.6, "outline": true,
	},
}

var quality: String = HIGH
## True when the command line chose the quality: the menu still switches it, but nothing is written to disk.
var _from_command_line: bool = false


func _ready() -> void:
	quality = _valid(Config.graphics, HIGH)
	quality = _valid(_saved(), quality)
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--graphics="):
			var asked: String = arg.trim_prefix("--graphics=").to_lower()
			if PROFILES.has(asked):
				quality = asked
				_from_command_line = true
			else:
				push_warning("[Graphics] unknown --graphics=%s (use low or high)" % asked)
	print("[Graphics] %s (%s, %s)" % [quality, RenderingServer.get_video_adapter_name(),
		RenderingServer.get_current_rendering_method()])


func is_low() -> bool:
	return quality == LOW


func num(key: String) -> float:
	return float((PROFILES[quality] as Dictionary)[key])


func flag(key: String) -> bool:
	return bool((PROFILES[quality] as Dictionary)[key])


## Switches the quality now and remembers it on this machine.
func set_quality(next: String) -> void:
	if not PROFILES.has(next) or next == quality:
		return
	quality = next
	if not _from_command_line:
		_save()
	print("[Graphics] %s" % quality)
	changed.emit()


func toggle() -> void:
	set_quality(HIGH if quality == LOW else LOW)


func _valid(value: String, fallback: String) -> String:
	var v: String = value.strip_edges().to_lower()
	return v if PROFILES.has(v) else fallback


func _saved() -> String:
	if not FileAccess.file_exists(SETTINGS_FILE):
		return ""
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(SETTINGS_FILE))
	return str((parsed as Dictionary).get("graphics", "")) if parsed is Dictionary else ""


func _save() -> void:
	var f: FileAccess = FileAccess.open(SETTINGS_FILE, FileAccess.WRITE)
	if f == null:
		push_warning("[Graphics] cannot write %s" % SETTINGS_FILE)
		return
	f.store_string(JSON.stringify({"graphics": quality}, "  ") + "\n")
	f.close()
