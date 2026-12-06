extends Node
## Test helper, not part of the game. Builds the real AimIndicator for every attack in data/attacks.json and
## prints what it actually drew (measured from the meshes), as one JSON line starting with "AIM_DUMP:".
## `pnpm test` (scripts/screen-aim.test.ts) compares it with `aimShapeOf` from packages/shared, the numbers the
## server simulates with.
##   godot --headless --path apps/screen res://tests/aim_dump.tscn


func _ready() -> void:
	var out: Dictionary = {}
	for shape: String in Config.attacks:
		var aim_shape: Dictionary = Config.aim_shape(shape)
		var indicator: AimIndicator = AimIndicator.new()
		add_child(indicator)
		indicator.setup(Color.WHITE, 0.65)
		indicator.update_aim(true, 0.0, aim_shape, 1.0)
		var entry: Dictionary = { "visible": indicator.visible }
		if indicator.visible:
			var band: AABB = (indicator.get_child(0) as MeshInstance3D).mesh.get_aabb()
			var centre: AABB = (indicator.get_child(1) as MeshInstance3D).mesh.get_aabb()
			# Children: 0 band, 1 centre line, 2 outline, 3 and 4 the two cone ticks.
			var tick: MeshInstance3D = indicator.get_child(3) as MeshInstance3D
			var tick_box: AABB = tick.mesh.get_aabb()
			entry["band_end"] = band.end.x
			entry["band_width"] = band.size.z
			entry["centre_end"] = centre.end.x
			entry["tick_end"] = tick_box.end.x
			entry["tick_angle"] = absf(tick.rotation.y)
		out[shape] = entry
		indicator.queue_free()
	print("AIM_DUMP:" + JSON.stringify(out))
	get_tree().quit()
