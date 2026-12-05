extends Node
## Autoload `Net`: the screen's only WebSocket connection (`ws://<host>/ws?role=screen`).
##
## - Connects as soon as ServerHost says a server is there (it starts one if needed), auto-reconnects with 1/2/4/5 s backoff, answers `ping` with `pong`.
## - Treats a connection that stays silent past the heartbeat timeout as dead and reconnects.
## - Emits one signal per server -> screen event (see Protocol.SCREEN_EVENT_SIGNALS), payload = the `d` object.
## - Keeps a server clock estimate from snapshot timestamps (`server_now_ms`).
## It never interprets game rules.

signal connection_changed(connected: bool)
signal config_received(d: Dictionary)
signal phase_received(d: Dictionary)
signal lobby_received(d: Dictionary)
signal glyph_received(d: Dictionary)
signal snapshot_received(d: Dictionary)
signal fx_received(d: Dictionary)
signal round_end_received(d: Dictionary)

## Snapshots can be ~2-4 KB each; give the inbound buffer plenty of room.
const INBOUND_BUFFER_BYTES: int = 1 << 20
## Clock offset estimate decays this much per second so it can follow a slow clock drift.
const CLOCK_DECAY_MS_PER_S: float = 2.0

var url: String = ""
var connected: bool = false
## Seconds until the next attempt while disconnected (for the status line).
var retry_in_s: float = 0.0
var messages_received: int = 0
var counts: Dictionary = {}  ## event -> count (debug)

var _peer: WebSocketPeer = null
var _attempt: int = 0
var _retry_at_ms: int = 0
var _last_message_ms: int = 0
var _opened: bool = false

## server_ms ≈ local unix ms + _clock_offset. 0 until the first snapshot (same machine at the booth).
var _clock_offset: float = 0.0
var _clock_synced: bool = false
var _last_clock_ms: int = 0
var _verbose: bool = false


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_verbose = OS.get_cmdline_user_args().has("--verbose")
	url = Protocol.screen_url(Config.host)
	# ServerHost first finds or starts the server; connecting earlier would only burn reconnect backoff.
	if ServerHost.can_connect:
		_connect()
	else:
		ServerHost.ready_to_connect.connect(_connect)


func _exit_tree() -> void:
	if _peer != null:
		_peer.close()
	if _verbose:
		print("[Net] received %d messages: %s" % [messages_received, counts])


## Server time in ms (float), estimated from snapshot timestamps.
func server_now_ms() -> float:
	return Time.get_unix_time_from_system() * 1000.0 + _clock_offset


func http_url(path: String) -> String:
	return Protocol.http_url(Config.host, path)


# --- operator intents (the Esc menu) ---------------------------------------------------

## Ask the server to start the next round from the lobby. It decides whether it can.
func send_start() -> void:
	_send(Protocol.START, {})


## Ask the server to pause / resume the running round.
func send_pause(paused: bool) -> void:
	_send(Protocol.PAUSE, { "paused": paused })


## Ask the server to send everybody back to the lobby (ends a running round).
func send_to_lobby() -> void:
	_send(Protocol.TO_LOBBY, {})


# --- connection ---------------------------------------------------------------------

func _connect() -> void:
	_peer = WebSocketPeer.new()
	_peer.inbound_buffer_size = INBOUND_BUFFER_BYTES
	_opened = false
	var err: Error = _peer.connect_to_url(url)
	if err != OK:
		push_warning("[Net] connect_to_url(%s) failed: %s" % [url, error_string(err)])
		_peer = null
		_schedule_retry()
	else:
		_last_message_ms = Time.get_ticks_msec()


func _schedule_retry() -> void:
	var delays: Array[int] = Protocol.RECONNECT_BACKOFF_MS
	var delay: int = delays[mini(_attempt, delays.size() - 1)]
	_attempt += 1
	_retry_at_ms = Time.get_ticks_msec() + delay
	if _verbose:
		print("[Net] retry in %d ms" % delay)


func _set_connected(value: bool) -> void:
	if connected == value:
		return
	connected = value
	print("[Net] %s %s" % ["connected to" if value else "disconnected from", url])
	connection_changed.emit(value)


func _process(_delta: float) -> void:
	var now: int = Time.get_ticks_msec()
	if not ServerHost.can_connect:
		return
	if _peer == null:
		retry_in_s = maxf(0.0, float(_retry_at_ms - now) / 1000.0)
		if now >= _retry_at_ms:
			_connect()
		return

	_peer.poll()
	match _peer.get_ready_state():
		WebSocketPeer.STATE_OPEN:
			if not _opened:
				_opened = true
				_attempt = 0
				_last_message_ms = now
				_set_connected(true)
			while _peer.get_available_packet_count() > 0:
				var packet: PackedByteArray = _peer.get_packet()
				_last_message_ms = now
				_handle(packet.get_string_from_utf8())
			if now - _last_message_ms > Protocol.HEARTBEAT_TIMEOUT_MS:
				push_warning("[Net] no message for %d ms, reconnecting" % (now - _last_message_ms))
				_peer.close()
				_drop()
		WebSocketPeer.STATE_CONNECTING:
			if now - _last_message_ms > Protocol.HEARTBEAT_TIMEOUT_MS:
				_drop()
		WebSocketPeer.STATE_CLOSING:
			pass
		WebSocketPeer.STATE_CLOSED:
			_drop()


func _drop() -> void:
	_peer = null
	_opened = false
	_set_connected(false)
	_schedule_retry()


func _send(event: String, data: Variant = null) -> void:
	if _peer == null or _peer.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	var envelope: Dictionary = { "t": event }
	if data != null:
		envelope["d"] = data
	_peer.send_text(JSON.stringify(envelope))


# --- messages -------------------------------------------------------------------------

func _handle(raw: String) -> void:
	var parsed: Variant = JSON.parse_string(raw)
	if not parsed is Dictionary:
		return
	var envelope: Dictionary = parsed
	var event: Variant = envelope.get("t")
	if not event is String or (event as String).is_empty():
		return
	var t: String = event
	messages_received += 1
	counts[t] = int(counts.get(t, 0)) + 1

	if t == Protocol.PING:
		_send(Protocol.PONG)
		return
	if not Protocol.SCREEN_EVENT_SIGNALS.has(t):
		return  # an event this screen does not render (forward compatible)
	var payload: Variant = envelope.get("d", {})
	var d: Dictionary = payload if payload is Dictionary else {}
	if t == Protocol.SNAPSHOT:
		_sync_clock(float(d.get("t", 0.0)))
	emit_signal(StringName(Protocol.SCREEN_EVENT_SIGNALS[t]), d)


## Keep the largest observed (server_t - local_t): the least-delayed sample is the best estimate.
## Decays slowly so a drifting or reset clock is followed; snaps when far off.
func _sync_clock(server_t: float) -> void:
	if server_t <= 0.0:
		return
	var local_ms: float = Time.get_unix_time_from_system() * 1000.0
	var sample: float = server_t - local_ms
	var now: int = Time.get_ticks_msec()
	if _clock_synced:
		_clock_offset -= CLOCK_DECAY_MS_PER_S * float(now - _last_clock_ms) / 1000.0
	_last_clock_ms = now
	if not _clock_synced or sample > _clock_offset or absf(sample - _clock_offset) > 1000.0:
		_clock_offset = sample
		_clock_synced = true
