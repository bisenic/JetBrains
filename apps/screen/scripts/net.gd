extends Node
## Autoload `Net`: the screen's only WebSocket connection (`ws://<host>/ws?role=screen`).
##
## - Connects as soon as ServerHost says a server is there (it starts one if needed), auto-reconnects with 1/2/4/5 s backoff, answers `ping` with `pong`.
## - Treats a connection that stays silent past the heartbeat timeout as dead and reconnects.
## - Emits one signal per server -> screen event (see Protocol.SCREEN_EVENT_SIGNALS), payload = the `d` object.
## - Keeps a server clock estimate from snapshot timestamps (`server_now_ms`).
## - Replay: `--replay=<file>` after `--` (or `load_replay`) plays a recording made by scripts/record-screen.ts
##   instead of a live server, on the engine's own clock. So a round can be rendered offline, frame by frame
##   (`--write-movie`), and cut to any moment with `replay_seek`. The trailer is filmed this way (trailer.gd).
## It never interprets game rules.

signal connection_changed(connected: bool)
signal config_received(d: Dictionary)
signal phase_received(d: Dictionary)
signal lobby_received(d: Dictionary)
signal glyph_received(d: Dictionary)
signal snapshot_received(d: Dictionary)
signal fx_received(d: Dictionary)
signal round_end_received(d: Dictionary)
## Replay only: the clock jumped (`replay_seek`), so buffered snapshots are from another moment.
signal time_jumped()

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
var _last_clock_ms: float = 0.0
var _verbose: bool = false

## A seek hands out the snapshots of this many ms before the new moment, so the views have something to draw.
const REPLAY_SEEK_SNAPSHOTS_MS: float = 400.0
## ...and this many of the latest drawings (shots in flight and loaded charges point at them).
const REPLAY_SEEK_GLYPHS: int = 200

## True while a recording is played instead of a server connection.
var replaying: bool = false
var _replay: Array[Dictionary] = []  ## { at: ms since the recording began, t: event, d: payload }
var _replay_next: int = 0
var _replay_ms: float = 0.0
var _replay_phase: String = ""       ## the last `phase` payload given out (JSON), so a seek does not repeat it


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_verbose = OS.get_cmdline_user_args().has("--verbose")
	url = Protocol.screen_url(Config.host)
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--replay="):
			replaying = true
			# Deferred: the views connect to the signals in their own _ready, after this autoload's.
			(func() -> void:
				if load_replay(arg.trim_prefix("--replay=")):
					replay_seek(_replay_from_ms())).call_deferred()
			return
		if arg.begins_with("--trailer="):
			replaying = true  # the trailer director loads its own recording
			return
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
	return _local_ms() + _clock_offset


## The clock the server time is estimated against: the wall clock, or the replay's own position.
func _local_ms() -> float:
	return _replay_ms if replaying else Time.get_unix_time_from_system() * 1000.0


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


func _process(delta: float) -> void:
	if replaying:
		_replay_tick(delta)
		return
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
	_dispatch(t, envelope.get("d", {}))


func _dispatch(t: String, payload: Variant) -> void:
	var d: Dictionary = payload if payload is Dictionary else {}
	if t == Protocol.SNAPSHOT:
		_sync_clock(float(d.get("t", 0.0)))
	emit_signal(StringName(Protocol.SCREEN_EVENT_SIGNALS[t]), d)


## Keep the largest observed (server_t - local_t): the least-delayed sample is the best estimate.
## Decays slowly so a drifting or reset clock is followed; snaps when far off.
func _sync_clock(server_t: float) -> void:
	if server_t <= 0.0:
		return
	var local_ms: float = _local_ms()
	var sample: float = server_t - local_ms
	if _clock_synced:
		_clock_offset -= CLOCK_DECAY_MS_PER_S * (local_ms - _last_clock_ms) / 1000.0
	_last_clock_ms = local_ms
	if not _clock_synced or sample > _clock_offset or absf(sample - _clock_offset) > 1000.0:
		_clock_offset = sample
		_clock_synced = true


# --- replay ---------------------------------------------------------------------------

## Plays the recording at `path` from now on instead of a server. The views start clean, as after a reconnect.
## Call `replay_seek` next to choose the moment.
func load_replay(path: String) -> bool:
	var file: FileAccess = FileAccess.open(path, FileAccess.READ)
	if file == null:
		push_error("[Net] cannot read the recording %s" % path)
		return false
	_replay.clear()
	while not file.eof_reached():
		var line: String = file.get_line()
		var parsed: Variant = JSON.parse_string(line) if not line.is_empty() else null
		if parsed is Dictionary and (parsed as Dictionary).get("t") is String:
			_replay.append(parsed)
	replaying = true
	_peer = null
	_replay_next = 0
	_replay_ms = 0.0
	_replay_phase = ""
	print("[Net] replaying %s: %d messages, %.1f s" % [path, _replay.size(), replay_length_ms() / 1000.0])
	connected = false
	_set_connected(true)
	return not _replay.is_empty()


## `--replay-from=<s>`: where a `--replay` starts, in seconds after the recorded round began (0 = the very
## start of the recording, lobby included).
func _replay_from_ms() -> float:
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--replay-from="):
			return replay_round_start_ms() + float(arg.trim_prefix("--replay-from=")) * 1000.0
	return 0.0


func replay_length_ms() -> float:
	return float(_replay[_replay.size() - 1]["at"]) if not _replay.is_empty() else 0.0


## When the recorded round began (its first `phase: playing`), in ms from the start of the recording.
func replay_round_start_ms() -> float:
	for m: Dictionary in _replay:
		if m["t"] == Protocol.PHASE and str((m.get("d", {}) as Dictionary).get("phase", "")) == Protocol.PHASE_PLAYING:
			return float(m["at"])
	return 0.0


## Jumps to `ms` of the recording: gives out the state as it stood then (config, lobby, phase, the latest
## drawings and the last few snapshots) and plays on from there. Effects (`fx`) of the skipped time are not
## replayed, and a phase that did not change is not announced again.
func replay_seek(ms: float) -> void:
	_replay_ms = maxf(ms, 0.0)
	_clock_synced = false
	time_jumped.emit()
	var state: Dictionary = {}
	var glyphs: Array[Dictionary] = []
	var snapshots: Array[Dictionary] = []
	_replay_next = 0
	while _replay_next < _replay.size() and float(_replay[_replay_next]["at"]) <= _replay_ms:
		var m: Dictionary = _replay[_replay_next]
		_replay_next += 1
		var t: String = m["t"]
		if t == Protocol.CONFIG or t == Protocol.LOBBY or t == Protocol.PHASE:
			state[t] = m.get("d", {})
		elif t == Protocol.GLYPH:
			glyphs.append(m)
		elif t == Protocol.SNAPSHOT and float(m["at"]) >= _replay_ms - REPLAY_SEEK_SNAPSHOTS_MS:
			snapshots.append(m)
	for t: String in [Protocol.CONFIG, Protocol.LOBBY, Protocol.PHASE]:
		if not state.has(t):
			continue
		if t == Protocol.PHASE:
			var phase: String = JSON.stringify(state[t])
			if phase == _replay_phase:
				continue
			_replay_phase = phase
		_dispatch(t, state[t])
	for m: Dictionary in glyphs.slice(maxi(glyphs.size() - REPLAY_SEEK_GLYPHS, 0)) + snapshots:
		_dispatch(str(m["t"]), m.get("d", {}))


func _replay_tick(delta: float) -> void:
	_replay_ms += delta * 1000.0
	while _replay_next < _replay.size() and float(_replay[_replay_next]["at"]) <= _replay_ms:
		var m: Dictionary = _replay[_replay_next]
		_replay_next += 1
		var t: String = m["t"]
		messages_received += 1
		if t == Protocol.PHASE:
			_replay_phase = JSON.stringify(m.get("d", {}))
		if Protocol.SCREEN_EVENT_SIGNALS.has(t):
			_dispatch(t, m.get("d", {}))
