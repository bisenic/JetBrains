class_name EscMenu
extends CanvasLayer
## The operator's menu on the big screen: Esc opens and closes it, arrows + Enter (or the mouse) choose.
##   lobby:      BACK, QUIT GAME. The match starts from the lobby screen itself (BEGIN MATCH / Enter, hud.gd)
##               or on its own once everybody is ready (the server's countdown)
##   in a round: opening it pauses the round (`pause`), RESUME / closing it resumes, RETURN TO LOBBY, QUIT GAME
##   otherwise:  BACK, RETURN TO LOBBY, QUIT GAME
## Always there: GRAPHICS: HIGH / LOW, which switches the graphics quality at once (graphics.gd) and is
## remembered on this machine.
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


func on_lobby(_d: Dictionary) -> void:
	pass  # the lobby menu no longer depends on who is ready (BEGIN MATCH lives on the lobby screen)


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

func _rebuild(focus_graphics: bool = false) -> void:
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
			_hint.text = "Not connected to the game server" if not Net.connected else "BEGIN MATCH is on the lobby screen"
			first = _add("BACK", close)
		_:
			_title.text = "MENU"
			first = _add("BACK", close)
			_add("RETURN TO LOBBY", _to_lobby)
	var graphics: Button = _add("GRAPHICS: %s" % Graphics.quality.to_upper(), _toggle_graphics)
	_add("QUIT GAME", _quit)
	if focus_graphics:
		first = graphics
	if first != null:
		first.grab_focus.call_deferred()


func _to_lobby() -> void:
	# No resume first: going back to the lobby ends the (paused) round on the server.
	is_open = false
	_root.visible = false
	Net.send_to_lobby()


func _toggle_graphics() -> void:
	Graphics.toggle()
	_rebuild(true)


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
