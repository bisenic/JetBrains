extends Node3D
## Big screen root. Builds the scene (environment, camera, arena, world, fx, sound, HUD), wires Net signals to the
## views, frames the arena with the fixed camera, and handles F11 / fullscreen.
## The screen is a pure renderer: it only shows what the server sends.
##
## Keys: Enter = BEGIN MATCH in the lobby, Esc = operator menu (pause a round, back to the lobby, graphics quality,
## quit), F11 or Alt+Enter (Option+Return on a Mac, where F11 belongs to the system) = fullscreen.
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
##   --sun=<0..1>             start the sun at this point of its swing (0 = left, 0.5 = right), for screenshots
##   --replay=<file>          play a recording made by scripts/record-screen.ts instead of a server (net.gd)
##   --trailer=<shots.json>   film the trailer from a recording: see trailer.gd (with --trailer-part=<name>)
##   --graphics=low|high      graphics quality for this run (graphics.gd; the Esc menu switches it too)
##   --replay-from=<s>        with --replay: start this many seconds into the recorded round (net.gd)
##   --bench=<s>              measure the frame rate for this many seconds, print it and quit (bench.gd)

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

## The sun is not a day cycle: it only drifts slowly from the left of the arena to the right and back, so the
## shadows creep a little and the scene feels alive. Yaw 0 = sun straight behind the camera; negative = left.
## It stands a bit higher in the middle of the swing than at the ends, like the top of a short arc.
const SUN_YAW_LEFT_DEG: float = -40.0
const SUN_YAW_RIGHT_DEG: float = 40.0
## Fairly low, like late afternoon: long warm shadows (golden hour), still high enough to light the meadow.
const SUN_HEIGHT_ENDS_DEG: float = 36.0
const SUN_HEIGHT_MID_DEG: float = 46.0
## Seconds for one full swing left -> right -> left.
const SUN_PERIOD_S: float = 240.0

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
var _sun: DirectionalLight3D
var _sun_time: float = 0.0
## Only when filming the trailer (--trailer=...): it moves the camera instead of _update_camera.
const TrailerDirector = preload("res://scripts/trailer.gd")
var _trailer: TrailerDirector
const Bench = preload("res://scripts/bench.gd")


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

	# Esc: the operator's menu (pause the round, back to the lobby, quit).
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
	Net.time_jumped.connect(_world.on_time_jump)
	_start_trailer()
	if Bench.seconds() > 0.0:
		add_child(Bench.new())

	# Inside the editor's Game tab the window cannot go fullscreen, so do not ask for it there.
	if Config.fullscreen and DisplayServer.get_name() != "headless" and not Engine.is_embedded_in_editor():
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	get_viewport().size_changed.connect(_fit_render_scale)
	Graphics.changed.connect(_apply_graphics)
	_apply_graphics()
	_update_camera(0.0)


## Renders the 3D world with at most `pixels_3d` pixels (1080p on high, 720p on low: see graphics.gd) and lets
## FSR scale it up to the window, so a retina or 4K screen costs about as much as a 1080p one. The HUD is drawn
## at the window's own resolution and stays sharp.
func _fit_render_scale() -> void:
	var vp: Viewport = get_viewport()
	var px: Vector2i = get_window().size
	var share: float = clampf(sqrt(Graphics.num("pixels_3d") / maxf(float(px.x * px.y), 1.0)), Graphics.num("min_scale"), 1.0)
	# FSR only exists in the Forward+ and Mobile renderers; the OpenGL fallback scales with a plain filter.
	var fsr: bool = share < 0.99 and RenderingServer.get_current_rendering_method() != "gl_compatibility"
	vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_FSR if fsr else Viewport.SCALING_3D_MODE_BILINEAR
	vp.scaling_3d_scale = share if share < 0.99 else 1.0


## Sets everything the graphics quality decides (graphics.gd): at start and whenever the Esc menu switches it.
func _apply_graphics() -> void:
	var vp: Viewport = get_viewport()
	vp.msaa_3d = int(Graphics.num("msaa")) as Viewport.MSAA
	vp.screen_space_aa = Viewport.SCREEN_SPACE_AA_FXAA if Graphics.flag("fxaa") else Viewport.SCREEN_SPACE_AA_DISABLED
	_fit_render_scale()
	var env: Environment = ($WorldEnvironment as WorldEnvironment).environment
	env.ssao_enabled = Graphics.flag("ssao")
	env.glow_enabled = Graphics.flag("glow")
	var splits: int = int(Graphics.num("shadow_splits"))
	_sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS if splits >= 4 \
		else (DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS if splits == 2 else DirectionalLight3D.SHADOW_ORTHOGONAL)
	_sun.directional_shadow_blend_splits = splits >= 4
	_sun.directional_shadow_max_distance = Graphics.num("shadow_far")
	# The sun is a disc, not a point: shadow edges soften with distance from what casts them (high only).
	_sun.light_angular_distance = Graphics.num("sun_disc")
	RenderingServer.directional_shadow_atlas_set_size(int(Graphics.num("shadow_atlas")), true)
	RenderingServer.directional_soft_shadow_filter_set_quality(int(Graphics.num("shadow_soft")) as RenderingServer.ShadowQuality)
	_arena.call("set_grass_share", Graphics.num("grass"))


func _parse_args() -> void:
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--screenshot="):
			_screenshot_path = arg.trim_prefix("--screenshot=")
		elif arg.begins_with("--screenshot-delay="):
			_screenshot_in = float(arg.trim_prefix("--screenshot-delay="))
		elif arg.begins_with("--sun="):
			_sun_time = clampf(float(arg.trim_prefix("--sun=")), 0.0, 1.0) * SUN_PERIOD_S
		elif arg == "--hide-hud":
			_hide_hud = true
		elif arg == "--menu":
			get_tree().create_timer(1.5).timeout.connect(func() -> void: _menu.open())


## Filming the trailer: no HUD and no music (one track is laid over the cut film afterwards), and the director
## takes the camera.
func _start_trailer() -> void:
	var options: Dictionary = TrailerDirector.args()
	if options.is_empty():
		return
	_trailer = TrailerDirector.new()
	_trailer.name = "Trailer"
	add_child(_trailer)
	if not _trailer.setup(self, _camera, _world, options):
		push_error("[Main] the trailer could not start")
		get_tree().quit(1)
		return
	_hud.visible = false
	_sound.call("disable_music")
	# Some shots see past the edge of the world: a pale haze there, like the sky at the horizon.
	($WorldEnvironment as WorldEnvironment).environment.background_color = Color(0.84, 0.82, 0.76)


## The game's own framing, at once (a trailer shot that shows the game as it is played).
func snap_game_camera() -> void:
	_camera.basis = _basis
	_camera.fov = FOV_DEG
	_cam_initialized = false
	_update_camera(0.0)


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
		var key: InputEventKey = event
		if key.keycode == KEY_F11 or ((key.keycode == KEY_ENTER or key.keycode == KEY_KP_ENTER) and key.alt_pressed):
			var fs: bool = DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN \
				or DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_EXCLUSIVE_FULLSCREEN
			DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED if fs else DisplayServer.WINDOW_MODE_FULLSCREEN)
			get_viewport().set_input_as_handled()


# --- per frame ---------------------------------------------------------------------------------

func _process(delta: float) -> void:
	_update_camera(delta)
	_update_sun(delta)
	_arena.call("update_grass", _world.grass_movers(), delta)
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
	# Ambient light comes from a sky (blue from above, a little green bounce from below) instead of one flat
	# colour, so faces turned up, sideways and down get different light, as outdoors.
	var sky_mat: ProceduralSkyMaterial = ProceduralSkyMaterial.new()
	sky_mat.sky_top_color = Color(0.5, 0.6, 0.74)
	sky_mat.sky_horizon_color = Color(0.84, 0.82, 0.76)
	sky_mat.ground_horizon_color = Color(0.58, 0.6, 0.42)
	sky_mat.ground_bottom_color = Color(0.2, 0.3, 0.14)
	var sky: Sky = Sky.new()
	sky.sky_material = sky_mat
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_sky_contribution = 1.0
	env.ambient_light_energy = 0.55
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	# Contact shadows: darker where grass meets the ground, at the foot of rocks, trees and fighters.
	# On or off with the graphics quality (_apply_graphics), like the glow below.
	env.ssao_radius = 1.2
	env.ssao_intensity = 1.0
	env.ssao_power = 1.1
	env.ssao_detail = 0.5
	env.ssao_light_affect = 0.15
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = 1.0
	env.tonemap_white = 6.0
	env.adjustment_enabled = true
	env.adjustment_contrast = 1.15
	env.adjustment_saturation = 1.12
	# A light warm haze: the air between the camera and the ground catches the golden sun.
	env.fog_enabled = true
	env.fog_mode = Environment.FOG_MODE_EXPONENTIAL
	env.fog_light_color = Color(0.98, 0.84, 0.6)
	env.fog_light_energy = 0.4
	env.fog_sun_scatter = 0.35
	env.fog_density = 0.0012
	env.fog_sky_affect = 0.0
	env.glow_intensity = 0.5
	env.glow_strength = 1.0
	env.glow_bloom = 0.0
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

	_sun = DirectionalLight3D.new()
	_sun.name = "Sun"
	# Golden late-afternoon sun, not too strong.
	_sun.light_energy = 1.35
	_sun.light_color = Color(1.0, 0.78, 0.5)
	_sun.shadow_enabled = true
	_sun.shadow_bias = 0.03
	_sun.shadow_normal_bias = 1.0
	_sun.shadow_blur = 1.0
	# How many cascades, how far and how soft: the graphics quality decides (_apply_graphics).
	add_child(_sun)
	_update_sun(0.0)


## Moves the sun along its slow left-right swing (see SUN_*).
func _update_sun(delta: float) -> void:
	_sun_time = fmod(_sun_time + delta, SUN_PERIOD_S)
	# -cos: starts on the left, eases in and out at the ends.
	var s: float = -cos(_sun_time / SUN_PERIOD_S * TAU) * 0.5 + 0.5
	var yaw: float = lerpf(SUN_YAW_LEFT_DEG, SUN_YAW_RIGHT_DEG, s)
	var height: float = lerpf(SUN_HEIGHT_ENDS_DEG, SUN_HEIGHT_MID_DEG, sin(s * PI))
	# The light shines along its -z: pitch it down by the sun's height, then turn it so the sun stands
	# at `yaw` (to the right of the camera for a positive yaw).
	_sun.rotation = Vector3(deg_to_rad(-height), deg_to_rad(yaw), 0.0)


# --- camera framing -------------------------------------------------------------------------------

func _update_camera(delta: float) -> void:
	if _trailer != null and _trailer.owns_camera():
		return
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


## The camera sits at target + basis.z * d. A point at v (camera axes, seen from the target) is `d - v.z` in
## front of it, and is on screen when that depth is at least 0.6 and |v.x|, |v.y| fit in the view at that depth.
## So each point asks for a smallest d, and the largest of those is the answer (between 2 and 300 m).
func _min_distance(points: PackedVector3Array, target: Vector3, tan_h: float, tan_v: float) -> float:
	var inv: Basis = _basis.inverse()
	var d: float = 2.0
	for p: Vector3 in points:
		var v: Vector3 = inv * (p - target)
		d = maxf(d, v.z + maxf(0.6, maxf(absf(v.x) / tan_h, absf(v.y) / tan_v)))
	return minf(d, 300.0)
