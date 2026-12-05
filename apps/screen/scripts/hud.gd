class_name Hud
extends CanvasLayer
## 2D layer: round timer, scoreboard, join QR + URL, connection status, and the full-screen
## lobby / vote / pick / results / tip screens with huge text (readable from 10 m).
## Layout is designed for 1920x1080; the project stretches canvas items to any resolution.

const QR_PATH: String = "/qr.png"
const BG: Color = Color(0.03, 0.02, 0.07, 0.82)
const ACCENT: Color = Color("#fe2857")
const ACCENT2: Color = Color("#fc801d")
const ACCENT3: Color = Color("#7f52ff")
const TEXT: Color = Color("#ffffff")
const DIM: Color = Color("#b9b3d6")

var world: WorldView

var _phase: String = ""
var _phase_ends_at: float = 0.0
var _mode: String = ""
var _event_name: String = ""
var _join_url: String = ""
var _lobby_players: Array = []
var _votes: Dictionary = {}
var _ranking: Array = []
var _kos: Dictionary = {}          ## display name -> KOs this round (tallied from `ko` fx, display only)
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
var _overlay: Control
var _title: Label
var _subtitle: Label
var _body: Label
var _big_qr_box: VBoxContainer
var _big_qr: TextureRect
var _big_url: Label
var _countdown: Label
var _scoreboard_refresh: float = 0.0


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
	var bg: ColorRect = ColorRect.new()
	bg.color = BG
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

	var text_col: VBoxContainer = VBoxContainer.new()
	text_col.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	text_col.alignment = BoxContainer.ALIGNMENT_CENTER
	text_col.add_theme_constant_override("separation", 26)
	hbox.add_child(text_col)
	_title = _label(150, TEXT, 18)
	_title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	text_col.add_child(_title)
	_subtitle = _label(64, ACCENT2, 10)
	_subtitle.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	text_col.add_child(_subtitle)
	_countdown = _label(84, ACCENT, 12)
	text_col.add_child(_countdown)
	_body = _label(56, TEXT, 10)
	_body.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	text_col.add_child(_body)

	_big_qr_box = VBoxContainer.new()
	_big_qr_box.alignment = BoxContainer.ALIGNMENT_CENTER
	_big_qr_box.add_theme_constant_override("separation", 18)
	hbox.add_child(_big_qr_box)
	_big_qr = _qr_rect(560)
	_big_qr_box.add_child(_big_qr)
	_big_url = _label(40, TEXT, 8)
	_big_url.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_big_qr_box.add_child(_big_url)

	# QR corner and status line stay on top of the phase screens.
	root.move_child(_corner, -1)
	root.move_child(_status, -1)

	_http = HTTPRequest.new()
	_http.timeout = 5.0
	add_child(_http)
	_http.request_completed.connect(_on_qr_loaded)

	_show_phase()


# --- events ------------------------------------------------------------------------------

func on_config(d: Dictionary) -> void:
	_event_name = str(d.get("eventName", ""))
	_join_url = str(d.get("joinUrl", ""))
	_corner_url.text = _join_url.trim_prefix("http://")
	_big_url.text = _join_url.trim_prefix("http://")
	_request_qr()
	_show_phase()


func on_phase(d: Dictionary) -> void:
	var phase: String = str(d.get("phase", ""))
	_phase_ends_at = float(d.get("endsAt", 0.0))
	_mode = str(d.get("mode", "")) if d.get("mode") != null else ""
	if phase == Protocol.PHASE_PLAYING and _phase != Protocol.PHASE_PLAYING:
		_kos.clear()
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
	_show_phase()


func on_fx(d: Dictionary) -> void:
	# Display-only KO tally for the scoreboard (the snapshot carries no score yet).
	if str(d.get("type", "")) == Protocol.FX_KO and d.get("text") != null:
		var killer: String = str(d.get("text"))
		if killer != "":
			_kos[killer] = int(_kos.get(killer, 0)) + 1


func on_connection(up: bool) -> void:
	if up:
		_request_qr()


# --- per frame --------------------------------------------------------------------------

func _process(delta: float) -> void:
	if Net.connected:
		_status.text = "  ·  ".join(Config.warnings)  # data/config problems for the operator, normally empty
	else:
		_status.text = "Connecting to %s ...  (next try in %.0f s)" % [Net.url, ceilf(Net.retry_in_s)]

	var playing: bool = _phase == Protocol.PHASE_PLAYING
	_timer.visible = playing and world != null and world.time_left_ms >= 0.0
	if _timer.visible:
		var secs: int = int(ceil(world.time_left_ms / 1000.0))
		_timer.text = "%d:%02d" % [secs / 60, secs % 60]
		_timer.label_settings.font_color = ACCENT if secs <= 10 else TEXT

	if _overlay.visible and _phase_ends_at > 0.0 and _phase != Protocol.PHASE_ATTRACT:
		var left: float = (_phase_ends_at - Net.server_now_ms()) / 1000.0
		_countdown.text = "%d" % int(ceil(left)) if left > 0.0 else ""
	else:
		_countdown.text = ""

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
	var rows: Array = []
	for id: String in world.current_players:
		var p: Dictionary = world.current_players[id]
		var pname: String = world.display_name(id, str(p.get("character", "")))
		rows.append({ "name": pname, "color": WorldView.parse_color(p.get("color", "#fff")),
			"hp": float(p.get("hp", 0.0)), "maxHp": float(p.get("maxHp", 1.0)),
			"dead": str(p.get("state", "")) == Protocol.STATE_DEAD, "kos": int(_kos.get(pname, 0)) })
	rows.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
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
	_subtitle.visible = true
	match _phase:
		Protocol.PHASE_VOTE:
			_title.text = "VOTE FOR A MODE!"
			_subtitle.text = "on your phone"
			_body.text = _vote_text()
		Protocol.PHASE_PICK:
			_title.text = "PICK YOUR FIGHTER"
			_subtitle.text = Config.mode_name(_mode) + ("  ·  " + Config.mode_description(_mode) if Config.mode_description(_mode) != "" else "") if _mode != "" else ""
			_body.text = _pick_text()
		Protocol.PHASE_PLAYING:
			pass
		Protocol.PHASE_RESULTS:
			_title.text = "ROUND OVER"
			_subtitle.text = _winner_text()
			_body.text = _ranking_text()
		Protocol.PHASE_TIP:
			_title.text = "PRO TIP"
			_subtitle.text = _winner_text()
			_body.text = _tip
		_:
			_title.text = _event_name if _event_name != "" else str(Config.event.get("eventName", "Syntax Brawl"))
			_subtitle.text = "Scan  ·  Draw code  ·  Smash"
			_body.text = _attract_text()
			_big_qr_box.visible = true


func _attract_text() -> String:
	if _lobby_players.is_empty():
		return "Scan the QR code with your phone to play!"
	var names: PackedStringArray = PackedStringArray()
	for p: Variant in _lobby_players:
		if p is Dictionary:
			names.append(str((p as Dictionary).get("name", "?")))
	return "Waiting for players...\n" + ", ".join(names)


func _vote_text() -> String:
	var ids: Array = _votes.keys()
	if ids.is_empty():
		var enabled: Variant = Config.event.get("enabledModes", [])
		ids = enabled if enabled is Array else []
	var lines: PackedStringArray = PackedStringArray()
	for id: Variant in ids:
		var n: int = int(_votes.get(id, 0))
		lines.append("%s   %s" % [Config.mode_name(str(id)), "●".repeat(n) if n > 0 else "–"])
	return "\n".join(lines)


func _pick_text() -> String:
	var lines: PackedStringArray = PackedStringArray()
	for p: Variant in _lobby_players:
		if not p is Dictionary:
			continue
		var d: Dictionary = p
		var ch: Variant = d.get("character")
		lines.append("%s  →  %s" % [str(d.get("name", "?")), Config.character_name(str(ch)) if ch != null and str(ch) != "" else "choosing..."])
	return "\n".join(lines)


func _winner_text() -> String:
	if _ranking.is_empty() or not _ranking[0] is Dictionary:
		return ""
	var w: Dictionary = _ranking[0]
	return "Winner: %s (%s)" % [str(w.get("name", "?")), Config.character_name(str(w.get("character", "")))]


func _ranking_text() -> String:
	var lines: PackedStringArray = PackedStringArray()
	var i: int = 1
	for r: Variant in _ranking:
		if not r is Dictionary:
			continue
		var d: Dictionary = r
		lines.append("%d.  %s   %s   KO %d   %d pts" % [i, str(d.get("name", "?")),
			Config.character_name(str(d.get("character", ""))), int(d.get("kos", 0)), int(d.get("score", 0))])
		i += 1
		if i > 6:
			break
	return "\n".join(lines)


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

static func _label(size: int, color: Color, outline: int) -> Label:
	var l: Label = Label.new()
	var s: LabelSettings = LabelSettings.new()
	s.font_size = size
	s.font_color = color
	s.outline_size = outline
	s.outline_color = Color(0, 0, 0, 0.9)
	l.label_settings = s
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return l


static func _qr_rect(size: int) -> TextureRect:
	var r: TextureRect = TextureRect.new()
	r.custom_minimum_size = Vector2(size, size)
	r.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	r.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	r.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	return r
