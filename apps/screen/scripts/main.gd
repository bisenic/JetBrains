extends Node3D
## Big screen root. Builds the scene (environment, camera, arena, world, fx, sound, HUD), wires Net signals to the
## views, frames the arena with the fixed camera, and handles F11 / fullscreen.
## The screen is a pure renderer: it only shows what the server sends.
##
## Keys: Esc = operator menu (start the game from the lobby, pause a round, quit), F11 = fullscreen.
##
## Debug command-line options (after `--`):
##   --windowed               start windowed
##   --host=192.168.1.20:3000 override screen_config.json
##   --verbose                log connection details and message counts on exit
##   --no-server              never start a game server (ServerHost), only connect
##   --hide-hud               no HUD or QR overlay: just the arena (for looking at the terrain)
##   --menu                   open the Esc menu shortly after start (to look at it in a screenshot)
##   --screenshot=<file.png>  save one frame after --screenshot-delay=<s> (default 3) and quit
##   --mute                   start with sound off (M toggles it; see sound_layer.gd)

## Camera tilt below the horizon (Brawl Stars style). Fixed: the camera only moves and zooms, never rotates.
const PITCH_DEG: float = 70.0
const FOV_DEG: float = 38.0
## Share of the screen the framed content may use (1 = edge to edge). Vertical is tighter so the
## timer at the top does not sit on the back edge of the arena.
const FIT_MARGIN: float = 0.94
const FIT_MARGIN_V: float = 0.86
## 0 = always frame the whole arena, 1 = frame only the players. Kept small: a "slight" zoom.
const PLAYER_ZOOM: float = 0.25
## Never zoom in closer than this share of the whole-arena distance, nor shift the view further than
## this many metres, so the arena edge stays (almost) on screen.
const MIN_ZOOM_SHARE: float = 0.85
const MAX_SHIFT_M: float = 2.0
const PLAYER_PAD_M: float = 4.0
const CAMERA_SMOOTH: float = 1.5

var _camera: Camera3D
var _arena: Node3D
var _world: WorldView
var _fx: FxLayer
## Preloaded (not the class_name), so it works before the editor has rebuilt its class cache.
const SoundLayerScript = preload("res://scripts/sound_layer.gd")
var _sound: Node3D
var _hud: Hud
var _menu: EscMenu
var _last_phase: String = ""
var _basis: Basis
var _cam_target: Vector3 = Vector3.ZERO
var _cam_distance: float = 30.0
var _cam_initialized: bool = false
var _screenshot_path: String = ""
var _screenshot_in: float = 3.0
var _hide_hud: bool = false


func _ready() -> void:
	_parse_args()
	_basis = Basis.from_euler(Vector3(-deg_to_rad(PITCH_DEG), 0.0, 0.0))
	_build_environment()

	_camera = Camera3D.new()
	_camera.name = "Camera"
	_camera.fov = FOV_DEG
	_camera.near = 0.5
	_camera.far = 400.0
	_camera.basis = _basis
	add_child(_camera)
	_camera.make_current()

	_arena = preload("res://scripts/arena.gd").new()
	_arena.name = "Arena"
	add_child(_arena)
	_arena.call("build")

	_world = WorldView.new()
	_world.name = "World"
	_world.camera_basis = _basis
	add_child(_world)

	_fx = FxLayer.new()
	_fx.name = "Fx"
	_fx.world = _world
	add_child(_fx)

	_sound = SoundLayerScript.new()
	_sound.name = "Sound"
	add_child(_sound)

	_hud = Hud.new()
	_hud.name = "Hud"
	_hud.world = _world
	add_child(_hud)
	_hud.visible = not _hide_hud

	# Esc: the operator's menu (start the game, pause the round, quit).
	_menu = EscMenu.new()
	_menu.name = "Menu"
	add_child(_menu)

	Net.config_received.connect(_hud.on_config)
	Net.phase_received.connect(_on_phase)
	Net.lobby_received.connect(_on_lobby)
	Net.glyph_received.connect(_world.on_glyph)
	Net.snapshot_received.connect(_world.on_snapshot)
	Net.snapshot_received.connect(Callable(_sound, "on_snapshot"))
	Net.fx_received.connect(_on_fx)
	Net.round_end_received.connect(_hud.on_round_end)
	Net.round_end_received.connect(_world.on_round_end)
	Net.connection_changed.connect(_on_connection)

	# Inside the editor's Game tab the window cannot go fullscreen, so do not ask for it there.
	if Config.fullscreen and DisplayServer.get_name() != "headless" and not Engine.is_embedded_in_editor():
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	_update_camera(0.0)


func _parse_args() -> void:
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--screenshot="):
			_screenshot_path = arg.trim_prefix("--screenshot=")
		elif arg.begins_with("--screenshot-delay="):
			_screenshot_in = float(arg.trim_prefix("--screenshot-delay="))
		elif arg == "--hide-hud":
			_hide_hud = true
		elif arg == "--menu":
			get_tree().create_timer(1.5).timeout.connect(func() -> void: _menu.open())


# --- signals --------------------------------------------------------------------------------

func _on_phase(d: Dictionary) -> void:
	var phase: String = str(d.get("phase", ""))
	# A new round starts from a clean world (glyph cache, fighters, projectiles): the first round out of the
	# lobby or the vote, and a rematch straight from the results. `phase` also repeats on pause / resume.
	if phase == Protocol.PHASE_ATTRACT or (phase == Protocol.PHASE_PLAYING and _last_phase != Protocol.PHASE_PLAYING):
		_world.clear_round()
	_last_phase = phase
	_hud.on_phase(d)
	_sound.call("on_phase", d)
	_menu.on_phase(d)


func _on_lobby(d: Dictionary) -> void:
	_world.on_lobby(d)
	_hud.on_lobby(d)
	_menu.on_lobby(d)


func _on_fx(d: Dictionary) -> void:
	_fx.on_fx(d)
	_world.on_fx(d)
	_hud.on_fx(d)
	_sound.call("on_fx", d)


func _on_connection(connected: bool) -> void:
	# After a reconnect the server may have restarted: drop everything and wait for its state.
	if connected:
		_world.clear_round()
	_hud.on_connection(connected)
	_sound.call("on_connection", connected)


# --- input ------------------------------------------------------------------------------------

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and (event as InputEventKey).pressed and not (event as InputEventKey).echo:
		if (event as InputEventKey).keycode == KEY_F11:
			var fs: bool = DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN \
				or DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_EXCLUSIVE_FULLSCREEN
			DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED if fs else DisplayServer.WINDOW_MODE_FULLSCREEN)
			get_viewport().set_input_as_handled()


# --- per frame ---------------------------------------------------------------------------------

func _process(delta: float) -> void:
	_update_camera(delta)
	if _screenshot_path != "":
		_screenshot_in -= delta
		if _screenshot_in <= 0.0:
			var image: Image = get_viewport().get_texture().get_image()
			var err: Error = image.save_png(_screenshot_path)
			print("[Main] screenshot %s: %s" % [_screenshot_path, error_string(err)])
			_screenshot_path = ""
			get_tree().quit()


# --- environment --------------------------------------------------------------------------------

func _build_environment() -> void:
	var env: Environment = Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color("#2f5d3a")
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.85, 0.92, 1.0)
	env.ambient_light_energy = 0.5
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	env.glow_enabled = true
	env.glow_intensity = 0.5
	env.glow_strength = 1.0
	env.glow_bloom = 0.05
	env.glow_hdr_threshold = 1.0
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	env.set_glow_level(0, 0.0)
	env.set_glow_level(1, 1.0)
	env.set_glow_level(2, 1.0)
	env.set_glow_level(3, 0.6)
	env.set_glow_level(4, 0.3)
	var world_env: WorldEnvironment = WorldEnvironment.new()
	world_env.name = "WorldEnvironment"
	world_env.environment = env
	add_child(world_env)

	var sun: DirectionalLight3D = DirectionalLight3D.new()
	sun.name = "Sun"
	sun.rotation = Vector3(deg_to_rad(-60.0), deg_to_rad(30.0), 0.0)
	sun.light_energy = 0.9
	sun.light_color = Color(1.0, 0.95, 0.9)
	sun.shadow_enabled = true
	add_child(sun)


# --- camera framing -------------------------------------------------------------------------------

func _update_camera(delta: float) -> void:
	var vp: Vector2 = get_viewport().get_visible_rect().size
	var aspect: float = vp.x / maxf(vp.y, 1.0)
	var arena_fit: Vector4 = _fit(_arena.call("frame_points"), aspect)
	var goal_target: Vector3 = Vector3(arena_fit.x, 0.0, arena_fit.y)
	var goal_distance: float = arena_fit.z

	var players: PackedVector3Array = _world.focus_points()
	if not players.is_empty():
		var pts: PackedVector3Array = PackedVector3Array()
		for p: Vector3 in players:
			for corner: Vector3 in [Vector3(-1, 0, -1), Vector3(1, 0, -1), Vector3(-1, 0, 1), Vector3(1, 0, 1)]:
				pts.append(p + corner * PLAYER_PAD_M)
			pts.append(p + Vector3(0.0, 3.4, 0.0))
		var pf: Vector4 = _fit(pts, aspect)
		if pf.z < goal_distance:
			var shift: Vector3 = (Vector3(pf.x, 0.0, pf.y) - goal_target) * PLAYER_ZOOM
			goal_target += shift.limit_length(MAX_SHIFT_M)
			goal_distance = maxf(lerpf(goal_distance, pf.z, PLAYER_ZOOM), goal_distance * MIN_ZOOM_SHARE)

	if not _cam_initialized or delta <= 0.0:
		_cam_target = goal_target
		_cam_distance = goal_distance
		_cam_initialized = true
	else:
		var k: float = 1.0 - exp(-CAMERA_SMOOTH * delta)
		_cam_target = _cam_target.lerp(goal_target, k)
		_cam_distance = lerpf(_cam_distance, goal_distance, k)
	_camera.position = _cam_target + _basis.z * _cam_distance


## Smallest camera distance (and look-at point) that keeps every point on screen.
## Returns (target_x, target_z, distance, 0).
func _fit(points: PackedVector3Array, aspect: float) -> Vector4:
	if points.is_empty():
		return Vector4(0.0, 0.0, 30.0, 0.0)
	var tan_half: float = tan(deg_to_rad(FOV_DEG) * 0.5)
	var tan_v: float = tan_half * FIT_MARGIN_V
	var tan_h: float = tan_half * aspect * FIT_MARGIN
	var min_x: float = INF
	var max_x: float = -INF
	var sum_z: float = 0.0
	for p: Vector3 in points:
		min_x = minf(min_x, p.x)
		max_x = maxf(max_x, p.x)
		sum_z += p.z
	var tx: float = (min_x + max_x) * 0.5
	var tz: float = sum_z / float(points.size())
	var d: float = 30.0
	var sin_p: float = sin(deg_to_rad(PITCH_DEG))
	for _iter: int in range(5):
		d = _min_distance(points, Vector3(tx, 0.0, tz), tan_h, tan_v)
		# Balance top and bottom so the content is centred vertically.
		var lo: float = INF
		var hi: float = -INF
		var cam: Vector3 = Vector3(tx, 0.0, tz) + _basis.z * d
		var inv: Basis = _basis.inverse()
		for p: Vector3 in points:
			var v: Vector3 = inv * (p - cam)
			var s: float = v.y / maxf(-v.z, 0.01)
			lo = minf(lo, s)
			hi = maxf(hi, s)
		tz -= (hi + lo) * 0.5 * d / maxf(sin_p, 0.1)
	d = _min_distance(points, Vector3(tx, 0.0, tz), tan_h, tan_v)
	return Vector4(tx, tz, d, 0.0)


func _min_distance(points: PackedVector3Array, target: Vector3, tan_h: float, tan_v: float) -> float:
	var lo: float = 2.0
	var hi: float = 300.0
	var inv: Basis = _basis.inverse()
	for _i: int in range(28):
		var mid: float = (lo + hi) * 0.5
		var cam: Vector3 = target + _basis.z * mid
		var ok: bool = true
		for p: Vector3 in points:
			var v: Vector3 = inv * (p - cam)
			var depth: float = -v.z
			if depth <= 0.6 or absf(v.x) > tan_h * depth or absf(v.y) > tan_v * depth:
				ok = false
				break
		if ok:
			hi = mid
		else:
			lo = mid
	return hi
