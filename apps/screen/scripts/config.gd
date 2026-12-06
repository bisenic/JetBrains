extends Node
## Autoload `Config`: local screen settings + the shared game data files.
##
## 1. `screen_config.json` (optional) gives the server host and a few screen options:
##      { "host": "127.0.0.1:3000", "fullscreen": true, "dataDir": "../../data",
##        "repoRoot": "../..", "startServer": true, "node": "node", "lanHost": "", "graphics": "high" }
##    `repoRoot` is where ServerHost finds the built server (apps/server/dist/server.mjs). Default: the repo
##    this project sits in (running from the editor), or the first parent folder of the executable that has it.
##    `startServer: false` = never start a server. `lanHost` = the address phones use (the server's SB_HOST),
##    for when the automatic pick is wrong. `graphics`: "high" or "low" (see graphics.gd).
##    Relative paths are relative to screen_config.json.
##    It is looked up next to the executable first, then (when run from the source project) in apps/screen.
##    `--host=<host:port>` after `--` on the command line overrides it.
## 2. The arena, the aim indicator, modes, characters, attacks and tips come from the repo's `data/*.json`,
##    read from disk at start (never copied into the project, so there is one source of truth).
##    Search order: `dataDir` from screen_config.json, then `data/` next to the executable and up to
##    four parent folders, then `<project>/../../data` (running from the source tree).
##    If nothing is found the screen still runs with a minimal fallback and shows a warning.

const CONFIG_FILE: String = "screen_config.json"
const DATA_FILES: Array[String] = ["event.json", "modes.json", "characters.json", "attacks.json", "tips.json"]

var host: String = Protocol.DEFAULT_HOST
var fullscreen: bool = true
## Absolute repo folder that holds apps/server/dist/server.mjs ("" = not found). See ServerHost.
var repo_root: String = ""
var start_server: bool = true
var node_path: String = "node"
## `pnpm` for the automatic rebuild when the server is older than the code (see BuildCheck). "" or
## "autoBuild": false in screen_config.json = never build, only say so.
var pnpm_path: String = "pnpm"
var auto_build: bool = true
var lan_host: String = ""
## "high" or "low" from screen_config.json ("" = not set). The Graphics autoload decides what is used.
var graphics: String = ""
## Where screen_config.json was found ("" = defaults).
var config_path: String = ""
## Absolute folder the data files were read from ("" = not found, fallback in use).
var data_dir: String = ""
var warnings: PackedStringArray = PackedStringArray()

var event: Dictionary = {}
var modes: Dictionary = {}       ## ModeId -> mode
var characters: Dictionary = {}  ## CharacterId -> character
var attacks: Dictionary = {}     ## ShapeId -> attack
var tips: Array = []

## Only used when data/event.json cannot be found, so the screen never crashes at the booth.
## The real numbers live in data/event.json.
const FALLBACK_EVENT: Dictionary = {
	"eventName": "JetPit",
	"aim": { "opacity": 0.12, "fadeMs": 100.0, "dashM": 0.25, "gapM": 0.2, "centreWidthM": 0.05,
		"centreOpacity": 0.3, "coneTickOpacity": 0.2, "edgeWidthM": 0.06, "edgeOpacity": 0.75 },
	"arena": { "halfWidthM": 15.0, "halfDepthM": 12.5, "playerRadiusM": 0.5, "obstacles": [], "water": [] },
}


func _init() -> void:
	_load_screen_config()
	_load_data()
	_find_repo_root()
	for w: String in warnings:
		push_warning("[Config] " + w)
	print("[Config] host=%s data=%s config=%s repo=%s" % [host, data_dir if data_dir != "" else "<fallback>",
		config_path if config_path != "" else "<defaults>", repo_root if repo_root != "" else "<not found>"])


# --- screen_config.json ---------------------------------------------------------

func _executable_dir() -> String:
	return OS.get_executable_path().get_base_dir()


func _project_dir() -> String:
	## Empty in an exported build (there is no project folder on disk).
	if OS.has_feature("template"):
		return ""
	return ProjectSettings.globalize_path("res://").trim_suffix("/")


func _load_screen_config() -> void:
	var candidates: Array[String] = [_executable_dir().path_join(CONFIG_FILE)]
	if _project_dir() != "":
		candidates.append(_project_dir().path_join(CONFIG_FILE))
	for path: String in candidates:
		if not FileAccess.file_exists(path):
			continue
		var parsed: Variant = _read_json(path)
		if parsed is Dictionary:
			var cfg: Dictionary = parsed
			config_path = path
			host = str(cfg.get("host", host)).strip_edges().trim_prefix("ws://").trim_prefix("http://").trim_suffix("/")
			fullscreen = bool(cfg.get("fullscreen", fullscreen))
			start_server = bool(cfg.get("startServer", start_server))
			node_path = str(cfg.get("node", node_path))
			pnpm_path = str(cfg.get("pnpm", pnpm_path))
			auto_build = bool(cfg.get("autoBuild", auto_build))
			lan_host = str(cfg.get("lanHost", lan_host)).strip_edges()
			graphics = str(cfg.get("graphics", graphics))
			var root: String = str(cfg.get("repoRoot", ""))
			if root != "":
				_repo_root_override = root if root.is_absolute_path() else path.get_base_dir().path_join(root).simplify_path()
			var dir: String = str(cfg.get("dataDir", ""))
			if dir != "":
				_data_dir_override = dir if dir.is_absolute_path() else path.get_base_dir().path_join(dir).simplify_path()
		else:
			warnings.append("%s is not a JSON object, using defaults" % path)
		break
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--host="):
			host = arg.trim_prefix("--host=")
		elif arg == "--windowed":
			fullscreen = false
		elif arg == "--no-server":
			start_server = false
	if DisplayServer.get_name() == "headless":
		start_server = false  # tests and tools never start a server
	if host == "":
		host = Protocol.DEFAULT_HOST


var _data_dir_override: String = ""
var _repo_root_override: String = ""


## The repo root is the folder with the server in it: `repoRoot` from screen_config.json, else the repo this
## project sits in (editor), else the nearest parent of the executable (an exported build in dist/screen).
func _find_repo_root() -> void:
	var candidates: Array[String] = []
	if _repo_root_override != "":
		candidates.append(_repo_root_override)
	if _project_dir() != "":
		candidates.append(_project_dir().path_join("../..").simplify_path())
	var dir: String = _executable_dir()
	for i: int in range(5):
		candidates.append(dir)
		var parent: String = dir.get_base_dir()
		if parent == dir or parent == "":
			break
		dir = parent
	for candidate: String in candidates:
		if FileAccess.file_exists(candidate.path_join("apps/server/package.json")):
			repo_root = candidate
			return


# --- data/*.json ----------------------------------------------------------------------

func _data_dir_candidates() -> Array[String]:
	var out: Array[String] = []
	if _data_dir_override != "":
		out.append(_data_dir_override)
	var dir: String = _executable_dir()
	for i: int in range(5):
		out.append(dir.path_join("data"))
		var parent: String = dir.get_base_dir()
		if parent == dir or parent == "":
			break
		dir = parent
	if _project_dir() != "":
		out.append(_project_dir().path_join("../../data").simplify_path())
	return out


func _load_data() -> void:
	for dir: String in _data_dir_candidates():
		if FileAccess.file_exists(dir.path_join("event.json")):
			data_dir = dir
			break
	if data_dir == "":
		warnings.append("data/event.json not found (set dataDir in screen_config.json). Using fallback arena.")
		event = FALLBACK_EVENT.duplicate(true)
		return

	var ev: Variant = _read_json(data_dir.path_join("event.json"))
	event = ev if ev is Dictionary else FALLBACK_EVENT.duplicate(true)
	modes = _index_by(_read_json(data_dir.path_join("modes.json")), "id")
	characters = _index_by(_read_json(data_dir.path_join("characters.json")), "id")
	attacks = _index_by(_read_json(data_dir.path_join("attacks.json")), "shape")
	var t: Variant = _read_json(data_dir.path_join("tips.json"))
	tips = t if t is Array else []


func _read_json(path: String) -> Variant:
	var text: String = FileAccess.get_file_as_string(path)
	if text == "":
		warnings.append("cannot read %s" % path)
		return null
	var parsed: Variant = JSON.parse_string(text)
	if parsed == null:
		warnings.append("bad JSON in %s" % path)
	return parsed


func _index_by(list: Variant, key: String) -> Dictionary:
	var out: Dictionary = {}
	if list is Array:
		for item: Variant in list:
			if item is Dictionary and (item as Dictionary).has(key):
				out[str((item as Dictionary)[key])] = item
	return out


# --- typed accessors ----------------------------------------------------------------

func arena() -> Dictionary:
	var a: Variant = event.get("arena", {})
	return a if a is Dictionary else {}


## The arena is a rectangle centred on the origin: x in +-half_width, z in +-half_depth.
func arena_half_width() -> float:
	return float(arena().get("halfWidthM", 15.0))


func arena_half_depth() -> float:
	return float(arena().get("halfDepthM", 12.5))


func player_radius() -> float:
	return float(arena().get("playerRadiusM", 0.5))


## A number of the Bug Swarm mode (`data/modes.json`, `bug_swarm.params`).
func bug_param(key: String, fallback: float) -> float:
	var mode: Variant = modes.get(Protocol.MODE_BUG_SWARM, {})
	var params: Variant = (mode as Dictionary).get("params", {}) if mode is Dictionary else {}
	if params is Dictionary and (params as Dictionary).get(key) != null:
		return float((params as Dictionary)[key])
	return fallback


## How big a bug of `kind` is next to a fighter (its body radius = this times `player_radius()`).
func bug_scale(kind: String) -> float:
	return bug_param(kind + "Scale", 1.0)


func obstacles() -> Array:
	var o: Variant = arena().get("obstacles", [])
	return o if o is Array else []


## Ponds: they stop feet, shots fly over.
func water() -> Array:
	var w: Variant = arena().get("water", [])
	return w if w is Array else []


func aim() -> Dictionary:
	var a: Variant = event.get("aim", {})
	if a is Dictionary:
		return a
	return FALLBACK_EVENT["aim"]


func aim_num(key: String) -> float:
	var fallback: Dictionary = FALLBACK_EVENT["aim"]
	return float(aim().get(key, fallback.get(key, 0.0)))


func character_name(id: String) -> String:
	var c: Variant = characters.get(id)
	return str((c as Dictionary).get("name", id)) if c is Dictionary else id.capitalize()


## Fewest players any enabled mode needs: below this the server will not start a round.
func min_players_to_start() -> int:
	var enabled: Variant = event.get("enabledModes", [])
	var least: int = 0
	for id: Variant in (enabled if enabled is Array else []):
		var mode: Variant = modes.get(str(id))
		if mode is Dictionary:
			var need: int = int((mode as Dictionary).get("minPlayers", 1))
			least = need if least == 0 else mini(least, need)
	return maxi(least, 1)


func mode_name(id: String) -> String:
	var m: Variant = modes.get(id)
	return str((m as Dictionary).get("name", id)) if m is Dictionary else id.capitalize()


func mode_description(id: String) -> String:
	var m: Variant = modes.get(id)
	return str((m as Dictionary).get("description", "")) if m is Dictionary else ""


func attack_symbol(shape: String) -> String:
	var a: Variant = attacks.get(shape)
	return str((a as Dictionary).get("symbol", "?")) if a is Dictionary else "?"


## An attack's `effect.id` from data/attacks.json ("" when unknown).
func effect_id(shape: String) -> String:
	var a: Variant = attacks.get(shape)
	var effect: Variant = (a as Dictionary).get("effect") if a is Dictionary else null
	return str((effect as Dictionary).get("id", "")) if effect is Dictionary else ""


## One number from an attack's `effect.params`, or `fallback` when it is not there.
func effect_param(shape: String, key: String, fallback: float) -> float:
	var a: Variant = attacks.get(shape)
	var effect: Variant = (a as Dictionary).get("effect") if a is Dictionary else null
	var params: Variant = (effect as Dictionary).get("params") if effect is Dictionary else null
	return float((params as Dictionary).get(key, fallback)) if params is Dictionary else fallback


## Blast radius in metres of a thrown bomb (effect `explode`, Rusty's `&`), 0 for every other attack.
func blast_radius(shape: String) -> float:
	var a: Variant = attacks.get(shape)
	if not a is Dictionary:
		return 0.0
	var effect: Variant = (a as Dictionary).get("effect")
	if not effect is Dictionary or str((effect as Dictionary).get("id", "")) != "explode":
		return 0.0
	var params: Variant = (effect as Dictionary).get("params")
	return float((params as Dictionary).get("blastM", 0.0)) if params is Dictionary else 0.0


## The largest bomb blast of any attack, for the `BOOM!` fx (an fx does not say which attack made it).
func largest_blast() -> float:
	var best: float = 0.0
	for shape: String in attacks:
		best = maxf(best, blast_radius(shape))
	return best


## Max range in metres of a projectile attack, 0 for anything else.
func projectile_range(shape: String) -> float:
	var a: Variant = attacks.get(shape)
	if not a is Dictionary:
		return 0.0
	var geometry: Variant = (a as Dictionary).get("geometry")
	return float((geometry as Dictionary).get("rangeM", 0.0)) if geometry is Dictionary else 0.0


## What the aim indicator draws for an attack: { length, width, cone_half } in metres / radians, or {} when
## the attack does not travel (heal, reflect, trap, wall) or is unknown. Read straight from the attack's
## `geometry` in data/attacks.json, the same numbers the server simulates with.
## Mirror of `aimShapeOf` in packages/shared/src/attackGeometry.ts (kept equal by apps/screen/tests/aim_dump.gd).
func aim_shape(shape: String) -> Dictionary:
	var a: Variant = attacks.get(shape)
	if not a is Dictionary:
		return {}
	var geometry: Variant = (a as Dictionary).get("geometry")
	if not geometry is Dictionary:
		return {}
	var g: Dictionary = geometry
	match str(g.get("type", "")):
		"projectile":
			var fan: bool = int(g.get("pellets", 1)) > 1
			return {
				"length": float(g.get("rangeM", 0.0)),
				"width": float(g.get("radiusM", 0.0)) * 2.0,
				"cone_half": deg_to_rad(float(g.get("spreadDeg", 0.0))) * 0.5 if fan else 0.0,
			}
		"cone":
			return {
				"length": float(g.get("rangeM", 0.0)),
				"width": 0.0,
				"cone_half": deg_to_rad(float(g.get("coneDeg", 0.0))) * 0.5,
			}
		"beam":
			return {
				"length": float(g.get("rangeM", 0.0)),
				"width": float(g.get("widthM", 0.0)),
				"cone_half": 0.0,
			}
	return {}


## An attack's `geometry` from data/attacks.json ({} when unknown).
func geometry(shape: String) -> Dictionary:
	var a: Variant = attacks.get(shape)
	if not a is Dictionary:
		return {}
	var g: Variant = (a as Dictionary).get("geometry")
	return g if g is Dictionary else {}


## "projectile", "cone", "beam", "spin", "wall", "self", or "" when unknown.
func geometry_type(shape: String) -> String:
	return str(geometry(shape).get("type", ""))


## A tip for this character (or any tip), as one display line. "" when there are none.
func tip_for(character: String) -> String:
	var pool: Array = []
	for t: Variant in tips:
		if t is Dictionary and str((t as Dictionary).get("ref", "")) == character:
			pool.append(t)
	if pool.is_empty():
		pool = tips
	if pool.is_empty():
		return ""
	var tip: Dictionary = pool[randi() % pool.size()]
	var line: String = str(tip.get("text", ""))
	var win: String = str(tip.get("win", ""))
	var mac: String = str(tip.get("mac", ""))
	if win != "" or mac != "":
		line += "\nWin: %s   ·   Mac: %s" % [win, mac]
	return line
