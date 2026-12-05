# Syntax Brawl

**Scan · Draw code · Smash.** A booth party game for the JetBrains hackathon: phones are controllers,
the big screen is a 3D arena. Draw code symbols (`λ`, `&`, `>>`, `~`...) on your phone and they fly
across the screen exactly as you drew them. Accuracy = power. Rounds last at most 2 minutes.

Built with **JetBrains Air** in WebStorm. See [`docs/AIR_LOG.md`](docs/AIR_LOG.md).

- 🎮 Game design: [`docs/GAME_DESIGN.md`](docs/GAME_DESIGN.md)
- 🔌 Protocol: [`docs/PROTOCOL.md`](docs/PROTOCOL.md)
- 🗓 24h plan (SR): [`docs/PLAN.md`](docs/PLAN.md)
- 🤖 Agent tasks: [`docs/TASKS.md`](docs/TASKS.md) · rules: [`AGENTS.md`](AGENTS.md)
- 🛠 Setup + Air + `/orchestrate`: [`docs/SETUP.md`](docs/SETUP.md)

## Run

Needs Node 22+ and pnpm (`npm i -g pnpm`).

```bash
pnpm i
pnpm dev           # server :3000 + controller :5173 + admin :5174/admin/ with hot reload; prints the LAN URL + QR
pnpm screen:echo   # fake big screen: logs every message the server sends (until the Godot screen is ready)
pnpm bots -- --count 4   # headless bots (6 by default): test without phones, and the attract-mode demo
pnpm bots -- --count 30 --seconds 60   # load test: snapshots/s, snapshot size, tick jitter every 5 s (more flags: --url --seed --fire-ms --draw-ms)
pnpm start         # build + serve everything on :3000 (the Godot screen then just connects to it)
pnpm typecheck && pnpm test
```

Phones must be on the same Wi-Fi as the laptop. If the printed address is wrong (VPN, several adapters),
set `SB_HOST=<laptop ip>` before starting. The first run may show a firewall prompt for Node: allow it.

## One-click start (booth)

Double-click **`start.bat`** (Windows) or **`start.command`** (macOS). It installs dependencies on the first run,
builds, and opens the big screen. Nothing else to start: **the Godot screen owns the game server.**

- Starting the game starts the server (`node apps/server/dist/server.mjs --exit-with-screen`, one process), shows
  "Starting server..." and connects when it is up. Running the project from the Godot editor (F5) does the same,
  after one `pnpm build`.
- Closing the game stops that server and frees port 3000. If the game crashes or is killed, the server stops on
  its own about 10 s later. Its log is `data/runtime/server.log`.
- If a server is already running (`pnpm dev`, `pnpm start`), the screen just connects to it and never stops it.
- The operator panel is at `http://localhost:3000/admin`.
- Settings: copy `apps/screen/screen_config.example.json` to `apps/screen/screen_config.json` (or next to the
  exported executable). `repoRoot` = where this repo is, `startServer: false` = only connect, `node` = path to
  Node if it is not on the PATH, `lanHost` = the address phones should use.
- Godot is found as `godot` on the PATH or through `GODOT_BIN`. An exported screen build (`dist/screen/`) is used
  when present; the export presets are not in the repo yet.

### Network: which address, and the laptop hotspot

The QR code on the screen points at the laptop's LAN address. The server picks it: the laptop's own hotspot first,
then real Wi-Fi/Ethernet, never VPN or virtual adapters. The start log lists the other addresses it found. If the
pick is wrong, set `lanHost` in `screen_config.json` (or `SB_HOST=<ip>` for `pnpm start`).

Venue Wi-Fi often blocks phone-to-laptop traffic. Then use the laptop's hotspot. No internet is needed to play.

- **Windows:** Settings > Network & internet > Mobile hotspot > On (band 5 GHz if the phones support it). Phones
  join that network; the laptop is `192.168.137.1` and the server picks it by itself. Allow Node through the
  firewall for **private** networks when Windows asks (first start).
- **macOS:** System Settings > General > Sharing > Internet Sharing, share to Wi-Fi. The laptop is `192.168.2.1`.
- Start the hotspot **before** the game, so the QR code gets the hotspot address. If you turn it on later,
  restart the game.

## Phones: Android app and iPhone home screen

- **Android app** (Capacitor; the controller is bundled in the APK and runs in the system WebView). It is landscape,
  immersive fullscreen, keeps the screen awake, gives light haptics, and starts with a screen that scans the booth QR
  (ML Kit) or takes a typed IP. The last server is remembered (`Change server` on the name screen). The app talks
  `ws://` to the LAN server: cleartext is allowed by `network_security_config.xml`, and the WebView page is served as
  `http://localhost`, so it is not mixed content.
- **Build the APK**: needs JDK 21 (`JAVA_HOME`) and the Android SDK with platform 36 and build-tools (`ANDROID_HOME`).
  Gradle downloads itself on the first run (a few minutes).

  ```bash
  pnpm android:build             # builds the controller, cap sync, gradle assemble
  pnpm android:build -- --debug  # force the debug-signed APK
  ```

  Output: `apps/controller/android/syntax-brawl.apk` (gitignored, this is the file the server serves).
  It is debug-signed unless `apps/controller/android/keystore.properties` exists (keys `storeFile`, `storePassword`,
  `keyAlias`, `keyPassword`); then the release variant is built and signed. Create a keystore once, and never commit it
  (`*.jks`, `*.keystore` and `keystore.properties` are gitignored):
  `keytool -genkeypair -keystore apps/controller/android/sb-release.jks -alias sb -keyalg RSA -keysize 2048 -validity 10000`
- **Install**: the server serves the APK at `http://<laptop-ip>:3000/app.apk` (404 until it is built). Open that on the
  phone in Chrome and allow "install unknown apps", or run `adb install -r apps/controller/android/syntax-brawl.apk`.
  Android browsers also show a small "Get the Android app" link on the name screen.
- **iPhone**: no app. Open the join URL in Safari, then Share > Add to Home Screen (a hint shows on the name screen) for
  the fullscreen PWA. The icons are placeholders made by `pnpm tsx scripts/make-icons.ts`.

## Credits

- Go gopher by Renee French, CC BY 4.0.
- Ferris the Rustacean by Karen Rustad Tölva, CC0.
- Kodee: the Kotlin mascot by JetBrains, used per the Kotlin mascot guidelines.
