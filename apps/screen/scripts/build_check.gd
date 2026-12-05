class_name BuildCheck
extends RefCounted
## Is the built game server (and the phone/admin pages it serves) older than the code it is built from?
## ServerHost asks this before it starts a server, and runs `pnpm build` when the answer is yes, so the screen
## never starts yesterday's server against today's data files.

## What `pnpm build` reads (repo relative). Folders are walked recursively; tests are skipped.
const SOURCES: Array[String] = [
	"packages/shared/src",
	"apps/server/src",
	"apps/server/package.json",
	"apps/controller/src",
	"apps/controller/index.html",
	"apps/controller/calibrate.html",
	"apps/controller/vite.config.ts",
	"apps/controller/package.json",
	"apps/admin/src",
	"apps/admin/index.html",
	"apps/admin/vite.config.ts",
	"apps/admin/package.json",
	"data/templates",  # bundled into the phone page
	"pnpm-lock.yaml",
]
## What `pnpm build` writes. The oldest one decides: a missing one counts as infinitely old.
const OUTPUTS: Array[String] = [
	"apps/server/dist/server.mjs",
	"apps/controller/dist/index.html",
	"apps/admin/dist/index.html",
]
const SKIP_DIRS: Array[String] = ["node_modules", "dist", "android", ".git"]


## Seconds since the epoch of the newest source file, 0 when none exists.
static func newest_source(repo_root: String) -> int:
	var newest: int = 0
	for rel: String in SOURCES:
		var path: String = repo_root.path_join(rel)
		if DirAccess.dir_exists_absolute(path):
			newest = maxi(newest, _newest_in(path))
		elif FileAccess.file_exists(path):
			newest = maxi(newest, FileAccess.get_modified_time(path))
	return newest


## Seconds since the epoch of the oldest build output, 0 when any is missing.
static func oldest_output(repo_root: String) -> int:
	var oldest: int = -1
	for rel: String in OUTPUTS:
		var path: String = repo_root.path_join(rel)
		if not FileAccess.file_exists(path):
			return 0
		var t: int = FileAccess.get_modified_time(path)
		oldest = t if oldest < 0 else mini(oldest, t)
	return maxi(oldest, 0)


## True when the build is missing or a source file changed after it was built.
static func is_stale(repo_root: String) -> bool:
	return oldest_output(repo_root) < newest_source(repo_root)


static func _newest_in(dir_path: String) -> int:
	var newest: int = 0
	var dir: DirAccess = DirAccess.open(dir_path)
	if dir == null:
		return 0
	for sub: String in dir.get_directories():
		if not SKIP_DIRS.has(sub):
			newest = maxi(newest, _newest_in(dir_path.path_join(sub)))
	for file: String in dir.get_files():
		if file.contains(".test."):
			continue
		newest = maxi(newest, FileAccess.get_modified_time(dir_path.path_join(file)))
	return newest
