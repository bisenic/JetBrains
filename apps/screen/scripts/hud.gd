class_name Hud
extends CanvasLayer
## The lobby (attract) stays until the operator starts the round from the Esc menu (menu.gd).
## 2D layer: round timer, scoreboard, join QR + URL, connection status, and the full-screen
## lobby / vote / pick / results / tip screens with huge text (readable from 10 m).
## Modes: the mode name heading the scoreboard, per-mode vote rows, team results (Merge Conflict, Production Bug,
## Bug Swarm) read from `roundEnd.teams`. Nothing here decides a winner: it only words the payload.
## Layout is designed for 1920x1080; the project stretches canvas items to any resolution.

const QR_PATH: String = "/qr.png"
## Dark tint over the blurred arena (see BLUR_SHADER): lighter than before, the blur keeps the text readable.
const BG: Color = Color(0.03, 0.02, 0.07, 0.66)
const BLUR_SHADER: Shader = preload("res://shaders/backdrop_blur.gdshader")
## Rounded cartoon display face for the big titles; JetBrains Mono for anything that reads as code.
const TITLE_FONT: Font = preload("res://fonts/LilitaOne-Regular.ttf")
const MONO_FONT: Font = preload("res://fonts/JetBrainsMono-ExtraBold.ttf")
## Fredoka (variable, set to SemiBold) for the smaller running text: rounded like the titles, easy to read.
const BODY_FONT_FILE: FontFile = preload("res://fonts/Fredoka.ttf")
const READY_COLOR: Color = Color("#21d789")
## Lobby tagline, written as code with syntax colours (one colour per step).
const TAGLINE_BBCODE: String = "[color=#8be9fd]scan[/color][color=#b9b3d6]()[/color]" \
		+ "[color=#6f6a8f] → [/color][color=#c3a6ff]draw[/color][color=#b9b3d6]()[/color]" \
		+ "[color=#6f6a8f] → [/color][color=#ff7a9a]smash[/color][color=#b9b3d6]()[/color]"
const ACCENT: Color = Color("#fe2857")
const ACCENT2: Color = Color("#fc801d")
const ACCENT3: Color = Color("#7f52ff")
const TEXT: Color = Color("#ffffff")
const DIM: Color = Color("#b9b3d6")
const TITLE_SIZE: int = 150
const FPS_SIZE: int = 18
## Seconds between updates of the FPS readout, so the number can be read.
const FPS_REFRESH_S: float = 0.5

var world: WorldView

var _phase: String = ""
var _phase_ends_at: float = 0.0
var _mode: String = ""
var _event_name: String = ""
var _join_url: String = ""
var _lobby_players: Array = []
var _votes: Dictionary = {}
var _ranking: Array = []
var _teams: Array = []             ## roundEnd.teams (winner first), empty outside team modes
var _round_mode: String = ""       ## mode of the round being played / just played
var _round_players: Dictionary = {}  ## id -> last snapshot player, frozen at roundEnd (colours, team, scale)
var _kos: Dictionary = {}          ## display name -> KOs this round (tallied from `ko` fx, display only)
var _squashed: int = 0             ## Bug Swarm: bugs squashed this round (tallied from `ko` fx, display only)
var _tip: String = ""

var _qr_texture: Texture2D
var _http: HTTPRequest
var _qr_retry_s: float = 0.0

var _timer: Label
var _scoreboard: VBoxContainer
var _corner: VBoxContainer
var _corner_qr: TextureRect
var _corner_url: Label
var _status: Label
var _fps: Label                    ## small frames-per-second readout, bottom right, for the operator
var _fps_refresh: float = 0.0
var _overlay: Control
var _title: Label
var _subtitle: Label
var _tagline: RichTextLabel        ## lobby only: `scan() → draw() → smash()` in the mono font
var _begin_row: HBoxContainer      ## lobby only: BEGIN MATCH (or Enter) + the auto-start countdown
var _begin: Button
var _start_in: Label
var _body: Label
var _list: VBoxContainer           ## vote rows / results rows (coloured), shown instead of `_body`
var _big_qr_box: VBoxContainer
var _big_qr: TextureRect
var _big_url: Label
var _countdown: Label
var _scoreboard_refresh: float = 0.0
var _phase_box: HBoxContainer      ## title/text column + the big QR
var _stage: HBoxContainer          ## lobby_stage.gd: the players' fighters on pedestals (lobby only)


func _ready() -> void:
	layer = 10
	var root: Control = Control.new()
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)

	# --- in-game HUD -------------------------------------------------------------
	_timer = _label(96, TEXT, 12)
	_timer.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_timer.set_anchors_and_offsets_preset(Control.PRESET_CENTER_TOP)
	_timer.offset_left = -200
	_timer.offset_right = 200
	_timer.offset_top = 16
	_timer.offset_bottom = 136
	root.add_child(_timer)

	_scoreboard = VBoxContainer.new()
	_scoreboard.position = Vector2(32, 28)
	_scoreboard.add_theme_constant_override("separation", 6)
	root.add_child(_scoreboard)

	_corner = VBoxContainer.new()
	_corner.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT)
	_corner.offset_left = -300
	_corner.offset_right = -24
	_corner.offset_top = 24
	_corner.offset_bottom = 340
	_corner.alignment = BoxContainer.ALIGNMENT_BEGIN
	root.add_child(_corner)
	var scan: Label = _label(34, TEXT, 8)
	scan.text = "Scan to join"
	scan.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_corner.add_child(scan)
	_corner_qr = _qr_rect(260)
	_corner.add_child(_corner_qr)
	_corner_url = _label(24, DIM, 6)
	_corner_url.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_corner.add_child(_corner_url)

	_status = _label(30, ACCENT2, 8)
	_status.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	_status.offset_left = 24
	_status.offset_top = -60
	_status.offset_right = 1400
	_status.offset_bottom = -16
	root.add_child(_status)

	# --- full-screen phase screens -------------------------------------------------------
	_overlay = Control.new()
	_overlay.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_overlay.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(_overlay)
	var blur: ColorRect = ColorRect.new()
	var blur_mat: ShaderMaterial = ShaderMaterial.new()
	blur_mat.shader = BLUR_SHADER
	blur.material = blur_mat
	blur.mouse_filter = Control.MOUSE_FILTER_IGNORE
	blur.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_overlay.add_child(blur)
	var bg: ColorRect = ColorRect.new()
	bg.color = BG
	bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_overlay.add_child(bg)

	var hbox: HBoxContainer = HBoxContainer.new()
	hbox.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	hbox.offset_left = 110
	hbox.offset_right = -110
	hbox.offset_top = 70
	hbox.offset_bottom = -90
	hbox.add_theme_constant_override("separation", 80)
	_overlay.add_child(hbox)
	_phase_box = hbox

	_stage = preload("res://scripts/lobby_stage.gd").new()
	_stage.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	_stage.offset_top = -590
	_stage.offset_bottom = -70
	_stage.visible = false
	_overlay.add_child(_stage)

	var text_col: VBoxContainer = VBoxContainer.new()
	text_col.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	text_col.alignment = BoxContainer.ALIGNMENT_CENTER
	text_col.add_theme_constant_override("separation", 26)
	hbox.add_child(text_col)
	_title = _label(TITLE_SIZE, TEXT, 18)
	_title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_title.label_settings.font = TITLE_FONT
	# Hard drop shadow under the outline: the sticker look of a cartoon logo.
	_title.label_settings.shadow_size = 18
	_title.label_settings.shadow_color = Color(0, 0, 0, 0.5)
	_title.label_settings.shadow_offset = Vector2(0, 10)
	text_col.add_child(_title)
	_subtitle = _label(64, ACCENT2, 10)
	_subtitle.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	text_col.add_child(_subtitle)
	_tagline = RichTextLabel.new()
	_tagline.bbcode_enabled = true
	_tagline.fit_content = true
	_tagline.scroll_active = false
	_tagline.autowrap_mode = TextServer.AUTOWRAP_OFF
	_tagline.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_tagline.add_theme_font_override("normal_font", MONO_FONT)
	_tagline.add_theme_font_size_override("normal_font_size", 58)
	_tagline.add_theme_constant_override("outline_size", 10)
	_tagline.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.85))
	_tagline.text = TAGLINE_BBCODE
	_tagline.visible = false
	text_col.add_child(_tagline)
	_countdown = _label(84, ACCENT, 12)
	text_col.add_child(_countdown)
	_body = _label(56, TEXT, 10)
	_body.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	text_col.add_child(_body)
	_list = VBoxContainer.new()
	_list.add_theme_constant_override("separation", 6)
	text_col.add_child(_list)

	# Lobby: start now without waiting for the countdown (the server still checks there are enough ready players).
	_begin_row = HBoxContainer.new()
	_begin_row.add_theme_constant_override("separation", 36)
	_begin_row.visible = false
	text_col.add_child(_begin_row)
	_begin = Button.new()
	_begin.text = "BEGIN MATCH"
	_begin.focus_mode = Control.FOCUS_NONE  # Enter is handled in _unhandled_input, never twice
	_begin.custom_minimum_size = Vector2(440, 104)
	_begin.add_theme_font_override("font", TITLE_FONT)
	_begin.add_theme_font_size_override("font_size", 58)
	for state: String in ["font_color", "font_hover_color", "font_pressed_color"]:
		_begin.add_theme_color_override(state, TEXT)
	_begin.add_theme_constant_override("outline_size", 10)
	_begin.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.55))
	_begin.add_theme_stylebox_override("normal", _button_box(ACCENT, Color(1, 1, 1, 0.9)))
	_begin.add_theme_stylebox_override("hover", _button_box(ACCENT.lightened(0.15), TEXT))
	_begin.add_theme_stylebox_override("pressed", _button_box(ACCENT.darkened(0.2), TEXT))
	_begin.pressed.connect(_on_begin)
	_begin_row.add_child(_begin)
	_start_in = _label(54, TEXT, 10)
	_start_in.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_start_in.size_flags_vertical = Control.SIZE_FILL
	_begin_row.add_child(_start_in)

	_big_qr_box = VBoxContainer.new()
	_big_qr_box.alignment = BoxContainer.ALIGNMENT_CENTER
	_big_qr_box.add_theme_constant_override("separation", 18)
	hbox.add_child(_big_qr_box)
	_big_qr = _qr_rect(560)
	_big_qr_box.add_child(_big_qr)
	_big_url = _label(40, TEXT, 8)
	_big_url.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_big_qr_box.add_child(_big_url)

	_fps = _label(FPS_SIZE, DIM, 4)
	_fps.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_fps.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	_fps.offset_left = -200
	_fps.offset_top = -40
	_fps.offset_right = -14
	_fps.offset_bottom = -10
	root.add_child(_fps)

	# QR corner, status line and FPS stay on top of the phase screens.
	root.move_child(_corner, -1)
	root.move_child(_status, -1)
	root.move_child(_fps, -1)

	_http = HTTPRequest.new()
	_http.timeout = 5.0
	add_child(_http)
	_http.request_completed.connect(_on_qr_loaded)

	_show_phase()


# --- events ------------------------------------------------------------------------------

func on_config(d: Dictionary) -> void:
	_event_name = str(d.get("eventName", ""))
	_join_url = str(d.get("joinUrl", ""))
	# Sent again whenever the join address changes (the public link came up or went away): the QR follows.
	var shown: String = _join_url.trim_prefix("http://").trim_prefix("https://")
	_fit_url(_corner_url, shown, 24, 22)
	_fit_url(_big_url, shown, 40, 28)
	_request_qr()
	_show_phase()


func on_phase(d: Dictionary) -> void:
	var phase: String = str(d.get("phase", ""))
	_phase_ends_at = float(d.get("endsAt", 0.0))
	_mode = str(d.get("mode", "")) if d.get("mode") != null else ""
	if _mode != "" and phase != Protocol.PHASE_VOTE:
		_round_mode = _mode
	if phase == Protocol.PHASE_PLAYING and _phase != Protocol.PHASE_PLAYING:
		_kos.clear()
		_squashed = 0
	if phase == Protocol.PHASE_TIP:
		var winner_char: String = ""
		if not _ranking.is_empty() and _ranking[0] is Dictionary:
			winner_char = str((_ranking[0] as Dictionary).get("character", ""))
		_tip = Config.tip_for(winner_char)
	_phase = phase
	_show_phase()


func on_lobby(d: Dictionary) -> void:
	var list: Variant = d.get("players", [])
	_lobby_players = list if list is Array else []
	var votes: Variant = d.get("votes", {})
	_votes = votes if votes is Dictionary else {}
	_show_phase()


func on_round_end(d: Dictionary) -> void:
	var list: Variant = d.get("ranking", [])
	_ranking = list if list is Array else []
	var teams: Variant = d.get("teams", [])
	_teams = teams if teams is Array else []
	_round_players = world.last_players.duplicate() if world != null else {}
	_show_phase()


func on_fx(d: Dictionary) -> void:
	# Display-only KO tally for the scoreboard (the snapshot carries no score yet).
	# A `ko` can name a Bug Swarm bug as the victim (`playerId` = "bug12", `text` = who squashed it), and a
	# player KO'd by a bug has `text` = "Bug": only people who knock out an enemy count.
	if str(d.get("type", "")) == Protocol.FX_KO and d.get("text") != null:
		var killer: String = str(d.get("text"))
		var victim: String = str(d.get("playerId", "")) if d.get("playerId") != null else ""
		var victim_is_player: bool = world == null or victim == "" or world.is_player(victim)
		if not victim_is_player:
			_squashed += 1
		elif world != null and world.has_enemies:
			return  # Bug Swarm is co-op: a person can only be knocked out by a bug
		if killer != "":
			_kos[killer] = int(_kos.get(killer, 0)) + 1


func on_connection(up: bool) -> void:
	if up:
		_request_qr()


# --- per frame --------------------------------------------------------------------------

func _process(delta: float) -> void:
	_fps_refresh -= delta
	if _fps_refresh <= 0.0:
		_fps_refresh = FPS_REFRESH_S
		_fps.text = "%d FPS" % roundi(Engine.get_frames_per_second())

	if Net.connected:
		_status.text = "  ·  ".join(Config.warnings)  # data/config problems for the operator, normally empty
	elif ServerHost.message != "":
		_status.text = ServerHost.message  # "Starting server...", or why it could not be started
	else:
		_status.text = "Connecting to %s ...  (next try in %.0f s)" % [Net.url, ceilf(Net.retry_in_s)]

	var playing: bool = _phase == Protocol.PHASE_PLAYING
	_timer.visible = playing and world != null and world.time_left_ms >= 0.0
	if _timer.visible:
		# `endsAt` 0 = a round without a time limit (Bug Swarm): `timeLeft` is then the time played, counting up.
		var endless: bool = _phase_ends_at <= 0.0
		var ms: float = world.time_left_ms / 1000.0
		var secs: int = int(floor(ms)) if endless else int(ceil(ms))
		_timer.text = "%d:%02d" % [secs / 60, secs % 60]
		_timer.label_settings.font_color = ACCENT if secs <= 10 and not endless else TEXT

	if _overlay.visible and _phase == Protocol.PHASE_RESULTS:
		_countdown.text = _rematch_text()
	elif _overlay.visible and _phase_ends_at > 0.0 and _phase != Protocol.PHASE_ATTRACT:
		var left: float = (_phase_ends_at - Net.server_now_ms()) / 1000.0
		_countdown.text = "%d" % int(ceil(left)) if left > 0.0 else ""
	else:
		_countdown.text = ""

	if _begin_row.visible:
		# The attract `endsAt` is the auto-start: everybody here is ready (see PROTOCOL.md).
		var auto_left: float = (_phase_ends_at - Net.server_now_ms()) / 1000.0 if _phase_ends_at > 0.0 else 0.0
		if auto_left > 0.0:
			_start_in.text = "starting in %d" % int(ceil(auto_left))
			_start_in.label_settings.font_color = TEXT
		else:
			_start_in.text = "or press Enter"
			_start_in.label_settings.font_color = DIM

	_scoreboard_refresh -= delta
	if _scoreboard_refresh <= 0.0:
		_scoreboard_refresh = 0.25
		_refresh_scoreboard()

	if _qr_texture == null and Net.connected:
		_qr_retry_s -= delta
		if _qr_retry_s <= 0.0:
			_request_qr()


func _refresh_scoreboard() -> void:
	for c: Node in _scoreboard.get_children():
		c.queue_free()
	_scoreboard.visible = _phase == Protocol.PHASE_PLAYING and world != null
	if not _scoreboard.visible:
		return
	# The mode name heads the scoreboard (top left, clear of the timer and the arena's back edge).
	if _round_mode != "":
		var mode: Label = _label(36, DIM, 8)
		mode.text = Config.mode_name(_round_mode).to_upper()
		_scoreboard.add_child(mode)
	if world.has_enemies:
		var swarm: Label = _label(40, ACCENT2, 8)
		swarm.text = "Bugs squashed  %d" % _squashed
		_scoreboard.add_child(swarm)
	var rows: Array = []
	for id: String in world.current_players:
		var p: Dictionary = world.current_players[id]
		var pname: String = world.display_name(id, str(p.get("character", "")))
		var big: bool = p.get("scale") != null and float(p.get("scale")) > 1.0
		rows.append({ "name": pname + ("  (Bug)" if big else ""), "color": WorldView.parse_color(p.get("color", "#fff")),
			"hp": float(p.get("hp", 0.0)), "maxHp": float(p.get("maxHp", 1.0)),
			"team": int(p.get("team")) if p.get("team") != null else -1,
			"dead": str(p.get("state", "")) == Protocol.STATE_DEAD, "kos": int(_kos.get(pname, 0)) })
	# Team modes: teammates stay together; within a team (or free for all) most KOs first.
	rows.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		if int(a["team"]) != int(b["team"]):
			return int(a["team"]) < int(b["team"])
		return int(a["kos"]) > int(b["kos"]) if int(a["kos"]) != int(b["kos"]) else str(a["name"]) < str(b["name"]))
	for r: Dictionary in rows:
		var row: HBoxContainer = HBoxContainer.new()
		row.add_theme_constant_override("separation", 14)
		var swatch: ColorRect = ColorRect.new()
		swatch.color = r["color"]
		swatch.custom_minimum_size = Vector2(22, 40)
		row.add_child(swatch)
		var n: Label = _label(40, TEXT if not r["dead"] else DIM, 8)
		n.text = str(r["name"])
		n.custom_minimum_size = Vector2(250, 0)
		n.clip_text = true
		row.add_child(n)
		var bar: ProgressBar = ProgressBar.new()
		bar.show_percentage = false
		bar.custom_minimum_size = Vector2(140, 18)
		bar.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		bar.max_value = maxf(1.0, float(r["maxHp"]))
		bar.value = float(r["hp"])
		var fill: StyleBoxFlat = StyleBoxFlat.new()
		fill.bg_color = r["color"]
		bar.add_theme_stylebox_override("fill", fill)
		var back: StyleBoxFlat = StyleBoxFlat.new()
		back.bg_color = Color(0, 0, 0, 0.6)
		bar.add_theme_stylebox_override("background", back)
		row.add_child(bar)
		var k: Label = _label(40, ACCENT2, 8)
		k.text = "KO %d" % int(r["kos"])
		row.add_child(k)
		_scoreboard.add_child(row)


# --- phase screens -----------------------------------------------------------------------

func _show_phase() -> void:
	if _title == null:
		return
	var playing: bool = _phase == Protocol.PHASE_PLAYING
	_overlay.visible = not playing
	_corner.visible = _phase != Protocol.PHASE_ATTRACT and _phase != ""
	_big_qr_box.visible = false
	_stage.visible = false
	_phase_box.offset_top = 70
	_phase_box.offset_bottom = -90
	_big_qr.custom_minimum_size = Vector2(560, 560)
	_subtitle.visible = true
	_tagline.visible = false
	_begin_row.visible = false
	_countdown.visible = true
	_title.label_settings.font_color = TEXT
	_title.label_settings.font_size = TITLE_SIZE
	for c: Node in _list.get_children():
		_list.remove_child(c)
		c.queue_free()
	_body.visible = true
	match _phase:
		Protocol.PHASE_VOTE:
			# Up to four modes with a description each: a smaller title and no subtitle so they all fit.
			_title.text = "VOTE ON YOUR PHONE!"
			_title.label_settings.font_size = 110
			_subtitle.visible = false
			_body.text = ""
			_body.visible = false
			_build_vote_rows()
		Protocol.PHASE_PICK:
			_title.text = "PICK YOUR FIGHTER"
			_subtitle.text = Config.mode_name(_mode) + ("  ·  " + Config.mode_description(_mode) if Config.mode_description(_mode) != "" else "") if _mode != "" else ""
			_body.text = _pick_text()
		Protocol.PHASE_PLAYING:
			pass
		Protocol.PHASE_RESULTS:
			var headline: Dictionary = _team_headline()
			if headline.is_empty():
				_title.text = "ROUND OVER"
				_subtitle.text = _winner_text()
			else:
				_title.text = str(headline["title"])
				_title.label_settings.font_color = headline["color"]
				_subtitle.text = str(headline["subtitle"])
			_body.text = ""
			_body.visible = false
			_build_ranking_rows()
		Protocol.PHASE_TIP:
			_title.text = "PRO TIP"
			var headline: Dictionary = _team_headline()
			_subtitle.text = _winner_text() if headline.is_empty() else str(headline["title"])
			_body.text = _tip
		_:
			_title.text = _event_name if _event_name != "" else str(Config.event.get("eventName", "Syntax Brawl"))
			_subtitle.visible = false
			_tagline.visible = true
			_body.text = _attract_text()
			_body.visible = _body.text != ""
			_begin_row.visible = _can_begin()
			_countdown.visible = false  # the lobby's countdown sits next to BEGIN MATCH
			_big_qr_box.visible = true
			# With people in the lobby the text and the QR move up: the fighters line up along the bottom.
			if not _lobby_players.is_empty():
				_stage.visible = true
				_phase_box.offset_top = 30
				_phase_box.offset_bottom = -600
				_big_qr.custom_minimum_size = Vector2(330, 330)
				_title.label_settings.font_size = 104
				_tagline.visible = false
			_stage.call("update_players", _lobby_players)


## Results wait for the players: how many of them asked for a rematch (`lobby.players[].again`).
func _rematch_text() -> String:
	var players: int = 0
	var again: int = 0
	for p: Variant in _lobby_players:
		if p is Dictionary and (p as Dictionary).get("playing") == true:
			players += 1
			if (p as Dictionary).get("again") == true:
				again += 1
	return "Play again?  %d / %d" % [again, players] if players > 0 else ""


func _attract_text() -> String:
	if _lobby_players.is_empty():
		return ""  # the big QR speaks for itself
	var ready: int = _ready_count()
	var need: int = Config.min_players_to_start()
	if ready == 0:
		return "Pick a fighter and tap READY on your phone"
	if ready < _lobby_players.size():
		return "%d of %d ready, waiting for the rest" % [ready, _lobby_players.size()]
	if ready < need:
		return "Everyone's ready! Waiting for %d more %s" % [need - ready, "player" if need - ready == 1 else "players"]
	return "Everyone's ready!"


func _ready_count() -> int:
	var ready: int = 0
	for p: Variant in _lobby_players:
		if p is Dictionary and (p as Dictionary).get("ready") == true:
			ready += 1
	return ready


## BEGIN MATCH shows only when the server would accept `start`: enough ready players (the rest sit it out).
func _can_begin() -> bool:
	return Net.connected and not _lobby_players.is_empty() and _ready_count() >= Config.min_players_to_start()


func _on_begin() -> void:
	if _begin_row.visible:
		Net.send_start()


## Enter on the big screen = BEGIN MATCH. While the Esc menu is open its focused button takes Enter first.
func _unhandled_input(event: InputEvent) -> void:
	var key: InputEventKey = event as InputEventKey
	if key == null or not key.pressed or key.echo:
		return
	if (key.keycode == KEY_ENTER or key.keycode == KEY_KP_ENTER) and _begin_row.visible and _overlay.visible:
		get_viewport().set_input_as_handled()
		_on_begin()


## One row per mode in `lobby.votes`: name, live vote count, and the one-line description from data/modes.json.
## `lobby.votes` lists every mode (0 for the ones not offered), so this keeps the enabled ones that have room
## for the people here, plus any mode that has a vote (see the report: the screen does not get `voteStart`).
func _build_vote_rows() -> void:
	var ids: Array = []
	var enabled: Variant = Config.event.get("enabledModes", [])
	var players: int = _lobby_players.size()
	var source: Array = _votes.keys() if not _votes.is_empty() else (enabled if enabled is Array else [])
	for id: Variant in source:
		var mode: Variant = Config.modes.get(str(id))
		var min_players: int = int((mode as Dictionary).get("minPlayers", 0)) if mode is Dictionary else 0
		var votes: int = int(_votes.get(id, 0))
		var allowed: bool = not enabled is Array or (enabled as Array).is_empty() or (enabled as Array).has(str(id))
		if votes > 0 or (allowed and players >= min_players):
			ids.append(str(id))
	_list.add_theme_constant_override("separation", 18)
	for id: String in ids:
		var votes: int = int(_votes.get(id, 0))
		var box: VBoxContainer = VBoxContainer.new()
		box.add_theme_constant_override("separation", 0)
		_list.add_child(box)
		var row: HBoxContainer = HBoxContainer.new()
		row.add_theme_constant_override("separation", 28)
		var n: Label = _label(54, TEXT, 10)
		n.text = Config.mode_name(id)
		n.custom_minimum_size = Vector2(560, 0)
		row.add_child(n)
		var count: Label = _label(54, ACCENT2 if votes > 0 else DIM, 10)
		count.text = ("%d vote%s" % [votes, "" if votes == 1 else "s"]) if votes > 0 else "–"
		row.add_child(count)
		box.add_child(row)
		var desc: String = Config.mode_description(id)
		if desc != "":
			var dl: Label = _label(34, DIM, 6)
			dl.text = desc
			dl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
			box.add_child(dl)


func _pick_text() -> String:
	var lines: PackedStringArray = PackedStringArray()
	for p: Variant in _lobby_players:
		if not p is Dictionary:
			continue
		var d: Dictionary = p
		var ch: Variant = d.get("character")
		lines.append("%s → %s" % [str(d.get("name", "?")), Config.character_name(str(ch)) if ch != null and str(ch) != "" else "choosing..."])
	return "\n".join(lines)


func _winner_text() -> String:
	if _ranking.is_empty() or not _ranking[0] is Dictionary:
		return ""
	var w: Dictionary = _ranking[0]
	return "Winner: %s (%s)" % [str(w.get("name", "?")), Config.character_name(str(w.get("character", "")))]


## Team result wording, read from `roundEnd.teams` (winner first) and the last snapshot. Empty = no teams.
## Returns { title, subtitle, color }.
func _team_headline() -> Dictionary:
	if _teams.is_empty() or not _teams[0] is Dictionary:
		return {}
	var first: Dictionary = _teams[0]
	var first_team: int = int(first.get("team", 0))
	match _round_mode:
		Protocol.MODE_BUG_SWARM:
			var kos: int = int(first.get("kos", 0))
			return { "title": "SWARM SCORE %d" % int(first.get("score", 0)),
				"subtitle": "%d bug%s squashed together" % [kos, "" if kos == 1 else "s"], "color": ACCENT2 }
		Protocol.MODE_PRODUCTION_BUG:
			# The Bug is the player with `scale` in the last snapshot.
			var bug_id: String = ""
			for id: String in _round_players:
				var p: Dictionary = _round_players[id]
				if p.get("scale") != null and float(p.get("scale")) > 1.0:
					bug_id = id
			if bug_id != "" and _team_of(bug_id) == first_team:
				return { "title": "THE BUG SURVIVED", "subtitle": "%s held the hunters off" % _name_of(bug_id),
					"color": ACCENT }
			# No Bug in the last snapshot means it left: the hunters win (the server also says so in `teams`).
			return { "title": "BUG SQUASHED", "subtitle": "The hunters win" if bug_id == "" else
				"The hunters beat %s" % _name_of(bug_id), "color": ACCENT2 }
	var parts: PackedStringArray = PackedStringArray()
	for t: Variant in _teams:
		if t is Dictionary:
			var team: int = int((t as Dictionary).get("team", 0))
			parts.append("%s  %d KO" % [_team_name(team).capitalize(), int((t as Dictionary).get("kos", 0))])
	# Same KOs and score on both rows: the server still lists one first, but the audience saw a draw.
	if _teams.size() > 1 and _teams[1] is Dictionary:
		var second: Dictionary = _teams[1]
		if int(second.get("kos", -1)) == int(first.get("kos", 0)) and int(second.get("score", -1)) == int(first.get("score", 0)):
			return { "title": "DRAW", "subtitle": "   ·   ".join(parts), "color": TEXT }
	return { "title": "TEAM %s WINS" % _team_name(first_team), "subtitle": "   ·   ".join(parts),
		"color": _team_color(first_team).lerp(Color.WHITE, 0.1) }


## Ranking rows: colour swatch (the player's colour in the last snapshot), name, character, KOs, points.
func _build_ranking_rows() -> void:
	_list.add_theme_constant_override("separation", 6)
	var i: int = 1
	for r: Variant in _ranking:
		if not r is Dictionary:
			continue
		var d: Dictionary = r
		var id: String = str(d.get("id", ""))
		var p: Dictionary = _round_players.get(id, {})
		var row: HBoxContainer = HBoxContainer.new()
		row.add_theme_constant_override("separation", 18)
		var swatch: ColorRect = ColorRect.new()
		swatch.color = WorldView.parse_color(p.get("color", "#b9b3d6"))
		swatch.custom_minimum_size = Vector2(26, 54)
		swatch.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(swatch)
		var big: bool = p.get("scale") != null and float(p.get("scale")) > 1.0
		var l: Label = _label(54, TEXT, 10)
		l.text = "%d.  %s%s   %s   KO %d   %d pts" % [i, str(d.get("name", "?")), "  (Bug)" if big else "",
			Config.character_name(str(d.get("character", ""))), int(d.get("kos", 0)), int(d.get("score", 0))]
		row.add_child(l)
		_list.add_child(row)
		i += 1
		if i > 6:
			break


func _team_of(id: String) -> int:
	var p: Dictionary = _round_players.get(id, {})
	if p.get("team") != null:
		return int(p.get("team"))
	for r: Variant in _ranking:
		if r is Dictionary and str((r as Dictionary).get("id", "")) == id and (r as Dictionary).get("team") != null:
			return int((r as Dictionary).get("team"))
	return -1


func _name_of(id: String) -> String:
	for r: Variant in _ranking:
		if r is Dictionary and str((r as Dictionary).get("id", "")) == id:
			return str((r as Dictionary).get("name", id))
	return world.display_name(id, "") if world != null else id


## The colour the team's players wore (in Merge Conflict that is the team colour).
func _team_color(team: int) -> Color:
	for id: String in _round_players:
		if _team_of(id) == team:
			return WorldView.parse_color((_round_players[id] as Dictionary).get("color", "#ffffff"))
	return TEXT


## "BLUE", "ORANGE"... from the team's colour, so the words match what the audience saw.
func _team_name(team: int) -> String:
	var c: Color = _team_color(team)
	if c == TEXT:
		return "%d" % (team + 1)
	if c.s < 0.2:
		return "WHITE" if c.v > 0.7 else "GREY"
	var h: float = c.h * 360.0
	if h < 15.0 or h >= 345.0:
		return "RED"
	if h < 45.0:
		return "ORANGE"
	if h < 70.0:
		return "YELLOW"
	if h < 170.0:
		return "GREEN"
	if h < 255.0:
		return "BLUE"
	if h < 290.0:
		return "PURPLE"
	return "PINK"


# --- QR ----------------------------------------------------------------------------------------

func _request_qr() -> void:
	_qr_retry_s = 3.0
	if _http == null or _http.get_http_client_status() != HTTPClient.STATUS_DISCONNECTED:
		return
	_http.request(Net.http_url(QR_PATH))


func _on_qr_loaded(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or code != 200:
		push_warning("[Hud] QR request failed: result=%d code=%d" % [result, code])
		return
	var image: Image = Image.new()
	if image.load_png_from_buffer(body) != OK:
		push_warning("[Hud] QR is not a PNG")
		return
	_qr_texture = ImageTexture.create_from_image(image)
	_corner_qr.texture = _qr_texture
	_big_qr.texture = _qr_texture


# --- helpers -------------------------------------------------------------------------------------

static var _body_font: FontVariation = null


## The running-text font (Fredoka SemiBold), shared by every label made with _label().
static func body_font() -> Font:
	if _body_font == null:
		_body_font = FontVariation.new()
		_body_font.base_font = BODY_FONT_FILE
		_body_font.variation_opentype = { TextServerManager.get_primary_interface().name_to_tag("wght"): 600 }
	return _body_font


static func _label(size: int, color: Color, outline: int) -> Label:
	var l: Label = Label.new()
	var s: LabelSettings = LabelSettings.new()
	s.font = body_font()
	s.font_size = size
	s.font_color = color
	s.outline_size = outline
	s.outline_color = Color(0, 0, 0, 0.9)
	l.label_settings = s
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return l


## A public link is much longer than `192.168.1.20:3000`: shrink the text so the QR panel keeps its width.
static func _fit_url(label: Label, text: String, base_size: int, fits: int) -> void:
	label.text = text
	label.label_settings.font_size = maxi(12, int(float(base_size) * minf(1.0, float(fits) / float(maxi(1, text.length())))))


static func _qr_rect(size: int) -> TextureRect:
	var r: TextureRect = TextureRect.new()
	r.custom_minimum_size = Vector2(size, size)
	r.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	r.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	r.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	return r


static func _button_box(fill: Color, border: Color) -> StyleBoxFlat:
	var b: StyleBoxFlat = StyleBoxFlat.new()
	b.bg_color = fill
	b.border_color = border
	b.set_border_width_all(4)
	b.set_corner_radius_all(26)
	b.content_margin_left = 40
	b.content_margin_right = 40
	b.shadow_color = Color(0, 0, 0, 0.45)
	b.shadow_size = 1
	b.shadow_offset = Vector2(0, 8)
	return b
