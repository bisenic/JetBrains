extends Node
## `--bench=<seconds>` (after `--`): measures how fast the screen draws, prints one line and quits. Main adds this
## node only then. V-sync and the frame cap are switched off for the run, so the number is what the machine can
## do, not what the monitor shows. Use it with a recording, so every run draws the same thing:
##
##   godot --path apps/screen -- --no-server --mute --replay=../../wip/trailer/swarm.jsonl --replay-from=60 \
##         --bench=20 --graphics=low
##
## `--bench-warmup=<s>` (default 5) is skipped first: shaders compile and the round's models load then.

const DEFAULT_WARMUP_S: float = 5.0

var _warmup_left: float = DEFAULT_WARMUP_S
var _left: float = 0.0
var _last_usec: int = 0
var _frames_ms: PackedFloat32Array = PackedFloat32Array()
var _cpu_ms: float = 0.0
var _gpu_ms: float = 0.0
var _draws: float = 0.0
var _prims: float = 0.0
## Where a frame's time goes on the main thread: the nodes' _process (scripts, animation, tweens), then drawing
## (which also waits for the graphics card when that is the slow part).
var _script_ms: float = 0.0
var _draw_ms: float = 0.0
var _frame_began: int = 0
var _draw_began: int = 0


## Seconds asked for with `--bench=`, 0 when not benchmarking.
static func seconds() -> float:
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--bench="):
			return maxf(float(arg.trim_prefix("--bench=")), 0.0)
	return 0.0


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_left = seconds()
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--bench-warmup="):
			_warmup_left = maxf(float(arg.trim_prefix("--bench-warmup=")), 0.0)
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
	Engine.max_fps = 0
	RenderingServer.viewport_set_measure_render_time(get_viewport().get_viewport_rid(), true)
	get_tree().process_frame.connect(func() -> void: _frame_began = Time.get_ticks_usec())
	RenderingServer.frame_pre_draw.connect(func() -> void:
		_draw_began = Time.get_ticks_usec()
		if _warmup_left <= 0.0:
			_script_ms += float(_draw_began - _frame_began) / 1000.0)
	RenderingServer.frame_post_draw.connect(func() -> void:
		if _warmup_left <= 0.0:
			_draw_ms += float(Time.get_ticks_usec() - _draw_began) / 1000.0)


func _process(delta: float) -> void:
	var now: int = Time.get_ticks_usec()
	if _warmup_left > 0.0:
		_warmup_left -= delta
		_last_usec = now
		return
	_frames_ms.append(float(now - _last_usec) / 1000.0)
	_last_usec = now
	var rid: RID = get_viewport().get_viewport_rid()
	_cpu_ms += RenderingServer.viewport_get_measured_render_time_cpu(rid) + RenderingServer.get_frame_setup_time_cpu()
	_gpu_ms += RenderingServer.viewport_get_measured_render_time_gpu(rid)
	_draws += Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)
	_prims += Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)
	_left -= delta
	if _left <= 0.0:
		_report()
		get_tree().root.propagate_notification(NOTIFICATION_WM_CLOSE_REQUEST)
		set_process(false)


func _report() -> void:
	var n: int = _frames_ms.size()
	if n == 0:
		return
	var total: float = 0.0
	for ms: float in _frames_ms:
		total += ms
	var sorted: PackedFloat32Array = _frames_ms.duplicate()
	sorted.sort()
	var vp: Viewport = get_viewport()
	var window: Vector2i = get_window().size
	print("[Bench] graphics=%s window=%dx%d scale3d=%.2f  avg %.1f fps (%.2f ms)  median %.2f ms  1%% worst %.2f ms  scripts %.2f ms  draw %.2f ms (render cpu %.2f, gpu %.2f)  draws %d  tris %dk  frames %d" % [
		Graphics.quality, window.x, window.y, vp.scaling_3d_scale,
		1000.0 * float(n) / total, total / float(n), sorted[n / 2], sorted[mini(n - 1, int(float(n) * 0.99))],
		_script_ms / float(n), _draw_ms / float(n), _cpu_ms / float(n), _gpu_ms / float(n), int(_draws / float(n)), int(_prims / float(n) / 1000.0), n])
