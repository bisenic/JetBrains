class_name FxLayer
extends Node3D
## `fx` pops: floating damage numbers, "Syntax error!" (red), "0 warnings!" (green), KO, stun, heal...
## Positions come from the event (x, z). Pure decoration with no game state.

const POP_Y: float = 2.2
const RISE_M: float = 1.1
const LIFE_S: float = 0.9
const MAX_ALIVE: int = 60

const RED: Color = Color("#ff3355")
const GREEN: Color = Color("#3dff8a")
const YELLOW: Color = Color("#ffe14a")
const WHITE: Color = Color("#ffffff")
const CYAN: Color = Color("#4ae3ff")
const ORANGE: Color = Color("#ff8a1f")

## Set by main.gd. Used only to tell a person's KO from a Bug Swarm bug being squashed (`playerId` = "bug12").
var world: WorldView


func on_fx(d: Dictionary) -> void:
	if get_child_count() > MAX_ALIVE:
		return  # never let a burst of events pile up
	var type: String = str(d.get("type", ""))
	var pos: Vector3 = Vector3(float(d.get("x", 0.0)), POP_Y, float(d.get("z", 0.0)))
	var text: String = str(d.get("text", "")) if d.get("text") != null else ""
	var value: int = int(d.get("value", 0)) if d.get("value") != null else 0
	match type:
		Protocol.FX_HIT when text != "":
			# A bomb went off (Ferris's `&`): the ring shows how far the blast reaches.
			_pop(text, pos, ORANGE, 170, true)
			_ring(pos, ORANGE, maxf(Config.largest_blast(), 1.2))
			_ring(pos, YELLOW, maxf(Config.largest_blast(), 1.2) * 0.6)
		Protocol.FX_HIT:
			_pop("-%d" % value if value > 0 else "hit", pos, WHITE, 120 + mini(value, 40) * 2, true)
			_ring(pos, WHITE, 1.2)
		Protocol.FX_KO when _is_enemy(d):
			# A squashed bug: smaller than a player KO, there can be many at once.
			_pop("squashed!", pos, YELLOW, 96, true)
			if text != "":
				_pop(text, pos + Vector3(0, -0.4, 0), WHITE, 56, false)
			_ring(pos, YELLOW, 1.4)
		Protocol.FX_KO:
			_pop("KO!", pos + Vector3(0, 0.4, 0), RED, 200, true)
			if text != "":
				_pop("by " + text, pos + Vector3(0, -0.4, 0), WHITE, 72, false)
			_ring(pos, RED, 2.6)
		Protocol.FX_PERFECT:
			_pop(text if text != "" else "0 warnings!", pos + Vector3(0, 0.6, 0), GREEN, 110, true)
		Protocol.FX_FIZZLE:
			_pop(text if text != "" else "Syntax error!", pos + Vector3(0, 0.6, 0), RED, 110, true)
		Protocol.FX_STUN:
			_pop(text if text != "" else "stunned", pos, YELLOW, 90, false)
		Protocol.FX_HEAL:
			_pop("+%d" % value if value > 0 else (text if text != "" else "heal"), pos, GREEN, 110, true)
		Protocol.FX_REFLECT:
			_pop(text if text != "" else "reflected!", pos, CYAN, 90, false)
		Protocol.FX_PICKUP:
			_pop(text if text != "" else "power-up!", pos, YELLOW, 90, false)
		_:
			if text != "":
				_pop(text, pos, WHITE, 90, false)


func _is_enemy(d: Dictionary) -> bool:
	var id: Variant = d.get("playerId")
	return id != null and str(id) != "" and world != null and not world.is_player(str(id))


func _pop(text: String, pos: Vector3, color: Color, font_size: int, punch: bool) -> void:
	var l: Label3D = Label3D.new()
	l.text = text
	l.font_size = font_size
	l.pixel_size = 0.006
	l.outline_size = 22
	l.outline_modulate = Color(0, 0, 0, 0.9)
	l.modulate = Color(color.r * 1.6, color.g * 1.6, color.b * 1.6)
	l.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	l.no_depth_test = true
	l.shaded = false
	l.render_priority = 10
	l.outline_render_priority = 9
	l.position = pos
	add_child(l)
	var tween: Tween = l.create_tween()
	tween.set_parallel(true)
	tween.tween_property(l, "position:y", pos.y + RISE_M, LIFE_S).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	if punch:
		l.scale = Vector3.ONE * 0.4
		tween.tween_property(l, "scale", Vector3.ONE, 0.18).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tween.tween_property(l, "modulate:a", 0.0, LIFE_S * 0.4).set_delay(LIFE_S * 0.6)
	tween.tween_property(l, "outline_modulate:a", 0.0, LIFE_S * 0.4).set_delay(LIFE_S * 0.6)
	tween.chain().tween_callback(l.queue_free)


## A flat expanding ring on the floor (impact).
func _ring(pos: Vector3, color: Color, max_radius: float) -> void:
	var torus: TorusMesh = TorusMesh.new()
	torus.inner_radius = 0.9
	torus.outer_radius = 1.0
	torus.rings = 32
	torus.ring_segments = 4
	var mat: StandardMaterial3D = StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.albedo_color = Color(color.r * 1.3, color.g * 1.3, color.b * 1.3, 0.85)
	var mi: MeshInstance3D = MeshInstance3D.new()
	mi.mesh = torus
	mi.material_override = mat
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.position = Vector3(pos.x, 0.06, pos.z)
	mi.scale = Vector3(0.2, 0.05, 0.2)
	add_child(mi)
	var tween: Tween = mi.create_tween()
	tween.set_parallel(true)
	tween.tween_property(mi, "scale", Vector3(max_radius, 0.05, max_radius), 0.35).set_ease(Tween.EASE_OUT)
	tween.tween_property(mat, "albedo_color:a", 0.0, 0.35)
	tween.chain().tween_callback(mi.queue_free)
