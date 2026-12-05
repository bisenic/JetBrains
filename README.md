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
pnpm start         # build + serve everything on :3000; then start the Godot screen (apps/screen) on the big display
pnpm typecheck && pnpm test
```

Phones must be on the same Wi-Fi as the laptop. If the printed address is wrong (VPN, several adapters),
set `SB_HOST=<laptop ip>` before starting. The first run may show a firewall prompt for Node: allow it.

Booth staff: double-click `start.command` (macOS) or `start.bat` (Windows). The operator panel is at `/admin`.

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
