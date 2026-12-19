# GUN DOWN — GEDAREF: ZERO HOUR

Airbase KESTREL (120 × 90 m) with full first-person movement on desktop, gamepad and
landscape touch. Design bible: [DESIGN.md](DESIGN.md). Briefs: `docs/stage-1-brief*.txt`.

## Run

```bash
npm install
npm run assets:fetch        # optional: CC0 Poly Haven HDRIs + textures (procedural fallback without them)
npm run dev                 # http://localhost:5173
npm run dev -- --host       # phone on the same Wi-Fi: open the LAN address it prints
npm run build               # static site in dist/
```

URL flags: `?debug=1` (FPS/draw-call overlay, lighting buttons, `window.__gd`),
`&bench=1` (8-viewpoint benchmark), `&tier=LOW|MEDIUM|HIGH`, `&light=afternoon|dusk|night`,
`&touch=1` (force touch UI on desktop), `&dynres=0`.

## Controls
Desktop: WASD, mouse (pointer lock), Shift sprint, Space jump, C / Ctrl crouch (slide while sprinting), Esc pause.
Gamepad: left stick move, right stick look, A jump, B crouch/slide, L3 sprint, Start pause.
Touch (landscape): left 40% floating joystick (push past 85% to sprint), drag on the right to look,
JUMP and SLIDE buttons; FIRE/ADS/RELOAD/SWAP/GRENADE/FURY are placed and sized for later stages.

## Tests and tools
| command | what it does |
|---|---|
| `npm run bake:layout` | rebuilds `src/world/kestrel-layout.json` from `kestrel-src.ts`, validates sightlines, cover spacing, snag gaps, connectivity, A* and flow field → `docs/layout-report.md` |
| `npx tsx tools/render-map.ts` | top-down map → `docs/kestrel-map.svg` |
| `npm run test:walk` | Playwright play-test via `window.__gd`: speeds, jump, crouch, slide, every landmark and elevated spot, snag sweep, 3-finger touch test |
| `npm run perf -- --headed` | LOW/MEDIUM/HIGH benchmark on desktop and phone profiles → `docs/perf-report.md` (run `npm run build` first) |
| `npm run assets:optimize` | gltf-transform pipeline for Customuse models in `assets/raw` (dedupe, weld, simplify, WebP, Meshopt, LOD1 at 35%; skeleton/clip check for skinned models) |

## Debug hook (`?debug=1`)
```js
__gd.state()                  // player, input, lighting, tier, perf
__gd.press('jump', 120); __gd.hold('sprint'); __gd.move(0, 1); __gd.look(0.1, 0)
__gd.teleport(21, 3.6, -36.5); __gd.setLighting('night', 6); __gd.path(-58, 0, 0, 3)
await __gd.bench()
```

## Layout
`src/world/kestrel-src.ts` is the authoring source; the game loads only the baked JSON.
Gameplay collision is hand-authored primitive colliders (`src/world/physics.ts`); render meshes never collide.

## Stage 2 — combat (placeholder models)

Open the game with `#debug` at the end of the address for the test range. The `debug ▾` button
shows: spawn buttons for every enemy, `+test mix` (8 soldiers + 6 PINWHEEL + 1 BULWARK — the
budget scene), `kill all`, `god`, `playtest 20` (auto-aims and fires until 20 kills, then reports
console errors), and `grip:*` poses that freeze the hands for screenshots.

Console: `__gd.spawn('trooper', 3)`, `__gd.testMix()`, `__gd.playtest(20)`, `__gd.combat()`,
`__gd.grip('reload')`, `__gd.grip('off')`.

## Android APK and offline single file

- `npm run build:single` → `dist/index.html`: the whole game in one file (three.js, Rapier and
  its WebAssembly, code, CSS). No network requests; runs from `file://` and inside the app.
- `npm run android:prepare` → Capacitor Android project in `android/`: landscape-locked
  (`sensorLandscape`), hardware-accelerated, immersive full screen, screen kept on, GUN DOWN icons.
- `./build-apk.sh` → `gun-down.apk` (needs Node 20, JDK 17, Android SDK).
- Without a computer: push this folder to a GitHub repository. `.github/workflows/android-apk.yml`
  builds the APK in the cloud and publishes it on the repository's **Releases** page, ready to
  download and install on the phone.


## Stage 3 — Skybreaker
Brief: `docs/stage-3-brief.txt`.

- **Boot:** skippable SD GENESIS intro → main menu (Play Solo, Wi-Fi co-op, difficulty Easy/Medium/Hard,
  30/60 FPS cap, Arabic/English).
- **ASSAULT:** 10 waves (`src/game/director.ts`), last 3 enemies marked after 10 s, +25 HP and a grenade
  restock between waves, lighting changes, SKYBREAKER boss in wave 10 (`src/enemies/boss.ts`) with three
  phases and a slow-motion crash finale.
- **Air units** (`src/enemies/air.ts`): GNAT swarm, VULTURE gunship (two nacelle weak points, 1 s strafe
  telegraph), JAVELIN bombing runs (red corridor + siren), MULE dropship (unloads infantry).
  Off-screen arrows and outlines keep them readable.
- **Skylance** (key 3 / SWAP): unlocks from the wave 4 supply crate. 0.8 s lock with tone and diamond,
  homing missile, 5 m blast, 1 + 6 missiles. Auto-locks under ADS on phones.
- **HEAT** (6 tiers, x1 → x5), **FURY** (F key or the pulsing icon: 8 s of +50% fire rate,
  bottomless magazine, enemies at 60% speed), **14 upgrade cards** (keys 1–3 or tap), **results screen**.
- **Co-op** (2 players, same Wi-Fi or hotspot): one phone taps *Host*, the other *Join*; each scans
  the other's QR code (WebRTC, no internet and no server). Host-authoritative: the host simulates the
  enemies, the guest sees synced puppets. Friendly fire off. A downed player is revived by holding
  RELOAD next to them for 3 s.
- **Touch:** text-free SVG icon buttons in a thumb arc around FIRE (size and opacity sliders in settings).
- **Models:** `src/world/AssetRegistry.ts` lists every model, the code that builds it and an optional
  GLB path that replaces it.

Debug (`?debug=1&autostart=0`): `__gd.mission()`, `wave(n)`, `director()`, `heat()`, `fillFury()`,
`pickCard(i)`, `boss()`, `hurtBoss()`, `unlockSkylance()`, `lockState()`, `aimAtAir()`, `end(win)`, `menu()`,
`coopHost()` / `coopJoin(offer)` / `coopAccept(answer)` / `coopState()`.


## Imported models
- **Enemies** (TROOPER, RUSHER, GUNNER) use the supplied special-forces soldier, cut to 12k triangles and
  rigged to the enemy skeleton, so every code-authored clip (aim, run, cover, flinch, deaths) drives it.
  The rusher is tinted darker and the gunner olive and larger. The headshot ball follows the animated head.
- **Hands**: the gloved hands ride on every weapon's arm nodes (recoil, ADS, reload and pump clips still
  drive them). Grip poses per weapon live in `src/combat/vm-hands.ts` (fingers fitted so none enter the gun).
- **Karambit** quick melee: **V** (keyboard), **R3** (gamepad), knife button (touch). Stab, then slash on the
  next press; 160 damage, 2.3 m reach; the gun redraws after the attack.
- `?models=0` turns the imported models off (code-built fallbacks) for comparison.

## Stage 4 — the drive to base 2
- **Intro**: an SD GENESIS cinematic (green binary rain, gold/silver title, a burning bullet, the screen
  burns away to the logo) plays on every start and cannot be skipped. Debug/CI builds skip it (`?intro=1` forces it).
- **Weapons**: AK-47 (carbine slot) and the pump shotgun are imported models fitted to the existing rigs: the
  reload clips pull the real magazine / pump, ADS looks down the iron sights / rib. Enemies carry the same guns.
  The frag is the imported grenade (ring pulled by the left index finger, spoon flies off). Each gun has its
  own synthesized shot (AK 7.62, 5.56 enemy rifle, LMG, shotguns, the AH-64 30 mm chain gun).
- **Wave 4 cleared** → a friendly soldier orders you (Arabic or English, with subtitles and the device's
  voice if it has one) to the Toyota truck by the east blast gate. **E** / gamepad **D-pad up** / the touch
  car button gets in and out. Drive with **W/S** or the stick (keyboard / gamepad) or the touch pedals and
  arrows; the gate opens, the road leads east to **Forward Base NILE**, and wave 5 starts there.
  In co-op the first player in drives and the second rides.
- **Base 2** (`src/world/base2-src.ts`, baked to `base2-layout.json`): HQ, mast, barracks, fuel tanks,
  containers, bunkers and an open tank yard on the east side. Waves 5–10 (and the boss) are fought there.
- **Tank**: PzH 2000, enemy only — rolls in through the east gate, traverses its turret, beeps, then fires a
  heavy shell. Bullets do a third of their damage except on the turret bustle (weak point ×2.5).
- **Aircraft**: VULTURE and MULE are AH-64s (spinning rotors), JAVELIN is the F-15.
- **Explosions**: the animated fireball model at a size that matches the blast.
- **Graphics tiers** (Settings): LOW = no shadows, 1× resolution, no AA, near fog, 45% particles, no
  texture filtering; MEDIUM = 1024 shadows, 70% particles; HIGH = soft 2048 shadows, AA, far view, all particles.
- Debug: `__gd.drive('start'|'toVehicle'|'skip'|'state')`, `__gd.toBase(1|2)`, `__gd.audit(n)` (collider
  sweep), `__gd.models()`, `__gd.gfx()`, `__gd.explode(scale)`.

## Soldier animation (mocap)
- Four Mixamo clips (walk, fire, kneel, death) retargeted onto the soldier rigs at load time
  (`src/enemies/mocap.ts`): world-space rotation transfer with rest-pose alignment, walk and kneel
  made in place, the death keeps its fall, and a per-frame grounding pass keeps the lowest joint on the floor.
- States (`soldier.ts`): MOVING (walk, playback rate = measured speed / capture speed, legs turned
  toward the travel direction, backwards when backing up; the run cycle above ~2.4x walking speed),
  SHOOTING (standing fire cycle while a burst is on, held aim pose otherwise), CROUCH_FIRE (kneel drop,
  held, with the firing torso layered on top; in low cover or below 60% HP when standing still),
  DEAD (death clip once, held, colliders off, fade after 6 s). 0.2 s cross-fades everywhere.
- Debug: `__gd.soldierAnims()`, `__gd.hurtEnemy(i, amount)`.

## Online play, the big base and vehicles

- **Intro**: 20 s, cannot be skipped. Matrix rain, gold / silver titles with light sweeps, a
  bullet, a top-to-bottom burn into the official SD GENESIS logo
  (`src/assets/brand/sd-genesis-logo.png`, keyed from the supplied JPEG). English narration with a
  caption: the Android app speaks through the phone's text-to-speech (`GDVoice` Capacitor plugin /
  `window.GDNative`, `android-template/MainActivity.java`); browsers use the Web Speech API after
  one "Tap to start" (a page may not make sound before a tap).
- **Main menu**: Solo (AI teammate on/off, remembered on the device, `src/game/bot.ts`), Wi-Fi /
  hotspot co-op (no internet, the QR handshake from stage 3), Play online.
- **Play online** (`src/net/online.ts`, `src/ui/online-ui.ts`): the host gets a room code
  (`GD-1234`), a share link (`…?room=GD-1234`) and a QR on a white card. The guest types the code,
  pastes / opens the link or scans the QR. Signalling goes through several free relays at once (four Nostr relays and shiftr.io on port
  443, HiveMQ / EMQX / Mosquitto MQTT on their own ports, and optionally the game's Firebase
  Realtime Database: `src/net/firebase-config.ts`), only to pass the WebRTC offer / answer; the game itself runs device to
  device (Google + Cloudflare STUN). There is no TURN relay: two very strict mobile networks
  (symmetric NAT / CGNAT on both sides) may fail to link — switching one phone to Wi-Fi usually
  fixes it. The lobby shows both players live; only Player 1 can start. Text chat (no microphone)
  in the lobby and as a drawer in the match, with toasts; Arabic lines right-to-left, English
  left-to-right. Desktop: Enter or T opens the chat.
- **Share links** point at the web build on GitHub Pages
  (`https://momenkun30-lab.github.io/gun-down/`). Room codes and the QR work without it inside the
  app. Every CI build pushes the offline single file to the `gh-pages` branch and switches Pages on
  for it, so the link opens the current web build.
- **The big base** (online only, `src/world/expanse.ts`): 1732 m × 1732 m (≈ 3 km²) around KESTREL
  and NILE: fortified perimeter with watchtowers, two 1.5 km runways, 12 hangars, taxiways, ring
  road, 16 bunkers, fuel depot, container yards, radar domes, barracks, a proving ground. Static
  geometry merged per material and quadrant; Rapier box colliders; the ground plane and its
  collider cover the whole area. KESTREL's four gates open.
- **Vehicles** (`src/game/vehicle.ts`, `src/game/motor-pool.ts`, `src/game/mounted.ts`): the
  combat vehicle (Toyota Type 93 model: wheels `wheel_FL/FR/RL/RR`, steering knuckles
  `steer_FL/FR` ±32°, spin from speed, auto-centre, suspension pitch / roll / bounce, a steering
  wheel that turns with the knuckles) and the tank (skid steer). E get in / out (driver seat
  first), X swap seats, B cockpit / chase camera. In co-op the driver's device owns the motion and
  the gunner's device owns the aim and the shots; both stream over the data channel. Combat
  vehicle gunner: Dushka heavy machine gun (fire) and two rocket pods (right mouse / rocket
  button) firing guided rockets at the crosshair with smoke trails, a whistle and 2.8× blasts.
  Tank gunner: coaxial machine gun and the main gun. When nobody is on the gun, the driver works
  it too ("crew" mode): the look controls swing the turret / Dushka / rocket launcher 360° and
  up / down (tank −8°…+25°, technical −10°…+50°) while parked or driving, the chase camera follows
  the turret, FIRE and the rocket / cannon button sit above the pedals. Rockets and shells do a
  direct-hit charge on what they strike, then the blast.
- **Enemy armour** (online only, `src/enemies/armor.ts`, `src/game/armor-squad.ts`): two battle
  tanks and three technicals roam the open map outside the bases (a keep-out box around KESTREL,
  the road and NILE), hunt the nearest player, traverse their guns onto them and fire (tank shells
  with a ground marker before impact; Dushka bursts and rockets). Health bar over each, smoke
  under 55 %, fire under 28 %, a big explosion with debris and shockwave, secondary blasts, a
  burning wreck; replaced after 70 s out of the players' sight. Rifles barely scratch a tank (the
  engine deck at the rear is its weak spot); the tank cannon, the technical's rockets and the
  bazooka kill it. Practice ground: one tank, two technicals, holding fire until provoked. Co-op:
  host-simulated, the guest sees puppets with the same turret aim and health.
- **Armory** (`src/world/armory.ts`): concrete depot south of the road, outside KESTREL's east
  gate, with a steel door that dents, cracks and sparks under fire until it bursts open (host-owned
  health, synced). Inside: rocket crates and the RPG-7 bazooka (E / the car button): 1 loaded +
  217 spare = 218 rockets, a fast warhead with a smoke trail, back-blast and a strong anti-armour
  hit (an enemy tank takes about three).
- **Explosions now damage enemies** (they only hit props and players before): frag grenades,
  rockets, shells, missiles and the bazooka. Enemy blasts still spare their own side.
- **ULTRA** graphics tier (settings): 4096 shadow map (2048 on phones), PCF soft shadows, 1600 m
  view distance, denser particles, drifting dust sheets and sun shafts, maximum texture filtering.

### Phase 2 (online map): warehouses, vehicles, districts

- **Four warehouses** west of KESTREL, each behind a steel roller door you shoot or blow open:
  vehicles (police Hilux, Hilux 2016, Land Cruiser 79 and 200, Novator, Spartan), tanks
  (Challenger 2, ARX 8x8, Bogdana 155), weapons (M249 SAW, RPG-7) and supply (full ammo, armour,
  health; the Antelope missile truck).
- Every vehicle drives with spinning, steering wheels (tanks on tracks), its own engine note and a
  start-up; unarmed ones carry an M2 Browning. Enemy armour now also drives the Challenger 2, the ARX,
  the Land Cruiser 79 and the Hilux 2016.
- Districts: the industrial airbase outpost (west), Area 51 in its red-rock canyon (south-east) and
  the old hangar village (north-west), 20 F-15s parked on the aprons, two Z-10 helicopters on pads,
  the supplied watchtower on all 39 perimeter positions and the M63-mounted M2 at every gate.
- The phase 2 models are parsed when the big map first opens (the solo campaign does not load them).

### Phase 3: battle modes on the large map

**Play Solo** (and the co-op / online host's **Start**) opens the battle setup (`src/ui/battle-setup.ts`):

1. **Map.** The small base is the campaign (10 waves and the drive to base 2). The large base is the whole online map.
2. **Mode** (large base only):
   - **Military Operations:** you and 4 AI soldiers against 200+ enemies. Six fortified enemy outposts (bunker, hut and tent behind sandbags) are where the enemy reinforces from. Explosives bring the buildings down; bullets barely scratch them. You win when every outpost is down and the field is clear.
   - **Capture:** a squad of 10. AI drivers take the squad from the warehouses to the current objective zone, and a pair of F-15s bombs the enemy there about every 70 s. You win when all five zones (A–E) are yours.
   - **Full War:** 10–15 minutes, 130 friendly soldiers against 230. Each side has an AI commander that sends its squads to the zones every 25 s. When the clock runs out, the side holding more zones wins.
3. **Forces.** Friendly and enemy totals, minutes (Full War), and how many soldiers are on the field at once (default 40). The rest arrive as reinforcements in squads of 6, out of the players' sight.
4. **Roles & vehicles.** Each slot of the squad gets a role: rifleman, machine gunner, RPG, medic, driver or marksman. It also gets a warehouse vehicle (Land Cruiser 79, Hilux, Novator, Spartan, Antelope, T-72, Challenger…). Your own role matters too: the gunner starts with the M249, the RPG with the RPG-7, the medic heals slowly, and the driver starts at their vehicle's door.

**Battle rules.** The warehouses are blown open at the start. You respawn at the base 4 s after going down: 5 lives, or unlimited in Full War.

**Battle HUD.** The objective, the zone flags, allies on the field (+ reinforcements), enemy losses, and the clock or lives.

**Code.** `src/game/battle.ts` holds the director, `src/game/allies.ts` the friendly soldiers, and `src/game/battle-config.ts` the setup. AI crews drive through `MotorPool.ai`.

**Co-op.** The config travels in the start message. The host runs the battle; the guest mirrors zones, buildings, the clock and the allies (`bt` / `al` / `bts` / `bth` messages).

**Tests.** `GD_ONLY=p3` runs only the phase 3 checks.

#### Phase 3 fixes

- **Roads.** Every overlapping strip (dirt, taxiways, runways, ring road, paint) has its own height and polygon offset, so roads no longer flicker (z-fighting). The camera's near plane went from 0.08 to 0.10.
- **Setup screen.** The list scrolls by finger drag with momentum, or by mouse wheel. The page itself blocks the browser's touch panning (`touch-action: none` for the game controls). After you pick a mode, the list scrolls to the forces.
- **Command (القيادة) button.** It sits on the left edge during a battle (key **B**). It opens the squad screen with three orders (attack the objective / follow me / hold) and the roles & vehicles roster, applied live. A soldier moved to another vehicle gets out and walks to it.
- **Seats.** Armour and technicals hold 4 (driver + 3); the two-door car (Land Cruiser 200) holds 2 (`SEATS` in `vehicle-catalog.ts`). The gunner stands at the gun and riders sit in open beds, where you can see them.
- **Warehouse bays.** The supply warehouse now also holds the PzH heavy tank, the Type 93 rocket launcher and the red Hilux. When a vehicle has left its bay, a new one of the same model rolls in after 4 s once the bay is clear (at most 24 extra; synced in co-op; removed at a restart).
- **Enemy bases.** Every zone and outpost is a walled compound: HESCO walls, two gates with posts and a boom, sandbag positions, two watchtowers, a barracks, a bunker and a tent. From the start each one is manned by soldiers and holds a parked tank or technical that fights from where it stands. Enemy reinforcements come out of the bases the enemy still holds.
- **Ground guns.** On the large map the touch layout was being reset every tick while you manned a gun, which dropped the FIRE finger and the aiming drag. Fixed.
- **Radio (لاسلكي) button.** Also on the left edge (key **M**). It opens the tactical map; tapping a spot or a base sends two F-15s straight over it, and the bombs fall on that spot. There is a 20 s cooldown.

### Phase 4: aircraft, enemy air raids, minimap, realistic mode

- **Aircraft** (`src/game/aircraft.ts`, large map). There are two you can fly:
  - **Z-10 helicopter**, beside the warehouses (-303, 0).
    - Phone: GAS climbs, BRAKE descends, the steer buttons turn, and a finger drag turns and tilts the nose (nose down = forward).
    - Keyboard: Space/C up and down, W/S tilt, A/D turn, mouse to aim.
    - Weapons: FIRE = 30 mm gun, ROCKET = rockets. The descent slows near the ground to help you land.
  - **F-15**, at the head of the airbase runway (-705, -520).
    - Controls: GAS/BRAKE (or W/S) set the throttle, steer banks the jet, a drag lifts the nose.
    - Take-off: above 62 m/s, pull the nose up.
    - Weapons: FIRE = cannon, ROCKET = bomb.
  - **Both:**
    - Hitting the ground or a building too fast is a crash, and the pilot dies (in a battle you respawn at the base).
    - The airspace reaches ±1300 m and up to 900 m.
    - You can only get out on the ground once stopped.
    - The chase camera's view distance rises to 1600 m while you fly.
- **Enemy air raids** in battles every 80–120 s. A siren and a warning come first; five seconds later two jets bomb where a player or a group of our soldiers was standing.
- **HUD:**
  - Health and armour are at the bottom centre.
  - A round minimap sits in the top-left corner (360 m around you, north up). Tap it to open the full map, which has ✕ to close and tap-to-call airstrikes.
  - The radio and Command buttons are under the minimap.
- **Realistic mode** (a switch on the battle setup screen):
  - Rounds hurt you twice as much and hurt enemies 1.8× as much.
  - No crosshair (aim down the sights) and no aim assist.
  - 3 lives.
  - Enemies show on the maps only within 140 m of one of our soldiers, a player or an aircraft.
- **AI:**
  - Soldiers on foot and vehicle crews route around the walled bases, the warehouses and the bases in the middle, instead of walking into walls.
  - A stationed enemy tank or technical comes out to fight once someone gets within ~115 m of it or it is hit.
- **Graphics:** phones with 6 GB of memory and 8 or more cores now start on HIGH; the quality is detected once more on this update.
- **Tests:** `GD_ONLY=p4` runs only the phase 4 checks.

### Phase 5 fixes

- **Gunfire sound:** the voice budget (28 sounds at once) used to drop the player's shots in big battles. Now the player's weapons are never dropped; past 24 overlapping shots the oldest is faded out, and enemy and world sounds give way first (`AudioMixer.dropped` counts what was skipped).
- **Engines:** they have their own bus, set below the gunfire. While you fire from a vehicle, gun mount or aircraft, the engines duck to 60 % and come back smoothly.
- **Convoy:**
  - The squad's vehicles wait lined up in the yard.
  - When you drive off, the first one leads toward the objective (it waits if it gets more than 110 m ahead of you) and the rest follow in a column 13 m apart behind your vehicle.
  - They break off near the objective or if you stop driving for 8 s; after 18 s without you driving they go on their own.
  - Infantry slots (no vehicle) walk.
- **Enemy battalions** (Capture, Full War, every ~2 min): a commander with 6 troops, a technical and a technical or tank. They leave an enemy base and advance in formation behind him; on contact (within 120 m) or if he dies, every unit fights freely.
- **Weapons warehouse:** the machine guns on the two back tables can be taken too (the LMG slot, a full belt each time).
- **Grenades:** in hand from the start in every mode; the campaign no longer locks them until wave 2.
- **HIGH graphics:** desert haze on desktop.
