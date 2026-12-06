extends Node
## Autoload `ServerHost`: the screen owns the game server. Starting the game starts it, quitting stops it.
##
## On start it asks `http://<host>/healthz`:
##   - a server answers (for example `pnpm dev`): use it, and never stop it;
##   - nothing answers and the host is this machine: if the build is older than the code (BuildCheck), first run
##     `pnpm build` ("Building server..."), then start `node apps/server/dist/server.mjs --exit-with-screen
##     --parent-pid=<this screen>` directly with OS.create_process (no pnpm in between, so there is exactly one
##     process to stop), show "Starting server...", and let Net connect when /healthz answers.
## On quit (window close, Alt+F4, get_tree().quit()) it stops only the server it started. On Windows the whole
## process tree is killed, so no node process is left holding the port.
## If the game crashes or is stopped from the Godot editor, nobody runs this code: the server then stops on its
## own within ~1 s, because `--parent-pid` makes it exit when this screen's process is gone (and
## `--exit-with-screen` when no screen has been connected for ~10 s, as a second net).
##
## This only starts and stops a process. The screen still never simulates the game.

signal ready_to_connect

enum State { CHECKING, EXTERNAL, BUILDING, STARTING, OWNED, FAILED }

const SERVER_ENTRY: String = "apps/server/dist/server.mjs"
const LOG_FILE: String = "data/runtime/server.log"
const BUILD_LOG_FILE: String = "data/runtime/build.log"
const BUILD_TIMEOUT_S: float = 300.0
const PROBE_TIMEOUT_S: float = 1.5
const POLL_EVERY_S: float = 0.3
const START_TIMEOUT_S: float = 25.0

var state: State = State.CHECKING
## Net may connect now (a server is up, or we cannot start one and it should just keep trying).
var can_connect: bool = false
## One line for the operator while there is no connection ("" = nothing to say).
var message: String = "Looking for the game server..."
## Pid of the server this screen is responsible for, -1 = none.
var pid: int = -1

var _http: HTTPRequest
var _started_at_ms: int = 0
var _poll_in_s: float = 0.0
var _probing: bool = false
## Pid of a running `pnpm build`, -1 = none.
var _build_pid: int = -1


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	# The window close button must reach _notification before the tree is gone.
	get_tree().auto_accept_quit = false
	_http = HTTPRequest.new()
	_http.timeout = PROBE_TIMEOUT_S
	add_child(_http)
	_http.request_completed.connect(_on_probe)
	_probe()


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST:
		_stop_build()
		stop_server()
		get_tree().quit()


func _exit_tree() -> void:
	_stop_build()
	stop_server()


func _stop_build() -> void:
	if _build_pid <= 0:
		return
	_kill_tree(_build_pid)
	_build_pid = -1


## Stop the server this screen started (or adopted). Safe to call twice; does nothing for an external server.
func stop_server() -> void:
	if pid <= 0:
		return
	var target: int = pid
	pid = -1
	_kill_tree(target)
	print("[ServerHost] stopped server pid %d" % target)


func _kill_tree(target: int) -> void:
	if OS.get_name() == "Windows":
		# /T = the whole tree, /F = now: nothing may be left holding the port.
		var out: Array = []
		OS.execute("taskkill", ["/PID", str(target), "/T", "/F"], out, true)
	else:
		OS.kill(target)


func _process(delta: float) -> void:
	if state == State.BUILDING:
		_poll_in_s -= delta
		if _poll_in_s <= 0.0:
			_poll_build()
		return
	if state != State.STARTING or _probing:
		return
	_poll_in_s -= delta
	if _poll_in_s > 0.0:
		return
	if pid > 0 and not OS.is_process_running(pid):
		pid = -1
		_fail("The server stopped while starting. See %s" % Config.repo_root.path_join(LOG_FILE))
		return
	if float(Time.get_ticks_msec() - _started_at_ms) / 1000.0 > START_TIMEOUT_S:
		_fail("The server did not answer after %d s. See %s" % [int(START_TIMEOUT_S), Config.repo_root.path_join(LOG_FILE)])
		return
	_probe()


# --- probing --------------------------------------------------------------------------

func _probe() -> void:
	_probing = true
	if _http.request(Protocol.http_url(Config.host, "/healthz")) != OK:
		_probing = false
		_on_no_server()


func _on_probe(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	_probing = false
	var health: Variant = JSON.parse_string(body.get_string_from_utf8()) if result == HTTPRequest.RESULT_SUCCESS and code == 200 else null
	if not health is Dictionary or not bool((health as Dictionary).get("ok", false)):
		_on_no_server()
		return
	var h: Dictionary = health
	if state == State.STARTING:
		_enter(State.OWNED, "")
	elif bool(h.get("exitWithScreen", false)) and int(h.get("screens", 0)) == 0 and int(h.get("pid", 0)) > 0 and _is_local():
		# A server an earlier run of this screen started (it lives ~10 s without a screen): it is ours again,
		# unless the code changed since it was built. Then stop it and build and start a fresh one.
		pid = int(h["pid"])
		if _needs_build():
			print("[ServerHost] the running server is older than the code: restarting it")
			stop_server()
			_start()
			return
		_enter(State.OWNED, "")
	else:
		_enter(State.EXTERNAL, "")
	print("[ServerHost] %s server at %s%s" % ["own" if state == State.OWNED else "external", Config.host,
		" (pid %d)" % pid if pid > 0 else ""])
	_allow_connect()


func _on_no_server() -> void:
	if state == State.STARTING:
		_poll_in_s = POLL_EVERY_S
		return
	if state != State.CHECKING:
		return
	if not Config.start_server or not _is_local():
		# Not ours to start (another machine, or switched off): Net keeps trying to connect.
		_enter(State.EXTERNAL, "")
		_allow_connect()
		return
	_start()


# --- starting --------------------------------------------------------------------------

## A game opened from the Finder, the Dock or the Godot editor on a Mac gets a bare PATH (/usr/bin:/bin:...),
## without the places Node and pnpm are usually installed in, so `node` and `pnpm` would not be found even
## though they work in a terminal. Add those places (after what is already there, so a set PATH still wins).
func _extend_path() -> void:
	if OS.get_name() == "Windows":
		return
	var home: String = OS.get_environment("HOME")
	var extra: Array[String] = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"]
	if home != "":
		extra.append_array([home.path_join(".volta/bin"), home.path_join("Library/pnpm"),
			home.path_join(".local/share/pnpm"), home.path_join(".local/bin"),
			home.path_join("Library/Application Support/fnm/aliases/default/bin"),
			home.path_join(".local/share/fnm/aliases/default/bin")])
		# nvm: the newest Node it has installed.
		var nvm: String = home.path_join(".nvm/versions/node")
		var versions: Array = Array(DirAccess.get_directories_at(nvm))
		versions.sort_custom(func(a: String, b: String) -> bool: return a.naturalnocasecmp_to(b) < 0)
		if not versions.is_empty():
			extra.append(nvm.path_join(str(versions.back())).path_join("bin"))
	var parts: PackedStringArray = OS.get_environment("PATH").split(":", false)
	for dir: String in extra:
		if not parts.has(dir) and DirAccess.dir_exists_absolute(dir):
			parts.append(dir)
	OS.set_environment("PATH", ":".join(parts))


func _start() -> void:
	_extend_path()
	if Config.repo_root == "":
		_fail("Cannot find the repo (%s). Set repoRoot in screen_config.json." % SERVER_ENTRY)
		return
	if _needs_build():
		if Config.auto_build and Config.pnpm_path != "":
			_build()
			return
		push_warning("[ServerHost] the server is older than the code, and autoBuild is off: starting it anyway")
	_launch()


## The build is missing or older than its sources.
func _needs_build() -> bool:
	return Config.repo_root != "" and BuildCheck.is_stale(Config.repo_root)


# --- building ---------------------------------------------------------------------------

## `pnpm build` in the repo, in the background (the window keeps drawing), output in data/runtime/build.log.
func _build() -> void:
	var root: String = Config.repo_root
	var log_path: String = root.path_join(BUILD_LOG_FILE)
	DirAccess.make_dir_recursive_absolute(log_path.get_base_dir())
	# A tiny script does the cd and the redirect, so no shell quoting goes through create_process.
	var windows: bool = OS.get_name() == "Windows"
	var script_path: String = root.path_join("data/runtime/build." + ("cmd" if windows else "sh"))
	var script: String
	if windows:
		# Quote pnpm only when its path has a space: `call "pnpm"` fails with pnpm's own Windows shim
		# (AppData\Local\pnpm\pnpm.CMD: "The system cannot find the path specified"), `call pnpm` works.
		var pnpm: String = Config.pnpm_path.replace("/", "\\")
		if pnpm.contains(" "):
			pnpm = "\"%s\"" % pnpm
		script = "@echo off\r\ncd /d \"%s\"\r\ncall %s build > \"%s\" 2>&1\r\nexit /b %%ERRORLEVEL%%\r\n" % [
			root.replace("/", "\\"), pnpm, log_path.replace("/", "\\")]
	else:
		script = "#!/bin/sh\ncd \"%s\" || exit 1\n\"%s\" build > \"%s\" 2>&1\n" % [root, Config.pnpm_path, log_path]
	var f: FileAccess = FileAccess.open(script_path, FileAccess.WRITE)
	if f == null:
		_fail("Cannot write %s to build the server." % script_path)
		return
	f.store_string(script)
	f.close()
	_build_pid = OS.create_process("cmd.exe" if windows else "sh", ["/c", script_path.replace("/", "\\")] if windows else [script_path])
	if _build_pid <= 0:
		_build_pid = -1
		_fail("Cannot run `%s build`. Install pnpm, or set \"pnpm\" in screen_config.json." % Config.pnpm_path)
		return
	print("[ServerHost] the server is older than the code: building (pid %d, log %s)" % [_build_pid, log_path])
	_started_at_ms = Time.get_ticks_msec()
	_poll_in_s = POLL_EVERY_S
	_enter(State.BUILDING, "Building server (the code changed)...")


func _poll_build() -> void:
	_poll_in_s = POLL_EVERY_S
	var log_path: String = Config.repo_root.path_join(BUILD_LOG_FILE)
	if OS.is_process_running(_build_pid):
		if float(Time.get_ticks_msec() - _started_at_ms) / 1000.0 > BUILD_TIMEOUT_S:
			_stop_build()
			_fail("The build took more than %d s. See %s" % [int(BUILD_TIMEOUT_S), log_path])
		return
	var code: int = OS.get_process_exit_code(_build_pid)
	_build_pid = -1
	if code != 0 or BuildCheck.is_stale(Config.repo_root):
		_fail("The server build failed (exit %d). See %s" % [code, log_path])
		return
	print("[ServerHost] build done in %.1f s" % (float(Time.get_ticks_msec() - _started_at_ms) / 1000.0))
	_launch()


# --- launching --------------------------------------------------------------------------

func _launch() -> void:
	var entry: String = Config.repo_root.path_join(SERVER_ENTRY)
	if not FileAccess.file_exists(entry):
		_fail("The server is not built (%s is missing). Run `pnpm i` and `pnpm build` in the repo, or set repoRoot in screen_config.json." % entry)
		return
	# The server reads the same data files this screen read, so the aim indicator and the hits cannot differ.
	if Config.data_dir != "":
		OS.set_environment("SB_DATA_DIR", Config.data_dir)
	if Config.lan_host != "":
		OS.set_environment("SB_HOST", Config.lan_host)
	var args: PackedStringArray = PackedStringArray([
		entry,
		"--exit-with-screen",
		"--parent-pid=%d" % OS.get_process_id(),
		"--port=%d" % _port(),
		"--log-file=%s" % Config.repo_root.path_join(LOG_FILE),
	])
	# Run from the Godot editor = somebody is developing: the phones get the fighter playground (tester panel).
	# An exported build (the booth) never passes it.
	if OS.has_feature("editor"):
		args.append("--playground")
	pid = OS.create_process(Config.node_path, args)
	if pid <= 0:
		pid = -1
		_fail("Cannot start `%s`. Install Node 22+ or set \"node\" in screen_config.json." % Config.node_path)
		return
	print("[ServerHost] started server pid %d: %s %s" % [pid, Config.node_path, " ".join(args)])
	_started_at_ms = Time.get_ticks_msec()
	_poll_in_s = POLL_EVERY_S
	_enter(State.STARTING, "Starting server...")


func _fail(text: String) -> void:
	push_warning("[ServerHost] " + text)
	_enter(State.FAILED, text)
	_allow_connect()  # someone may still start a server by hand


func _enter(next: State, text: String) -> void:
	state = next
	message = text


func _allow_connect() -> void:
	if can_connect:
		return
	can_connect = true
	ready_to_connect.emit()


func _is_local() -> bool:
	var name: String = Config.host.get_slice(":", 0)
	return name == "127.0.0.1" or name == "localhost"


func _port() -> int:
	var parts: PackedStringArray = Config.host.split(":")
	return int(parts[1]) if parts.size() > 1 and parts[1].is_valid_int() else 80
