class_name FxLayer
extends Node3D
## `fx` pops: floating damage numbers, "Syntax error!" (red), "0 warnings!" (green), KO, stun, heal...
## Positions come from the event (x, z). Pure decoration with no game state.

const POP_Y: float = 2.2
const RISE_M: float = 1.1
const LIFE_S: float = 0.9
const MAX_ALIVE: int = 180  ## dust puffs are children too

const RED: Color = Color("#ff3355")
const GREEN: Color = Color("#3dff8a")
const YELLOW: Color = Color("#ffe14a")
const WHITE: Color = Color("#ffffff")
const CYAN: Color = Color("#4ae3ff")
const ORANGE: Color = Color("#ff8a1f")
## Every pop (damage, KO, stun, heal, "Syntax error!"...) is set in a programmer's mono face.
const POP_FONT: Font = preload("res://fonts/JetBrainsMono-ExtraBold.ttf")

## The bomb blast (Ferris's `&`): two stylized explosions from Binbun3D's CC0 pack, played together.
const LaserView: GDScript = preload("res://scripts/laser_view.gd")
const BLAST_BURST: PackedScene = preload("res://vfx/explosions/effects/vfx_burst_explosion_01.tscn")
const BLAST_AIR: PackedScene = preload("res://vfx/explosions/effects/vfx_air_explosion_00.tscn")
## How wide each one is at scale 1 (m, measured), so it can be sized to the attack's blast radius.
const BLAST_BURST_RADIUS_M: float = 5.0
const BLAST_AIR_RADIUS_M: float = 2.7
## The fireball sits at chest height, the shockwave ring on the floor.
const BLAST_AIR_Y: float = 1.0

## Storm's chain lightning (`fx: chain`): the zap from Binbun3D's CC0 Electric FX pack, laid between two bodies.
const ZAP: PackedScene = preload("res://vfx/electric/effects/vfx_zap_lightning_01.tscn")
## Both ends of an arc are at chest height.
const ZAP_Y: float = 1.0
## The pack's zap lasts 1.4 s; Storm fires several a second.
const ZAP_SPEED: float = 2.0
## The flash on the ground under whoever is struck, against the pack's 4 m one.
const ZAP_IMPACT_SCALE: float = 0.55
## An arc that starts nowhere we can see (its source already left the field) comes down from the sky.
const ZAP_SKY_M: float = 6.0

## Set by main.gd. Used only to tell a person's KO from a Bug Swarm bug being squashed (`playerId` = "bug12").
var world: WorldView


## Plays both explosions once out of sight, so their shaders and noise textures are ready before the first bomb.
func _ready() -> void:
	_blast(Vector3(0.0, -200.0, 0.0), 1.0)
	# The same for Idea's laser: one out of sight, so the first real one does not stutter.
	var laser: Node3D = LaserView.new()
	add_child(laser)
	laser.call("setup", Color.WHITE, {})
	laser.call("update_beam", Vector3(0.0, -200.0, 0.0), Vector3(3.0, -200.0, 0.0), 1.0)
	laser.call("release")  # it removes itself
	_bolt(Vector3(0.0, -200.0, 0.0), Vector3(3.0, -200.0, 0.0), false)  # and for Storm's lightning
	# And one hit, so the star's shader is compiled before the first real one.
	var impact: ImpactView = ImpactView.new()
	impact.position = Vector3(0.0, -200.0, 0.0)
	add_child(impact)
	impact.setup(1.0, WHITE, null)


func on_fx(d: Dictionary) -> void:
	if get_child_count() > MAX_ALIVE:
		return  # never let a burst of events pile up
	var type: String = str(d.get("type", ""))
	var pos: Vector3 = Vector3(float(d.get("x", 0.0)), POP_Y, float(d.get("z", 0.0)))
	var text: String = str(d.get("text", "")) if d.get("text") != null else ""
	var value: int = int(d.get("value", 0)) if d.get("value") != null else 0
	match type:
		Protocol.FX_HIT when text != "":
			# A bomb went off (Ferris's `&`): the explosion is as wide as the blast reaches.
			_pop(text, pos, ORANGE, 170, true)
			_blast(pos, maxf(Config.largest_blast(), 1.2))
		Protocol.FX_HIT:
			_pop("-%d" % value if value > 0 else "hit", pos, WHITE, 120 + mini(value, 40) * 2, true)
			if _is_enemy(d):
				_dust(pos, 0.7, 5, false)
			else:
				_impact(d, pos, value)
		Protocol.FX_KO when _is_enemy(d):
			# A squashed bug: smaller than a player KO, there can be many at once.
			_pop("squashed!", pos, YELLOW, 96, true)
			if text != "":
				_pop(text, pos + Vector3(0, -0.4, 0), WHITE, 56, false)
			# No dust here: the bug itself crumbles to black dust (EnemyView.die).
		Protocol.FX_KO:
			_pop("KO!", pos + Vector3(0, 0.4, 0), RED, 200, true)
			if text != "":
				_pop("by " + text, pos + Vector3(0, -0.4, 0), WHITE, 72, false)
			_dust(pos, 1.6, 10, true)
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
		Protocol.FX_CHAIN:
			_arc(d)
		_:
			if text != "":
				_pop(text, pos, WHITE, 90, false)


func _is_enemy(d: Dictionary) -> bool:
	var id: Variant = d.get("playerId")
	return id != null and str(id) != "" and world != null and not world.is_player(str(id))


func _pop(text: String, pos: Vector3, color: Color, font_size: int, punch: bool) -> void:
	var l: Label3D = Label3D.new()
	l.text = text
	l.font = POP_FONT
	l.font_size = font_size
	l.pixel_size = 0.006
	l.outline_size = 22
	l.outline_modulate = Color(0, 0, 0, 0.9)
	l.modulate = Color(color.r * 1.1, color.g * 1.1, color.b * 1.1)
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


## A person took damage: the impact burst on their body (ImpactView), sized by the damage.
func _impact(d: Dictionary, pos: Vector3, value: int) -> void:
	var id: String = str(d.get("playerId", "")) if d.get("playerId") != null else ""
	var view: CharacterView = world.fighter_view(id) if world != null and id != "" else null
	var impact: ImpactView = ImpactView.new()
	impact.position = Vector3(view.position.x, 0.0, view.position.z) if view != null else Vector3(pos.x, 0.0, pos.z)
	add_child(impact)
	impact.setup(float(value), view.color if view != null else WHITE, view)


## A bomb blast `radius` metres wide: a shockwave ring on the floor and a fireball above it.
func _blast(pos: Vector3, radius: float) -> void:
	_explosion(BLAST_BURST, Vector3(pos.x, 0.05, pos.z), radius / BLAST_BURST_RADIUS_M)
	_explosion(BLAST_AIR, Vector3(pos.x, BLAST_AIR_Y, pos.z), radius / BLAST_AIR_RADIUS_M)


## One explosion from the pack, played once and then removed.
func _explosion(scene: PackedScene, pos: Vector3, size: float) -> void:
	var e: Node3D = scene.instantiate() as Node3D
	e.set("autoplay", false)
	e.set("one_shot", true)
	e.position = pos
	e.scale = Vector3.ONE * size
	for c: Node in e.get_children():
		if c is GeometryInstance3D:
			(c as GeometryInstance3D).cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(e)
	e.connect("finished", e.queue_free)
	e.call("play")


## One arc of Storm's chain lightning: from the body it starts at (`playerId`: Storm, or the target it jumps
## from) to where it lands. Only an arc that starts at a person lights the ground: a swarm can take many at once.
func _arc(d: Dictionary) -> void:
	var to: Vector3 = Vector3(float(d.get("x", 0.0)), ZAP_Y, float(d.get("z", 0.0)))
	var id: String = str(d.get("playerId", "")) if d.get("playerId") != null else ""
	var source: Variant = world.body_position(id) if world != null else null
	if source == null:
		_bolt(to + Vector3.UP * ZAP_SKY_M, to, false)
		return
	_bolt((source as Vector3) + Vector3.UP * ZAP_Y, to, world.is_player(id))


## A lightning bolt from `from` to `to`, with a flash on the ground under `to`. Played once, then removed.
func _bolt(from: Vector3, to: Vector3, lit: bool) -> void:
	var span: Vector3 = from - to
	var length: float = span.length()
	if length < 0.05:
		return
	var zap: Node3D = ZAP.instantiate() as Node3D
	zap.set("autoplay", false)
	zap.set("one_shot", true)
	# The pack's bolt stands on its origin and reaches up its +y: that axis goes from where it lands back to its start.
	var up: Vector3 = span / length
	var side: Vector3 = up.cross(Vector3.UP)
	side = side.normalized() if side.length() > 0.01 else Vector3.RIGHT
	zap.basis = Basis(side, up, side.cross(up))
	zap.position = to
	add_child(zap)
	for part: String in ["Zap", "ZapExtra"]:
		var p: GPUParticles3D = zap.get_node(part) as GPUParticles3D
		var mesh: CylinderMesh = (p.draw_pass_1 as CylinderMesh).duplicate() as CylinderMesh  # shared by every zap
		mesh.height = length
		p.draw_pass_1 = mesh
		p.position.y = length * 0.5
		p.visibility_aabb = AABB(Vector3(-1.5, -length * 0.5 - 0.5, -1.5), Vector3(3.0, length + 1.0, 3.0))
	# The flash stays flat on the ground under the target, whatever way the bolt came in.
	var ground: Transform3D = Transform3D(Basis.IDENTITY.scaled(Vector3.ONE * ZAP_IMPACT_SCALE), Vector3(to.x, 0.06, to.z))
	for part: String in ["ZapImpact", "ZapStreaks"]:
		(zap.get_node(part) as Node3D).global_transform = ground
	(zap.get_node("VFXOmniLightBB") as Node3D).visible = lit
	for c: Node in zap.get_children():
		if c is GeometryInstance3D:
			(c as GeometryInstance3D).cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	zap.set("speed_scale", ZAP_SPEED)
	zap.connect("finished", zap.queue_free)
	zap.call("play")


## A puff of dust (and, for a blast or a KO, clods of dirt) where something hit: lit by the sun, no glow.
func _dust(pos: Vector3, radius: float, puffs: int, clods: bool) -> void:
	var ground: Vector3 = Vector3(pos.x, 0.0, pos.z)
	for i: int in range(puffs):
		var a: float = randf() * TAU
		var mat: StandardMaterial3D = StandardMaterial3D.new()
		mat.albedo_color = Color(0.72, 0.66, 0.55, 0.75).darkened(randf() * 0.2)
		mat.roughness = 1.0
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		var sphere: SphereMesh = SphereMesh.new()
		sphere.radius = 0.5
		sphere.height = 1.0
		sphere.radial_segments = 10
		sphere.rings = 5
		var puff: MeshInstance3D = MeshInstance3D.new()
		puff.mesh = sphere
		puff.material_override = mat
		puff.position = ground + Vector3(cos(a) * 0.2, 0.25, sin(a) * 0.2)
		puff.scale = Vector3.ONE * 0.15
		add_child(puff)
		var target: Vector3 = ground + Vector3(cos(a) * radius, 0.35 + randf() * 0.6, sin(a) * radius)
		var size: float = (0.35 + randf() * 0.3) * maxf(radius, 0.6)
		var life: float = 0.55 + randf() * 0.3
		var tween: Tween = puff.create_tween()
		tween.set_parallel(true)
		tween.tween_property(puff, "position", target, life).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
		tween.tween_property(puff, "scale", Vector3.ONE * size, life).set_ease(Tween.EASE_OUT)
		tween.tween_property(mat, "albedo_color:a", 0.0, life).set_ease(Tween.EASE_IN)
		tween.chain().tween_callback(puff.queue_free)
	if not clods:
		return
	for i: int in range(int(puffs / 2.0)):
		var a: float = randf() * TAU
		var mat: StandardMaterial3D = StandardMaterial3D.new()
		mat.albedo_color = Color("#5b4630") if i % 2 == 0 else Color("#4f7a28")
		mat.roughness = 1.0
		var box: BoxMesh = BoxMesh.new()
		box.size = Vector3.ONE * (0.08 + randf() * 0.06)
		var clod: MeshInstance3D = MeshInstance3D.new()
		clod.mesh = box
		clod.material_override = mat
		clod.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		clod.position = ground + Vector3(0.0, 0.2, 0.0)
		add_child(clod)
		var land: Vector3 = ground + Vector3(cos(a) * radius * 1.1, 0.05, sin(a) * radius * 1.1)
		var peak: Vector3 = (clod.position + land) * 0.5 + Vector3(0.0, 0.8 + randf() * 0.6, 0.0)
		var tween: Tween = clod.create_tween()
		tween.tween_property(clod, "position", peak, 0.22).set_ease(Tween.EASE_OUT)
		tween.tween_property(clod, "position", land, 0.25).set_ease(Tween.EASE_IN)
		tween.tween_interval(0.4)
		tween.tween_property(clod, "scale", Vector3.ZERO, 0.2)
		tween.tween_callback(clod.queue_free)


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
