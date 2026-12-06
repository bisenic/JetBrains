extends Node
const SoundLayerScript = preload("res://scripts/sound_layer.gd")
## Test helper, not part of the game. Builds the real SoundLayer, reports every clip it loaded (length, loop) and
## feeds it a scripted sequence of snapshots, fx and phases, recording which sound events really played. Prints
## one JSON line starting with "SOUND_DUMP:". `pnpm test` (scripts/screen-sound.test.ts) checks it.
##   godot --headless --path apps/screen res://tests/sound_dump.tscn


func _ready() -> void:
	var layer: Node3D = SoundLayerScript.new()
	add_child(layer)
	var clips: Dictionary = {}
	for clip: String in layer._streams:
		var stream: AudioStream = layer._streams[clip]
		clips[clip] = {"length": stream.get_length(), "loop": bool(stream.get("loop"))}

	var steps: Dictionary = {}
	var run := func(label: String, action: Callable) -> void:
		var before: int = layer.played.size()
		action.call()
		steps[label] = layer.played.slice(before)

	var a_loaded: Array = [{"glyphId": "g1", "shape": "sigma", "charges": 2}]
	run.call("phase_playing", func() -> void: layer.on_phase({"phase": Protocol.PHASE_PLAYING}))
	run.call("first_snapshot", func() -> void: layer.on_snapshot(_snap(1000.0, [
		_player("A", 0.0, 0.0, "grip", a_loaded), _player("B", 5.0, 0.0, "kodee", []),
		_player("C", -5.0, 0.0, "idea", [], "dead")])))
	# A fires (2 -> 1 charges of sigma), B runs 0.3 m in 50 ms (6 m/s), C respawns, a rocket and a pick-up appear.
	run.call("fire_run_respawn", func() -> void: layer.on_snapshot(_snap(1050.0, [
		_player("A", 0.0, 0.0, "grip", [{"glyphId": "g1", "shape": "sigma", "charges": 1}]),
		_player("B", 5.3, 0.0, "kodee", []), _player("C", -5.0, 0.0, "idea", [])],
		[{"id": "r1", "kind": Protocol.PROJECTILE_ROCKET, "x": 0.0, "z": 0.0}], [{"id": "p1", "x": 1.0, "z": 1.0}])))
	var run_gain: Dictionary = layer._loop_target.duplicate()
	# A loads a drawing (grip has its own load sound), B loads one (generic), nobody fires.
	run.call("loads", func() -> void: layer.on_snapshot(_snap(1100.0, [
		_player("A", 0.0, 0.0, "grip", [{"glyphId": "g1", "shape": "sigma", "charges": 1}, {"glyphId": "g2", "shape": "sigma", "charges": 2}]),
		_player("B", 5.3, 0.0, "kodee", [{"glyphId": "g3", "shape": "lambda", "charges": 3}]),
		_player("C", -5.0, 0.0, "idea", [])])))
	run.call("fire_lambda", func() -> void: layer.on_snapshot(_snap(1150.0, [
		_player("A", 0.0, 0.0, "grip", [{"glyphId": "g1", "shape": "sigma", "charges": 1}, {"glyphId": "g2", "shape": "sigma", "charges": 2}]),
		_player("B", 5.3, 0.0, "kodee", [{"glyphId": "g3", "shape": "lambda", "charges": 2}]),
		_player("C", -5.0, 0.0, "idea", [])])))
	# Dying empties the ammo: that is not a shot.
	run.call("death_is_not_a_shot", func() -> void: layer.on_snapshot(_snap(1200.0, [
		_player("A", 0.0, 0.0, "grip", [], "dead"),
		_player("B", 5.3, 0.0, "kodee", [{"glyphId": "g3", "shape": "lambda", "charges": 2}]),
		_player("C", -5.0, 0.0, "idea", [])])))
	run.call("hit_twice", func() -> void:
		layer.on_fx({"type": Protocol.FX_HIT, "x": 0.0, "z": 0.0, "value": 12})
		layer.on_fx({"type": Protocol.FX_HIT, "x": 0.0, "z": 0.0, "value": 12}))
	run.call("bomb", func() -> void: layer.on_fx({"type": Protocol.FX_HIT, "x": 0.0, "z": 0.0, "value": 30, "text": "BOOM!"}))
	run.call("hit_bug", func() -> void: layer.on_fx({"type": Protocol.FX_HIT, "x": 0.0, "z": 0.0, "playerId": "bug7", "value": 5}))
	run.call("ko_player", func() -> void: layer.on_fx({"type": Protocol.FX_KO, "x": 0.0, "z": 0.0, "playerId": "B"}))
	run.call("ko_bug", func() -> void: layer.on_fx({"type": Protocol.FX_KO, "x": 0.0, "z": 0.0, "playerId": "bug7"}))
	run.call("others", func() -> void:
		for t: String in [Protocol.FX_PERFECT, Protocol.FX_FIZZLE, Protocol.FX_HEAL, Protocol.FX_REFLECT, Protocol.FX_STUN, Protocol.FX_PICKUP]:
			layer.on_fx({"type": t, "x": 0.0, "z": 0.0}))
	# A boomerang in the air gets its own whirring voice that follows it.
	run.call("shot_loop", func() -> void: layer.on_snapshot(_snap(1250.0, [
		_player("B", 5.3, 0.0, "kodee", [{"glyphId": "g3", "shape": "lambda", "charges": 2}])],
		[{"id": "s1", "shape": "lambda", "x": 2.0, "z": 0.0}])))
	var shot_loops: Array = layer._shot_loops.keys()
	# It flies out, then turns for home: one turn sound, once.
	run.call("boomerang_turn", func() -> void:
		for step: Array in [[1300.0, 3.0], [1350.0, 2.6], [1400.0, 2.0]]:
			layer.on_snapshot(_snap(step[0], [
				_player("B", 5.3, 0.0, "kodee", [{"glyphId": "g3", "shape": "lambda", "charges": 2}])],
				[{"id": "s1", "shape": "lambda", "x": step[1], "z": 0.0}])))
	run.call("phase_results", func() -> void: layer.on_phase({"phase": Protocol.PHASE_RESULTS}))
	layer.muted = true
	run.call("muted", func() -> void: layer.on_fx({"type": Protocol.FX_KO, "x": 3.0, "z": 0.0, "playerId": "B"}))

	var events: Dictionary = {}
	for e: String in layer._events:
		events[e] = (layer._events[e] as Dictionary).get("clips", [])
	print("SOUND_DUMP:" + JSON.stringify({
		"clips": clips, "events": events, "loops": layer._loops.keys(), "steps": steps,
		"loopTargetsAfterRun": run_gain, "shotLoops": shot_loops,
	}))
	get_tree().quit()


static func _player(id: String, x: float, z: float, character: String, loaded: Array, state: String = "alive") -> Dictionary:
	return {"id": id, "x": x, "z": z, "rot": 0.0, "hp": 100, "maxHp": 100, "character": character,
		"color": "#ffffff", "state": state, "loaded": loaded}


static func _snap(t: float, players: Array, projectiles: Array = [], pickups: Array = []) -> Dictionary:
	return {"t": t, "timeLeft": 60000, "players": players, "projectiles": projectiles, "pickups": pickups, "traps": []}
