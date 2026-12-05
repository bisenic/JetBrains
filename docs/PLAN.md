# Syntax Brawl: plan za 24h

> Radni naziv igre je **Syntax Brawl** (lako se menja).
> Dizajn: [`GAME_DESIGN.md`](GAME_DESIGN.md) · Protokol: [`PROTOCOL.md`](PROTOCOL.md) · Zadaci za agente: [`TASKS.md`](TASKS.md)
> Hakaton se završava oko **11:00 u nedelju**. Proverite tačno vreme predaje i pomerite satnicu ako treba.

## 1. Koncept u tri rečenice

Igrači skeniraju QR kod i telefon im postaje kontroler: levo džojstik, u sredini polje za crtanje, desno dugme za pucanje.
Nacrtaš simbol iz koda (`λ`, `&`, `>>`, `~`...) i on poleti preko velikog ekrana kao napad, tačno onako kako si ga nacrtao.
Što je crtež tačniji, napad je jači. Loš crtež je `Syntax error!`. Runda traje najviše 2 minuta, a likovi su maskote jezika i JetBrains IDE-ova.

## 2. Tehnologija

**Arhitektura u tri dela, povezana preko običnog WebSocket-a sa JSON porukama:**

```
 Telefoni (iOS web / Android app) ──┐
                                    ├── ws://laptop:3000/ws ──► Node server (pravila, simulacija, stanje)
 Godot veliki ekran (renderer) ─────┘                            │
 Admin stranica ─────────────────────────────────────────────────┘
```

| Deo | Tehnologija | IDE + Air |
|-----|-------------|-----------|
| Server | Node 22 + Express + `ws`, autoritativna simulacija na 20 Hz | WebStorm |
| Deljeni kod | `packages/shared`: protokol, $Q recognizer, podaci o likovima (TS) | WebStorm |
| Telefon, iOS | web stranica / PWA („Add to Home Screen"), Vite + TS + Canvas | WebStorm |
| Telefon, Android | **ista stranica upakovana u Capacitor APK** (nekoliko MB) | WebStorm + Android SDK |
| **Veliki ekran** | **Godot 4** (GDScript): samo prikazuje, ne simulira igru | **Rider** (podržava Godot i GDScript) + Air |
| Admin | mala Vite stranica | WebStorm |
| Testovi | Vitest + bot skripta za stres test | |
| Perzistencija | JSON snapshot na disku (atomični upis) | |

**Zašto Godot na ekranu sada ima smisla:** telefoni više nisu u Godotu, pa otpadaju svi ranije navedeni problemi.
Godot je samo klijent koji prima `snapshot` i `fx` poruke i crta ih. Komunikacija je jednostavna:
Godot 4 ima ugrađen `WebSocketPeer`. Zato smo **izbacili Socket.IO**, koji Godot ne podržava bez dodataka, i svuda koristimo običan WebSocket + JSON.
Usput **Rider + Godot** pokazuje žiriju još jedan JetBrains proizvod.

**Pravila koja čuvaju integraciju:**
- Sva logika (štete, efekti, ocena crteža) je **samo na serveru** u TS-u. Godot ne računa ništa, samo interpolira i prikazuje.
- Imena poruka su u `protocol.gd` i moraju da se slažu sa `PROTOCOL.md`.
- Dok Godot ekran ne bude spreman, `scripts/ws-echo-screen.ts` glumi ekran, pa server i telefon mogu da se testiraju odmah.

**Android app:** može odmah. APK se instalira direktno, bez Play Store-a, i server ga nudi na `/app.apk`.
Google-ova verifikacija developera za sideload se globalno uvodi tek 2027.
**iOS:** zasad web stranica (PWA). Ista Capacitor aplikacija kasnije ide u App Store, uz Apple developer nalog i review od nekoliko dana.
**Na štandu i dalje važi „skeniraj i igraj":** web radi svima odmah, a app je dodatak za one koji žele bolji doživljaj
(fullscreen, zaključan landscape, vibracija, ekran se ne gasi). Nemojte terati ljude da instaliraju app da bi igrali.

## 3. Uloge

| Ko | Uloga | Agent / model |
|----|-------|---------------|
| **A**: drug sa Max planom | **Lead i arhitekta.** Postavlja repo i ugovor, piše server i integraciju, pregleda sve PR-ove i diže paralelne agente. | Claude Code u Air-u, **Fable 5.2** za arhitekturu, mrežni kod i teške bagove. Opus (medium effort ili jači) za rutinske zadatke. Ništa slabije od Opus medium. |
| **B**: ti | **Veliki ekran u Godotu i 3D.** Koncepti, Blender, Mixamo, Godot scena, efekti, morph glifova. | Claude u Air-u u **Rideru** (Pro) |
| **C**: treći drug | **Telefon i sadržaj.** Kontroler, Android APK, kalibracija oblika, tip kartice (prave prečice), admin, demo i pitch. | Claude u Air-u (Pro) + **Junie Lite** (besplatno) za poređenje |

Pravilo: **ugovor (`PROTOCOL.md` → `packages/shared`) menja samo A**, posle dogovora sa ostalima.

## 4. Kako koristimo JetBrains Air (15% ocene, bez walkthrough-a nema ocene)

1. A i C instaliraju **WebStorm**, B instalira **Rider** (za Godot), i svi plugin **JetBrains Air** (Settings → Plugins → Marketplace → „Air").
   Air sam pronađe instaliran Claude Code, a Junie Lite je besplatan.
2. **Jedan zadatak iz `TASKS.md` = jedna Air sesija = jedan git worktree ili branch.**
   ```bash
   git worktree add ../sb-server -b feat/server
   ```
   Agenti tako ne gaze jedan drugome fajlove.
3. **Review u IDE-u, ne slepo prihvatanje:** otvorite diff iz sesije, pokrenite testove i ostavite komentar na konkretnoj liniji da agent ispravi. Ovo je ono što žiri traži.
4. **Poređenje agenata (extra credit):** zadatak **T2 (recognizer)** rade paralelno Claude (Fable) i Junie Lite ili Codex. Oba prođu isti Vitest set, uporedite tačnost i brzinu, izaberite jedno i zapišite zašto.
5. **`docs/AIR_LOG.md`**: posle svakog većeg zadatka jedan red: šta je agent uradio, šta smo ispravili, screenshot. Od toga se pravi demo.
6. **Budžet za Fable:** na Max planu Fable ima poseban nedeljni limit (do pola nedeljnog limita). Trošite ga na T0, T1, T3, T8 i finalni review. UI, podaci i dokumentacija idu na Opus (medium effort ili jači), nikad na Sonnet/Haiku. Povremeno proverite potrošnju sa `/usage`.

## 5. Satnica

### Faza 0: setup i ugovor (13:30 → 14:30)
- **Svi:** IDE + Air, Node 22, `npm i -g pnpm`, clone repoa. B još i Godot 4.x, C još i Android Studio (SDK) za APK.
- **A:** T0 (scaffold monorepoa) → T1 (`packages/shared` po `PROTOCOL.md`). **Ručno pregledati protokol pre nego što ostali krenu.**
- **B:** koncepti likova preko image generatora (promptovi u §7). Počnite od Kodeeja, Ferrisa, Gophera i Lea.
- **C:** proveri sve prečice iz `GAME_DESIGN.md` za Win i Mac i upiši ih u `data/tips.json` (T1 pravi fajl).

### Faza 1: MVP (14:30 → 20:00), sva četiri toka paralelno
| Tok | Zadatak | Ko |
|-----|---------|----|
| Recognizer + `/calibrate` | T2 (dva agenta, poređenje) | C |
| Server: lobby, runde, simulacija | T3 | A |
| Telefon kontroler | T4 | C (posle T2) |
| Veliki ekran u Godotu: arena, kamera, neon glifovi | T5 | B |

**M1 (20:00):** 4 lika (Kodee, Leo, Py, Ferris), Deathmatch, kapsule kao placeholderi, glifovi lete kao neon linije. **Testirati na pravim telefonima, Android i iPhone.**

### Faza 2: kompletna igra (20:00 → 02:00)
- T6 ostala 4 lika i svi efekti · T7 pickupi · T8 modovi, glasanje, ulazak naknadno, red i practice
- T9 perzistencija i reconnect · T10 admin · T11 start skripte i offline hotspot · T12 bot stres test
- **T16 Android APK + iOS PWA** (C)
- **B:** modeli do ~01:00 → T13 ubacivanje glTF modela i Mixamo animacija

**M2 (02:00):** sve igrivo od početka do kraja, preživljava restart servera.

### Faza 3: polish (02:00 → 07:00)
- T14 morph glifa u 3D objekat, efekti pogotka, nestajanje na kraju dometa, zvuk, trešnja ekrana
- T15 tip kartice, Hall of Fame, attract mode sa botovima
- **Spavanje u smenama** (~2,5h svako): C 02:00–04:30, B 04:30–07:00, A 07:00–09:00, posle freeze-a.

### Faza 4: stabilizacija (07:00 → 09:00)
- **07:00 feature freeze.** Posle toga samo bugfix.
- Pozovite druge timove da igraju. Stres test: 30 botova + 6 telefona.
- Test otpornosti: ubiti server usred runde i proveriti da se igrači sami vrate.

### Faza 5: demo (09:00 → 11:00)
- Scenario demoa (§6), Air walkthrough, **rezervni video** ako Wi‑Fi padne, dve probe.

## 6. Demo (3–5 min)

1. **Hook (20 s):** „Imate 5 sekundi da privučete nekoga na štand." Igra već radi u attract modu.
2. **Žiri igra (90 s):** žiri skenira QR, bira likove, glasa za mod. Nacrtate `λ` i bumerang poleti.
3. **Štand (40 s):** Android app (skeniraj QR u aplikaciji), admin panel (ime eventa, težina, reset, statistika), restart servera bez gubitka stanja, offline hotspot.
4. **Air walkthrough (60–90 s):** kako su agenti paralelno radili module, primer diff-a sa našim komentarom na liniji i šta smo ispravili, poređenje Claude i Junie na recognizeru.
5. **JetBrains (20 s):** svaki napad i pickup uči pravu prečicu, tip kartice između rundi.

## 7. Grafika (B)

- **Koncept (GPT image):**
  `"Chibi game character, humanoid body, big head, short limbs, stylized low-poly 3D look, [OPIS LIKA], bright JetBrains-like gradient colors (purple, pink, orange), T-pose turnaround: front, side, back, plain white background"`
  - Ferris: krenite od **CC0 Blender modela** (github.com/RayMarch/ferris3d) i dodajte mu humanoidno telo.
  - Gopher: CC BY 4.0, autorku **Renee French navedite u credits**.
  - Kodee: pratite zvanične Kotlin mascot smernice.
- **Blender:** ispod 10k trouglova po liku, jedna tekstura ili vertex colors, **svi likovi na istom skeletu**.
- **Mixamo:** auto-rig jednog lika. Animacije idle, run, cast (bacanje), hit, death i victory nanesite na zajednički skelet.
- **Export:** glTF binary (`.glb`) u `assets/models/`, animacije u istom fajlu.
- **Placeholder do tada:** kapsula + glava-sfera + šešir u boji lika. Igra mora da radi i bez modela.

## 8. Rizici i rezervni planovi

| Rizik | Plan B |
|-------|--------|
| Godot i server se ne razumeju | Fake screen skripta + jedan zajednički test snapshot (JSON fajl) koji obe strane koriste |
| Wi‑Fi na eventu ne dozvoljava da se uređaji vide | Hotspot sa laptopa (T11), QR pokazuje lokalnu IP adresu |
| Recognizer daje čudne ocene | `difficulty` u admin panelu, više šablona po obliku |
| Modeli kasne | Placeholder likovi sa jakim bojama i šeširima. Igra je bitnija od modela. |
| iPhone problemi | Testirati iPhone već na M1, ne u 8 ujutru |
| Ponestane limita na Claude-u | Fable čuvati za teške zadatke, rutinu prebaciti na Opus (medium effort). Ne ići ispod Opus medium. |
| Agenti se sudaraju u istim fajlovima | Worktree po zadatku, ugovor menja samo A |

## 9. Šta žiri boduje (proverite pred kraj)

- [ ] **Tehnika (25%):** server je autoritativan, reconnect radi, stanje preživljava restart, offline režim, 30 botova bez lagovanja
- [ ] **Gameplay (25%):** pravila se vide za 5 s (jedna rečenica na ekranu), runde ≤ 2 min, šampion ostaje, gledaoci se zabavljaju
- [ ] **Air (15%):** AIR_LOG, worktree po agentu, komentari na diffovima, poređenje agenata
- [ ] **Operater (15%):** dvoklik start, admin (ime eventa, težina, nagrade, reset, statistika), CSV
- [ ] **Booth fit (10%):** kratke runde, red čekanja, practice mod, tip kartice sa pravim prečicama
- [ ] **Demo (10%):** žiri igra uživo, rezervni video
