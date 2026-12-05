extends HBoxContainer
## The lobby line-up on the big screen: one card per person in `lobby.players`, their fighter live on a pedestal
## (pedestal_stage.gd), the fighter's name and two-word tagline, the player's name and whether they are ready.
## A fighter cheers once its player is ready. Pure view of the `lobby` payload.

const Stage: GDScript = preload("res://scripts/pedestal_stage.gd")
const VIEW_SIZE: Vector2i = Vector2i(360, 450)
const MAX_CARD_W: float = 290.0
const MIN_CARD_W: float = 150.0
const ROW_W: float = 1780.0
const GAP: int = 18
const READY: Color = Color("#21d789")
const DIM: Color = Color("#b9b3d6")
const EMPTY: Color = Color("#6a6880")

## PlayerId -> { card, panel_box, view, picture, fighter, tagline, player, status, character, ready }
var _cards: Dictionary = {}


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
		if not _cards.has(id):
			_cards[id] = _new_card()
		_apply(_cards[id], d)
	for id: String in _cards.keys():
		if not seen.has(id):
			((_cards[id] as Dictionary)["card"] as Control).queue_free()
			_cards.erase(id)
	# Cards shrink so that a full lobby still fits in one row.
	var n: int = maxi(_cards.size(), 1)
	var w: float = clampf((ROW_W - float(GAP * (n - 1))) / float(n), MIN_CARD_W, MAX_CARD_W)
	for id: String in _cards:
		var c: Dictionary = _cards[id]
		(c["picture"] as TextureRect).custom_minimum_size = Vector2(w - 16.0, (w - 16.0) * 1.12)
		(c["card"] as Control).custom_minimum_size.x = w
		(c["fighter"] as Label).label_settings.font_size = int(w * 0.17)
		(c["player"] as Label).label_settings.font_size = int(clampf(w * 0.12, 20.0, 34.0))
		(c["tagline"] as Label).label_settings.font_size = int(clampf(w * 0.072, 12.0, 20.0))
		(c["status"] as Label).label_settings.font_size = int(clampf(w * 0.1, 18.0, 28.0))


func _new_card() -> Dictionary:
	var panel: PanelContainer = PanelContainer.new()
	var box: StyleBoxFlat = StyleBoxFlat.new()
	box.bg_color = Color(0.07, 0.06, 0.13, 0.92)
	box.set_border_width_all(3)
	box.set_corner_radius_all(22)
	box.set_content_margin_all(8)
	box.shadow_size = 22
	panel.add_theme_stylebox_override("panel", box)
	panel.size_flags_vertical = Control.SIZE_SHRINK_END  # as tall as its content, standing on the bottom edge
	add_child(panel)
	var col: VBoxContainer = VBoxContainer.new()
	col.add_theme_constant_override("separation", -2)
	panel.add_child(col)
	var picture: TextureRect = TextureRect.new()
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	col.add_child(picture)
	var fighter: Label = Hud._label(48, Color.WHITE, 12)
	fighter.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	fighter.clip_text = true
	col.add_child(fighter)
	var tagline: Label = Hud._label(20, DIM, 5)
	tagline.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	tagline.clip_text = true
	col.add_child(tagline)
	var player: Label = Hud._label(30, Color.WHITE, 8)
	player.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	player.clip_text = true
	col.add_child(player)
	var status: Label = Hud._label(26, DIM, 6)
	status.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(status)
	return { "card": panel, "panel_box": box, "view": null, "picture": picture, "fighter": fighter,
		"tagline": tagline, "player": player, "status": status, "character": "?", "ready": false }


func _apply(c: Dictionary, d: Dictionary) -> void:
	var character: String = str(d.get("character", "")) if d.get("character") != null else ""
	var ready: bool = d.get("ready") == true
	var info: Variant = Config.characters.get(character)
	var color: Color = WorldView.parse_color((info as Dictionary).get("color", "#ffffff")) if info is Dictionary else EMPTY
	if character != str(c["character"]):
		# A new fighter steps onto the pedestal.
		c["character"] = character
		if c["view"] != null:
			(c["view"] as SubViewport).queue_free()
		var view: SubViewport = Stage.call("viewport", VIEW_SIZE, character, color)
		(c["card"] as Control).add_child(view)
		c["view"] = view
		(c["picture"] as TextureRect).texture = view.get_texture()
		c["ready"] = false
	var fighter: Label = c["fighter"]
	fighter.text = Config.character_name(character).to_upper() if character != "" else "?"
	fighter.label_settings.font_color = color.lerp(Color.WHITE, 0.35) if character != "" else EMPTY
	(c["tagline"] as Label).text = str((info as Dictionary).get("tagline", "")).to_upper() if info is Dictionary else "CHOOSING..."
	var player: Label = c["player"]
	player.text = str(d.get("name", "?"))
	player.label_settings.font_color = WorldView.parse_color(d.get("color", "#ffffff")).lerp(Color.WHITE, 0.3)
	var status: Label = c["status"]
	status.text = "READY" if ready else ("NOT READY" if character != "" else "")
	status.label_settings.font_color = READY if ready else DIM
	var box: StyleBoxFlat = c["panel_box"]
	box.border_color = READY if ready else Color(color, 0.75)
	box.shadow_color = Color(READY if ready else color, 0.45 if ready else 0.22)
	if ready != bool(c["ready"]) and c["view"] != null:
		var model: CharacterModel = Stage.call("model_of", c["view"])
		if model != null:
			model.set_cheering(ready)
	c["ready"] = ready
