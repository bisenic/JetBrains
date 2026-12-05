class_name EscMenu
extends CanvasLayer
## The operator's menu on the big screen: Esc opens and closes it, arrows + Enter (or the mouse) choose.
##   lobby:      START GAME (sends `start`: the ready players go to the vote, or straight into the round), BACK, QUIT GAME
##   in a round: opening it pauses the round (`pause`), RESUME / closing it resumes, RETURN TO LOBBY, QUIT GAME
##   otherwise:  BACK, RETURN TO LOBBY, QUIT GAME
## It only sends intents. The server decides whether a round can start and what paused means.

const DIM_BG: Color = Color(0.02, 0.01, 0.05, 0.78)
const PANEL_BG: Color = Color(0.09, 0.07, 0.16, 0.97)
const ACCENT: Color = Color("#fe2857")
const ACCENT2: Color = Color("#fc801d")
const TEXT: Color = Color("#ffffff")
const DIM: Color = Color("#b9b3d6")
const BUTTON_FONT: int = 56

var is_open: bool = false

var _phase: String = ""
var _players: int = 0
var _ready_players: int = 0
var _root: Control
var _title: Label
var _hint: Label
var _items: VBoxContainer


func _ready() -> void:
	layer = 20
	process_mode = Node.PROCESS_MODE_ALWAYS
	_root = Control.new()
	_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.visible = false
	add_child(_root)

	var bg: ColorRect = ColorRect.new()
	bg.color = DIM_BG
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.add_child(bg)

	var center: CenterContainer = CenterContainer.new()
	center.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.add_child(center)

	var panel: PanelContainer = PanelContainer.new()
	var box: StyleBoxFlat = StyleBoxFlat.new()
	box.bg_color = PANEL_BG
	box.border_color = ACCENT
	box.set_border_width_all(4)
	box.set_corner_radius_all(28)
	box.set_content_margin_all(56)
	box.shadow_color = Color(ACCENT, 0.35)
	box.shadow_size = 40
	panel.add_theme_stylebox_override("panel", box)
	center.add_child(panel)

	var col: VBoxContainer = VBoxContainer.new()
	col.add_theme_constant_override("separation", 22)
	col.custom_minimum_size = Vector2(760, 0)
	panel.add_child(col)

	_title = Hud._label(110, TEXT, 14)
	_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(_title)
	_hint = Hud._label(34, DIM, 6)
	_hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(_hint)
	_items = VBoxContainer.new()
	_items.add_theme_constant_override("separation", 16)
	col.add_child(_items)
	var keys: Label = Hud._label(28, DIM, 6)
	keys.text = "↑ ↓  choose   ·   Enter  select   ·   Esc  close"
	keys.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(keys)


# --- what the server says ------------------------------------------------------------------

func on_phase(d: Dictionary) -> void:
	_phase = str(d.get("phase", ""))
	if not is_open:
		return
	# The menu is open over a round that runs (it just started, or the server came back): hold it.
	if _phase == Protocol.PHASE_PLAYING and d.get("paused") != true:
		Net.send_pause(true)
	_rebuild()


func on_lobby(d: Dictionary) -> void:
	var list: Variant = d.get("players", [])
	_players = (list as Array).size() if list is Array else 0
	_ready_players = 0
	for p: Variant in (list if list is Array else []):
		if p is Dictionary and (p as Dictionary).get("ready") == true:
			_ready_players += 1
	if is_open and _phase != Protocol.PHASE_PLAYING:
		_rebuild()


# --- input ------------------------------------------------------------------------------------

func _input(event: InputEvent) -> void:
	if event is InputEventKey and (event as InputEventKey).pressed and not (event as InputEventKey).echo \
			and (event as InputEventKey).keycode == KEY_ESCAPE:
		get_viewport().set_input_as_handled()
		if is_open:
			close()
		else:
			open()


func open() -> void:
	if is_open:
		return
	is_open = true
	if _phase == Protocol.PHASE_PLAYING:
		Net.send_pause(true)
	_root.visible = true
	_rebuild()


func close() -> void:
	if not is_open:
		return
	is_open = false
	_root.visible = false
	if _phase == Protocol.PHASE_PLAYING:
		Net.send_pause(false)


# --- items ------------------------------------------------------------------------------------

func _rebuild() -> void:
	for c: Node in _items.get_children():
		_items.remove_child(c)
		c.queue_free()
	_hint.text = ""
	var first: Button = null
	match _phase:
		Protocol.PHASE_PLAYING:
			_title.text = "PAUSED"
			_hint.text = "The round is on hold for everyone"
			first = _add("RESUME", close)
			_add("RETURN TO LOBBY", _to_lobby)
		Protocol.PHASE_ATTRACT, "":
			_title.text = "MENU"
			var need: int = Config.min_players_to_start()
			var can_start: bool = Net.connected and _ready_players >= need
			if not Net.connected:
				_hint.text = "Not connected to the game server"
			elif _players == 0:
				_hint.text = "Nobody has joined yet"
			else:
				_hint.text = "%d of %d players ready" % [_ready_players, _players]
				if not can_start and need > 1:
					_hint.text += "  ·  %d needed" % need
			# Whoever is not ready sits this round out.
			var all_ready: bool = _ready_players == _players
			var start: Button = _add("START GAME" if all_ready or not can_start else "START WITH %d READY" % _ready_players, _start)
			start.disabled = not can_start
			start.focus_mode = Control.FOCUS_ALL if can_start else Control.FOCUS_NONE
			var back: Button = _add("BACK", close)
			first = start if can_start else back
		_:
			_title.text = "MENU"
			first = _add("BACK", close)
			_add("RETURN TO LOBBY", _to_lobby)
	_add("QUIT GAME", _quit)
	if first != null:
		first.grab_focus.call_deferred()


func _start() -> void:
	Net.send_start()
	close()


func _to_lobby() -> void:
	# No resume first: going back to the lobby ends the (paused) round on the server.
	is_open = false
	_root.visible = false
	Net.send_to_lobby()


## Through the window-close path, so ServerHost stops the server it started.
func _quit() -> void:
	get_tree().root.propagate_notification(NOTIFICATION_WM_CLOSE_REQUEST)


func _add(text: String, action: Callable) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.custom_minimum_size = Vector2(0, 104)
	b.add_theme_font_size_override("font_size", BUTTON_FONT)
	b.add_theme_color_override("font_color", TEXT)
	b.add_theme_color_override("font_focus_color", TEXT)
	b.add_theme_color_override("font_hover_color", TEXT)
	b.add_theme_color_override("font_pressed_color", TEXT)
	b.add_theme_color_override("font_disabled_color", Color(DIM, 0.45))
	b.add_theme_stylebox_override("normal", _box(Color(1, 1, 1, 0.07), Color(1, 1, 1, 0.12)))
	b.add_theme_stylebox_override("hover", _box(Color(1, 1, 1, 0.14), Color(1, 1, 1, 0.3)))
	b.add_theme_stylebox_override("disabled", _box(Color(1, 1, 1, 0.03), Color(1, 1, 1, 0.05)))
	b.add_theme_stylebox_override("pressed", _box(ACCENT2, TEXT))
	# The focused item is the selected one: it is drawn over the normal box.
	b.add_theme_stylebox_override("focus", _box(ACCENT, TEXT))
	b.pressed.connect(action)
	_items.add_child(b)
	return b


static func _box(fill: Color, border: Color) -> StyleBoxFlat:
	var s: StyleBoxFlat = StyleBoxFlat.new()
	s.bg_color = fill
	s.border_color = border
	s.set_border_width_all(3)
	s.set_corner_radius_all(18)
	return s
