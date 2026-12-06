#!/bin/bash
# JetPit: one-click start for booth staff (macOS). Double-click in Finder.
# Installs dependencies if needed, builds, then opens the big screen. The screen starts the game server
# itself and stops it when you quit the game. Extra arguments go to the screen, e.g. ./start.command --windowed
cd "$(dirname "$0")" || exit 1

# A double-click runs this in bash, which does not read the zsh setup where Homebrew, nvm, Volta or pnpm put
# themselves on the PATH. Take the PATH of the user's own login shell, and add the usual places as well.
if ! command -v node >/dev/null || ! command -v pnpm >/dev/null; then
  SHELL_PATH="$("${SHELL:-/bin/zsh}" -lic 'printf "%s" "$PATH"' 2>/dev/null)"
  [ -n "$SHELL_PATH" ] && PATH="$SHELL_PATH"
  export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/Library/pnpm"
fi

fail() {
  echo
  echo "Could not start: $1"
  read -r -p "Press Enter to close."
  exit 1
}

command -v node >/dev/null || fail "Node.js is not installed. Install Node 22 or newer from https://nodejs.org"
command -v pnpm >/dev/null || fail "pnpm is not installed. Run: npm i -g pnpm"

if [ ! -d node_modules ]; then
  echo "Installing dependencies, first run only..."
  pnpm i --frozen-lockfile || fail "pnpm i failed"
fi

echo "Building..."
pnpm build || fail "the build failed"

# The public join link (phones on any network, mobile data too) needs cloudflared. One download, first run only.
# Without it the game still starts: the QR then only works for phones on the same network.
if [ ! -x tools/cloudflared ] && ! command -v cloudflared >/dev/null; then
  echo "Getting cloudflared for the public join link, first run only..."
  pnpm tunnel:install || echo "Could not get cloudflared. The QR will only work on the same network."
fi

# The exported screen if there is one, else Godot itself on the project.
if [ -d "dist/screen/JetPit.app" ]; then
  open "dist/screen/JetPit.app" --args -- "$@"
else
  GODOT="${GODOT_BIN:-$(command -v godot)}"
  [ -z "$GODOT" ] && [ -x "/Applications/Godot.app/Contents/MacOS/Godot" ] && GODOT="/Applications/Godot.app/Contents/MacOS/Godot"
  [ -z "$GODOT" ] && fail "Godot 4 was not found. Install it in /Applications or set GODOT_BIN."
  "$GODOT" --path "$PWD/apps/screen" -- "$@" >/dev/null 2>&1 &
fi

echo
echo "The big screen is starting. It starts the game server and shows the QR code for the phones."
echo "Operator panel: http://localhost:3000/admin"
echo "Quit the game to stop everything."
