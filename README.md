# JetPit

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

Phones join through a **public HTTPS link** (a Cloudflare quick tunnel the server starts by itself), so they can be
on any network: the venue Wi-Fi, another Wi-Fi, mobile data. Run `pnpm tunnel:install` once to get `cloudflared`
(`start.bat` / `start.command` do it on the first run). See [Network](#network-the-public-link-and-the-lan-fallback).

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
  Node if it is not on the PATH, `lanHost` = the address phones should use, `graphics` = `"high"` or `"low"`.
- **Graphics quality:** Esc on the big screen > **GRAPHICS: HIGH / LOW**. It switches at once and is remembered on
  that machine. High is the full look. Low is for laptops without a real graphics card: the 3D world is drawn at
  720p and scaled up, with cheaper anti-aliasing and shadows, no contact shadows and thinner grass, which is well
  under half the work for the graphics card. `--graphics=low` after `--` forces it for one run.
- The big screen needs **Godot 4.7** (standard build, not .NET), on Windows or macOS. A machine without Vulkan /
  Metal falls back to Godot's OpenGL renderer by itself.
- Godot is found as `godot` on the PATH or through `GODOT_BIN`. An exported screen build (`dist/screen/`) is used
  when present; the export presets are not in the repo yet.

### Network: the public link, and the LAN fallback

**The QR code on the big screen is a public HTTPS link** (`https://<random-words>.trycloudflare.com`). A phone only
needs internet of any kind. It does not have to be on the laptop's network, and the venue Wi-Fi may isolate devices
as much as it likes. The laptop only makes outbound connections: no firewall rule, no router setting.

- The server starts `cloudflared` itself (from `tools/`, put there by `pnpm tunnel:install`, or from the PATH), checks
  that a request through the link really comes back to it, and only then puts the link in the QR (about 10 s after
  start). Until then, and whenever the link stops answering, the QR shows the LAN address. If the tunnel dies it is
  started again, and the QR on the screen changes by itself.
- `http://localhost:3000/api/join` shows which address is in the QR right now. The log (`data/runtime/server.log`)
  has a `[public link]` line for every change.
- Through the public link only phones get in. The operator panel and the big screen answer on the laptop and the LAN
  only.
- The address is new on every server start. For one that never changes (a printed QR), run your own named tunnel and
  set `SB_PUBLIC_URL=https://play.example.com`: the server then only watches that address.
- `--no-tunnel` or `SB_TUNNEL=0` turns the public link off (LAN only). `pnpm dev` never starts it.
- Cost: a phone's messages travel through Cloudflare, about 80–120 ms round trip instead of a few ms on a LAN.

**No internet at the venue?** Then the QR falls back to the laptop's LAN address, and the old rules apply: phones
must be on the same network as the laptop, and that network must let devices talk to each other (guest Wi-Fi
usually does not). The server picks the address: the laptop's own hotspot first, then real Wi-Fi/Ethernet, never VPN
or virtual adapters. If the pick is wrong, set `lanHost` in `screen_config.json` (or `SB_HOST=<ip>` for `pnpm start`).

- **Windows hotspot:** Settings > Network & internet > Mobile hotspot > On (band 5 GHz if the phones support it).
  Phones join that network; the laptop is `192.168.137.1`. Allow Node through the firewall for **private and public**
  networks when Windows asks (first start).
- **macOS:** System Settings > General > Sharing > Internet Sharing, share to Wi-Fi. The laptop is `192.168.2.1`.
- Start the hotspot **before** the game, so the fallback address is the hotspot's. If you turn it on later, restart
  the game.

## Phones: Android app and iPhone home screen

- **Android app** (Capacitor; the controller is bundled in the APK and runs in the system WebView). It is landscape,
  immersive fullscreen, keeps the screen awake, gives light haptics, and starts with a screen that scans the booth QR
  (ML Kit) or takes a typed IP. The last server is remembered (`Change server` on the name screen); when it does not
  answer any more (the public link is new on every server start), the app asks for the QR again. The app talks
  `ws://` to the LAN server: cleartext is allowed by `network_security_config.xml`, and the WebView page is served as
  `http://localhost`, so it is not mixed content.
- **Build the APK**: needs JDK 21 (`JAVA_HOME`) and the Android SDK with platform 36 and build-tools (`ANDROID_HOME`).
  Gradle downloads itself on the first run (a few minutes).

  ```bash
  pnpm android:build             # builds the controller, cap sync, gradle assemble
  pnpm android:build -- --debug  # force the debug-signed APK
  ```

  Output: `apps/controller/android/jetpit.apk` (gitignored, this is the file the server serves).
  It is debug-signed unless `apps/controller/android/keystore.properties` exists (keys `storeFile`, `storePassword`,
  `keyAlias`, `keyPassword`); then the release variant is built and signed. Create a keystore once, and never commit it
  (`*.jks`, `*.keystore` and `keystore.properties` are gitignored):
  `keytool -genkeypair -keystore apps/controller/android/sb-release.jks -alias sb -keyalg RSA -keysize 2048 -validity 10000`
- **Install**: the server serves the APK at `http://<laptop-ip>:3000/app.apk` (404 until it is built). Open that on the
  phone in Chrome and allow "install unknown apps", or run `adb install -r apps/controller/android/jetpit.apk`.
  Android browsers also show a small "Get the Android app" link on the name screen.
- **iPhone**: no app. Open the join URL in Safari, then Share > Add to Home Screen (a hint shows on the name screen) for
  the fullscreen PWA. The icons are placeholders made by `pnpm tsx scripts/make-icons.ts`.

## Credits

- Ferris the Rustacean by Karen Rustad Tölva, CC0.
- Kodee: the Kotlin mascot by JetBrains, used per the Kotlin mascot guidelines.
