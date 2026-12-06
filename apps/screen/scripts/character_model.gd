class_name CharacterModel
extends Node3D
## A rigged character from res://characters/<model>/<model>.glb with its animations. Every model has the same
## skeleton and the same clip names (see characters/README.md), so one small state machine drives them all:
## idle or run underneath, short one-shots (cast, hit) on top, a fall that holds while dead, a cheer for the winner.
## Pure view: CharacterView tells it what the snapshot says.

## CharacterId (data/characters.json) -> model folder in res://characters. A character that is not here, or
## whose file is missing, keeps the placeholder body.
const MODELS: Dictionary = {
	"kodee": "purple_bot",
	"ferris": "sunny",
	"leo": "cubby",
	"storm": "stormpuff",
	"grip": "professor",
	"idea": "bright_idea",
	"air": "friendly_bot",
}
## Every model is exported this tall (m), feet on y = 0, facing +z.
const SOURCE_HEIGHT_M: float = 2.16
## How tall a fighter stands in the arena (m): the placeholder's height.
const HEIGHT_M: float = 1.6
const BLEND_S: float = 0.15

const CLIP_IDLE: StringName = &"Idle_A"
const CLIP_RUN: StringName = &"Running_A"
const CLIP_CAST: StringName = &"Ranged_Magic_Shoot"
const CLIP_SLAM: StringName = &"Jump_Land"
const CLIP_HIT: StringName = &"Hit_A"
const CLIP_DEATH: StringName = &"Death_A"
const CLIP_SPAWN: StringName = &"Spawn_Ground"
const CLIP_CHEER: StringName = &"Cheering"
const LOOPED: Array[StringName] = [CLIP_IDLE, CLIP_RUN, CLIP_CHEER]
## A cast plays faster than authored so it reads as one quick throw, also for rapid fire.
const CAST_SPEED: float = 1.8
const SLAM_SPEED: float = 1.4
## A cast or hit that just started is not restarted by the next shot or hit (s).
const RESTART_AFTER_S: float = 0.12

var _player: AnimationPlayer
var _moving: bool = false
var _dead: bool = false
var _cheering: bool = false
## The one-shot playing over idle/run right now ("" = none) and how long it has played.
var _one_shot: StringName = &""
var _one_shot_age: float = 0.0


static func has_model(character: String) -> bool:
	return MODELS.has(character) and ResourceLoader.exists(_path(str(MODELS[character])))


## The model for a character, or null when it has none (the caller keeps its placeholder).
static func create(character: String) -> CharacterModel:
	if not has_model(character):
		return null
	var scene: PackedScene = load(_path(str(MODELS[character]))) as PackedScene
	if scene == null:
		return null
	var model: CharacterModel = CharacterModel.new()
	model.name = "Model"
	model._build(scene)
	return model


static func _path(model: String) -> String:
	return "res://characters/%s/%s.glb" % [model, model]


func _build(scene: PackedScene) -> void:
	var root: Node3D = scene.instantiate() as Node3D
	# CharacterView's body faces local +x; the models face +z.
	root.rotation.y = PI / 2.0
	root.scale = Vector3.ONE * (HEIGHT_M / SOURCE_HEIGHT_M)
	add_child(root)
	_player = root.get_node_or_null("AnimationPlayer") as AnimationPlayer
	if _player == null:
		return
	for clip: StringName in LOOPED:
		if _player.has_animation(clip):
			_player.get_animation(clip).loop_mode = Animation.LOOP_LINEAR
	_player.animation_finished.connect(_on_finished)
	_play(CLIP_IDLE, 0.0)


func set_moving(moving: bool) -> void:
	if moving == _moving:
		return
	_moving = moving
	_refresh()


func set_dead(dead: bool) -> void:
	if dead == _dead:
		return
	_dead = dead
	_cheering = false
	_one_shot = &""
	if dead:
		_play(CLIP_DEATH)
	else:
		_start_one_shot(CLIP_SPAWN, 1.0)


func cast() -> void:
	_start_one_shot(CLIP_CAST, CAST_SPEED)


## Striking the ground (Linter's slam).
func slam() -> void:
	_start_one_shot(CLIP_SLAM, SLAM_SPEED)


func hit() -> void:
	# Getting hit does not interrupt the fighter's own attack.
	if _one_shot == CLIP_CAST or _one_shot == CLIP_SLAM:
		return
	_start_one_shot(CLIP_HIT, 1.0)


func set_cheering(cheering: bool) -> void:
	if cheering == _cheering or _dead:
		return
	_cheering = cheering
	_one_shot = &""
	_refresh()


func _process(delta: float) -> void:
	if _one_shot != &"":
		_one_shot_age += delta


func _start_one_shot(clip: StringName, speed: float) -> void:
	if _dead or _cheering or _player == null or not _player.has_animation(clip):
		return
	if _one_shot == clip and _one_shot_age < RESTART_AFTER_S:
		return
	_one_shot = clip
	_one_shot_age = 0.0
	_player.play(clip, BLEND_S, speed)
	_player.seek(0.0)


func _on_finished(clip: StringName) -> void:
	if clip == _one_shot:
		_one_shot = &""
		_refresh()


## Back to what plays underneath: nothing changes while a one-shot or the fall is on.
func _refresh() -> void:
	if _dead or _one_shot != &"":
		return
	_play(CLIP_CHEER if _cheering else (CLIP_RUN if _moving else CLIP_IDLE))


func _play(clip: StringName, blend: float = BLEND_S) -> void:
	if _player != null and _player.has_animation(clip):
		_player.play(clip, blend)
