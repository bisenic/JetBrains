extends HBoxContainer
## The lobby line-up on the big screen: one spot per person in `lobby.players`, no card around it.
## Top to bottom: the player's name, their fighter live on a pedestal in the fighter's colour (pedestal_stage.gd),
## the fighter's attack (symbol + name, in the mono font) and whether they are ready.
## A fighter cheers once its player is ready. Pure view of the `lobby` payload.

const Stage: GDScript = preload("res://scripts/pedestal_stage.gd")
const VIEW_SIZE: Vector2i = Vector2i(360, 450)
const MAX_SPOT_W: float = 300.0
const MIN_SPOT_W: float = 150.0
const ROW_W: float = 1780.0
const GAP: int = 24
const READY: Color = Hud.READY_COLOR
const DIM: Color = Color("#b9b3d6")
const EMPTY: Color = Color("#6a6880")
## Where the player's name sits against the picture top, as a share of its width: it hangs just above the head.
const NAME_TOP: float = -0.13

## PlayerId -> { spot, view, picture, player, attack, status, character, ready }
var _spots: Dictionary = {}


func _init() -> void:
	alignment = BoxContainer.ALIGNMENT_CENTER
	add_theme_constant_override("separation", GAP)
	mouse_filter = Control.MOUSE_FILTER_IGNORE


func update_players(players: Array) -> void:
	var seen: Dictionary = {}
	for p: Variant in players:
		if not p is Dictionary:
			continue
		var d: Dictionary = p
		var id: String = str(d.get("id", ""))
		seen[id] = true
		if not _spots.has(id):
			_spots[id] = _new_spot()
		_apply(_spots[id], d)
	for id: String in _spots.keys():
		if not seen.has(id):
			((_spots[id] as Dictionary)["spot"] as Control).queue_free()
			_spots.erase(id)
	# Spots shrink so that a full lobby still fits in one row.
	var n: int = maxi(_spots.size(), 1)
	var w: float = clampf((ROW_W - float(GAP * (n - 1))) / float(n), MIN_SPOT_W, MAX_SPOT_W)
	for id: String in _spots:
		var c: Dictionary = _spots[id]
		(c["picture"] as TextureRect).custom_minimum_size = Vector2(w, w * float(VIEW_SIZE.y) / float(VIEW_SIZE.x))
		(c["spot"] as Control).custom_minimum_size.x = w
		(c["player"] as Label).label_settings.font_size = int(clampf(w * 0.15, 24.0, 44.0))
		(c["player"] as Label).offset_top = w * NAME_TOP
		(c["attack"] as Label).label_settings.font_size = int(clampf(w * 0.075, 14.0, 23.0))
		(c["status"] as Label).label_settings.font_size = int(clampf(w * 0.085, 16.0, 26.0))


func _new_spot() -> Dictionary:
	var col: VBoxContainer = VBoxContainer.new()
	col.add_theme_constant_override("separation", 0)
	col.size_flags_vertical = Control.SIZE_SHRINK_END  # stands on the bottom edge
	col.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(col)
	var picture: TextureRect = TextureRect.new()
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	picture.mouse_filter = Control.MOUSE_FILTER_IGNORE
	col.add_child(picture)
	# The name sits inside the picture's empty headroom, just above the fighter's head.
	var player: Label = Hud._label(40, Color.WHITE, 12)
	player.label_settings.font = Hud.TITLE_FONT
	player.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	player.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	player.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	picture.add_child(player)
	var attack: Label = Hud._label(22, Color.WHITE, 8)
	attack.label_settings.font = Hud.MONO_FONT
	attack.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	attack.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	col.add_child(attack)
	var status: Label = Hud._label(24, DIM, 7)
	status.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(status)
	return { "spot": col, "view": null, "picture": picture, "player": player, "attack": attack,
		"status": status, "character": "?", "ready": false }


func _apply(c: Dictionary, d: Dictionary) -> void:
	var character: String = str(d.get("character", "")) if d.get("character") != null else ""
	var ready: bool = d.get("ready") == true
	var info: Variant = Config.characters.get(character)
	var color: Color = WorldView.parse_color((info as Dictionary).get("color", "#ffffff")) if info is Dictionary else EMPTY
	if character != str(c["character"]):
		# A new fighter steps onto the pedestal, which takes the fighter's colour.
		c["character"] = character
		if c["view"] != null:
			(c["view"] as SubViewport).queue_free()
		var view: SubViewport = Stage.call("viewport", VIEW_SIZE, character, color)
		(c["spot"] as Control).add_child(view)
		c["view"] = view
		(c["picture"] as TextureRect).texture = view.get_texture()
		c["ready"] = false
	var player: Label = c["player"]
	player.text = str(d.get("name", "?"))
	player.label_settings.font_color = WorldView.parse_color(d.get("color", "#ffffff")).lerp(Color.WHITE, 0.35)
	var attack: Label = c["attack"]
	if info is Dictionary:
		var shape: String = str((info as Dictionary).get("base", ""))
		var a: Variant = Config.attacks.get(shape)
		var attack_name: String = str((a as Dictionary).get("name", "")) if a is Dictionary else ""
		attack.text = "%s %s" % [Config.attack_symbol(shape), attack_name]
		attack.label_settings.font_color = color.lerp(Color.WHITE, 0.45)
	else:
		attack.text = "choosing..."
		attack.label_settings.font_color = EMPTY
	var status: Label = c["status"]
	status.text = "READY" if ready else ("not ready" if character != "" else "")
	status.label_settings.font_color = READY if ready else DIM
	if ready != bool(c["ready"]) and c["view"] != null:
		var model: CharacterModel = Stage.call("model_of", c["view"])
		if model != null:
			model.set_cheering(ready)
	c["ready"] = ready
