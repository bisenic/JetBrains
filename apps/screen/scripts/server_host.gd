extends Node
## Autoload `ServerHost`: the screen owns the game server. Starting the game starts it, quitting stops it.
##
## On start it asks `http://<host>/healthz`:
##   - a server answers (for example `pnpm dev`): use it, and never stop it;
##   - nothing answers and the host is this machine: start `node apps/server/dist/server.mjs --exit-with-screen`
##     directly with OS.create_process (no pnpm in between, so there is exactly one process to stop), show
##     "Starting server...", and let Net connect when /healthz answers.
## On quit (window close, Alt+F4, get_tree().quit()) it stops only the server it started. On Windows the whole
## process tree is killed, so no node process is left holding the port.
## If the game crashes or is killed, nobody runs this code: the server then stops on its own, because
## `--exit-with-screen` makes it exit when no screen has been connected for ~10 s.
##
## This only starts and stops a process. The screen still never simulates the game.

signal ready_to_connect

enum State { CHECKING, EXTERNAL, STARTING, OWNED, FAILED }

const SERVER_ENTRY: String = "apps/server/dist/server.mjs"
const LOG_FILE: String = "data/runtime/server.log"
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
		stop_server()
		get_tree().quit()


func _exit_tree() -> void:
	stop_server()


## Stop the server this screen started (or adopted). Safe to call twice; does nothing for an external server.
func stop_server() -> void:
	if pid <= 0:
		return
	var target: int = pid
	pid = -1
	if OS.get_name() == "Windows":
		# /T = the whole tree, /F = now: nothing may be left holding the port.
		var out: Array = []
		OS.execute("taskkill", ["/PID", str(target), "/T", "/F"], out, true)
		print("[ServerHost] stopped server pid %d: %s" % [target, " ".join(out).strip_edges()])
	else:
		OS.kill(target)
		print("[ServerHost] stopped server pid %d" % target)


func _process(delta: float) -> void:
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
		# A server an earlier run of this screen started (it lives ~10 s without a screen): it is ours again.
		pid = int(h["pid"])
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

func _start() -> void:
	var entry: String = Config.repo_root.path_join(SERVER_ENTRY)
	if Config.repo_root == "" or not FileAccess.file_exists(entry):
		_fail("The server is not built (%s is missing). Run `pnpm i` and `pnpm build` in the repo, or set repoRoot in screen_config.json." % (entry if Config.repo_root != "" else SERVER_ENTRY))
		return
	# The server reads the same data files this screen read, so the aim indicator and the hits cannot differ.
	if Config.data_dir != "":
		OS.set_environment("SB_DATA_DIR", Config.data_dir)
	if Config.lan_host != "":
		OS.set_environment("SB_HOST", Config.lan_host)
	var args: PackedStringArray = PackedStringArray([
		entry,
		"--exit-with-screen",
		"--port=%d" % _port(),
		"--log-file=%s" % Config.repo_root.path_join(LOG_FILE),
	])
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
