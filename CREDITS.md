# Credits

## Code
GUN DOWN — SD Genesis for Modern Technology Co. Ltd. Built on three.js (MIT) and Rapier (Apache-2.0).

## Customuse models (Game category, game-ready tier, ≤ 20K faces, PBR)
**Status: not generated yet — waiting for approval of the list and the credit cost.**
Every prompt ends with the style suffix:
`realistic military hardware, weathered painted metal and concrete, desert dust, PBR textures, single object, centred, neutral lighting, no people, no text, no logos`

| # | Model key | Category | Reference image | Prompt (before suffix) | Generated | Credits |
|---|---|---|---|---|---|---|
| 1 | hangar | Buildings | docs/ref-10-hangar.jpg | Aircraft hangar with an arched corrugated roof and a wide open front | — | — |
| 2 | control_tower | Buildings | docs/ref-08-tower.jpg | Airbase control tower with a glass cab and exterior stairs | — | — |
| 3 | cargo_plane_wreck | Vehicles | docs/ref-07-wreck.jpg | Wrecked military cargo plane fuselage, broken open and hollow | — | — |
| 4 | fuel_tanker_truck | Vehicles | docs/ref-04-tanker.jpg | Military fuel tanker truck | — | — |
| 5 | t_wall | Scenery | docs/ref-05-twall.jpg | Concrete T-wall blast barrier segment | — | — |
| 6 | sandbag_bunker | Scenery | docs/ref-06-bunker.jpg | U-shaped sandbag bunker | — | — |
| 7 | supply_crates | Scenery | docs/ref-03-crates.jpg | Stack of military supply crates under cargo netting | — | — |
| 8 | radar_trailer | Scenery | docs/ref-02-radar.jpg | Mobile radar dish on a trailer | — | — |
| 9 | fuel_barrels | Scenery | docs/ref-01-barrels.jpg | Cluster of red fuel barrels with a small generator | — | — |

## Poly Haven (CC0)
Filled in automatically by `npm run assets:fetch`.

<!-- polyhaven:start -->
| Use | Asset | Source | Author | Licence |
|---|---|---|---|---|
| HDRI (afternoon) | Goegap | https://polyhaven.com/a/goegap | Poly Haven | CC0 |
| HDRI (dusk) | Kloppenheim 06 | https://polyhaven.com/a/kloppenheim_06 | Poly Haven | CC0 |
| HDRI (night) | Satara Night | https://polyhaven.com/a/satara_night | Poly Haven | CC0 |
| Texture (asphalt) | Asphalt 02 | https://polyhaven.com/a/asphalt_02 | Poly Haven | CC0 |
| Texture (concrete) | Concrete Floor 02 | https://polyhaven.com/a/concrete_floor_02 | Poly Haven | CC0 |
| Texture (sand) | Aerial Beach 01 | https://polyhaven.com/a/aerial_beach_01 | Poly Haven | CC0 |
| Texture (metal) | Corrugated Iron | https://polyhaven.com/a/corrugated_iron | Poly Haven | CC0 |
<!-- polyhaven:end -->

## Stage 2 — combat

### Sounds
All weapon, enemy, impact and UI sounds are synthesized at runtime in `src/audio/audio.ts`
(original work by SD Genesis, no downloaded files). No CC0 packs were used yet because the build
machine has no network access; if CC0 sounds replace them later they will be listed here.

### Models
Every stage 2 model (arms, VX-9, Breaker-12, frag, TROOPER, RUSHER, GUNNER, PINWHEEL, BULWARK,
LOBBER) is a code-built placeholder that loads through the same named-node slots the real GLBs
will use.

| Service | Items generated | Credits spent |
|---|---|---|
| Customuse | 0 | 0 |
| Higgsfield | 0 | 0 |

## Stage 3 — waves, air units, boss, co-op

### Code
| Use | Library | Source | License |
|---|---|---|---|
| QR code generation (co-op room code) | Nayuki QR Code generator (TypeScript), `src/vendor/qrcodegen.ts` | https://www.nayuki.io/page/qr-code-generator-library | MIT |
| QR code scanning fallback (when the browser has no BarcodeDetector) | jsQR, `src/vendor/jsQR.cjs` | https://github.com/cozmo/jsQR | Apache-2.0 |

### Sounds, models, intro
All new sounds (rotors, jets, siren, lock tone, missile, stingers, FURY, wave and boss cues, intro hum),
the SD GENESIS intro (emblem, matrix particles), the aircraft (GNAT, VULTURE, JAVELIN, MULE),
the SKYBREAKER boss, the Skylance launcher and the improved soldiers are original code-built work.
GLB replacements plug in through `src/world/AssetRegistry.ts`.

| Service | Items generated | Credits spent |
|---|---|---|
| Customuse | 0 | 0 |
| Higgsfield | 0 | 0 |

## Imported models (supplied by SD Genesis, 2026-12-15)

| Model | File supplied | Used for | Processing |
|---|---|---|---|
| US special forces soldier | `us_military_special_forces_soldier.glb` (Sketchfab export) | TROOPER / RUSHER / GUNNER bodies (`src/assets/models/soldier.glb`) | 500,000 → 12,000 triangles with meshoptimizer; textures 1024/512 JPEG; auto-rigged to the game's 17-bone enemy skeleton (geodesic skin weights, `tools/asset-pipeline/soldier_rig.py`) |
| Gloved hands + karambit ("KARMA CS2" pack) | `karma--carambit.zip` → `KARMA_ CARAMBİT.glb` | First-person hands on every weapon (`combat/vm-hands.ts`) and the karambit quick melee (`combat/knife.ts`, its own CS2_Heavy_Stab / CS2_Slash_Inward clips) | used as supplied |

**Licence check needed before a public or paid release.** Neither file carried a licence. Sketchfab
models usually need an attribution line (CC-BY) or a paid licence, and the hands/karambit pack is named
after Counter-Strike 2 — if it was extracted from the game it is Valve's property and cannot ship in a
commercial product. Replace or license both before publishing; the game falls back to its code-built
models with `?models=0` or by removing the two files from `src/assets/models/`.

Decimation library: meshoptimizer (MIT, https://github.com/zeux/meshoptimizer), used offline only.

## Imported models, round 2 (supplied by SD Genesis, 2026-12-17)

| Model | File supplied | Used for | Processing |
|---|---|---|---|
| AK-47 | `ak47_by_brooosik.glb` | Player carbine slot (first person) and the TROOPER rifle | 75k → 7k triangles; magazine and charging handle split as moving parts; grip, iron sights and muzzle fitted to the rig (`combat/vm-glb.ts`) |
| Pump shotgun | `shotgun_desi.glb` | Player shotgun and the RUSHER gun | 147k → 7k triangles; turned to face forward, 0.9 m; fore-end split as the pump |
| Frag grenade | `frag_grenade.glb` | Grenade in the hand (pin pull, spoon), thrown frag | 95k → 1.5k triangles; ring/pin and spoon split; the "PUBG" lettering on the texture painted out |
| Animated explosion | `animated_explosion_fx.glb` | Every blast: grenades ~0.7x, missiles, shells, tank and crashes 2–3.5x (`fx/glb-explosion.ts`) | used as supplied (morph animation) |
| AH-64 with Hellfires | `ah-64djp_with_agm-114_hellfire.glb` | VULTURE gunship and MULE drop ship | 14k triangles; main and tail rotors split and spun in code |
| F-15EX | `f-15ex_eagle_ii_with_aim-9m_and_aim-120c.glb` | JAVELIN strike jet | 13.8k triangles; afterburner glow added in code |
| PzH 2000 | `pzh_2000_sph.glb` | Enemy tank (waves 5, 6, 8, 9) | 16k triangles, 512 textures; turret and barrel split |
| Toyota Type 93 | `toyota_type_93.glb` | The truck you drive from base 1 to base 2 | 15k triangles; four wheels split (spin + steer); converted from spec/gloss |
| WW2 grenade crate | `ww2_grenade_crate_newly_made.glb` | Supply-drop crate | 4.5k triangles |
| M2 Browning on M3 tripod | `m2-browning.glb` — Ara_my45yt (https://sketchfab.com/Ara_my45yt), **CC-BY-4.0** | Every unarmed vehicle's roof gun (the Hilux) and the fixed M2 positions on watchtowers, gates and strong points | 59k → 5k triangles; gun split from the tripod (yaw / pitch pivot at the mount pin); textures baked into vertex colours (15 → 2 draw calls); on vehicles only the gun on a pintle |
| 2022 Toyota Hilux | `2022_toyota_hilux.glb` — BHP3D (https://sketchfab.com/BHP3D), **CC-BY-4.0** | Drivable unarmed pickup (online map), with an M2 in the bed | 983k → 21k triangles; four wheels split (spin + steer); 61 materials baked into vertex colours (85 → 5 draw calls) |

**Same licence caveat as above.** None of these files came with a licence. Most look like Sketchfab
downloads (CC-BY needs the author named in the game; some are paid or "editorial"), and the grenade's
texture carried a PUBG logo (now painted out, but the model itself may come from that game). Check each
one's licence before a public or paid release. Every model has a code-built fallback (`?models=0`).

## Soldier animations (supplied by SD Genesis, 2026-12-17)

Mixamo captures: **Rifle Walk**, **Firing Rifle**, **Rifle Crouch Walk To Kneel** (from 1.53 s, the
drop to the kneel) and **Death From Right**, retargeted at load time onto the TROOPER / RUSHER /
GUNNER rigs (`src/enemies/mocap.ts`). Mixamo animations are licensed by Adobe for use in games
(check the account's Adobe terms). The sprint still uses the code-built run cycle, since none of the
four files is a run.

## Online, intro and vehicles (2026-12-17)

- SD GENESIS logo: supplied by SD Genesis (the black background keyed to transparency).
- Soundtrack: supplied by SD GENESIS (audio taken from the supplied video, trailing silence cut).
- Room signalling: the free public Nostr relays relay.damus.io, nos.lol, relay.primal.net,
  relay.snort.social and the MQTT brokers public.cloud.shiftr.io, broker.hivemq.com,
  broker.emqx.io, test.mosquitto.org, used only to pass the WebRTC offer and answer (no library
  bundled; Schnorr signing in src/net/schnorr.ts).
- STUN: stun.l.google.com, stun.cloudflare.com.
- The big base, the Dushka, rocket pods, steering wheel and haze are built in code (no new assets,
  nothing generated on Customuse or Higgsfield).

## Phase 2 — warehouses, vehicles, districts (supplied by SD Genesis, 2026-12-19)

Every file below was converted by `tools/asset-pipeline` (decimated, oriented to +Z forward, wheels /
turret / barrel split as moving parts, textures baked into vertex colours except the detailed ones
such as liveries) and ships as `src/assets/models/p2_*.glb`. Licences are as the Sketchfab exports
state them; the **CC-BY-NC** ones (Novator, Spartan, Antelope) are **non-commercial only** and must be
replaced or licensed before a paid release, and "Sketchfab Standard" ones need the purchase on the
SD Genesis account.

| Model | File supplied | Author / licence | Used for |
|---|---|---|---|
| Ukrainian Novator | `ukrainian_novator-2.glb` | 42manako, CC-BY-NC 4.0 | Armoured car with an M2 on the roof (vehicles warehouse) |
| Toyota Hilux, Algerian police | `toyota_hilux__algerian_police.glb` | Belmihoub, CC-BY 4.0 | Police pickup with an M2 in the bed (391k → 13k triangles, livery kept as a texture) |
| Toyota Antelope (AA missile truck) | `toyota_antelope.glb` | OUTPISTON, CC-BY-NC-SA 4.0 | Missile truck: M2 on the cab, missile pods (supply warehouse) |
| NPU Streit Spartan | `npu_streit_group_spartan.glb` | 42manako, CC-BY-NC 4.0 | Armoured car; its own remote weapon station is the M2 |
| ARX "Pounder" 8x8 | `arx_pounder.glb` | snafuj, CC-BY 4.0 | Wheeled tank (8 wheels, 4 steering); also an enemy tank |
| 2S22 Bogdana | `2s22_bogdana_spg.glb` | 42manako, CC-BY 4.0 | 155 mm self-propelled gun (traverse ±40°) |
| Challenger 2 | `challenger_ii.glb` | buh, CC-BY 4.0 | Tracked tank; also an enemy tank |
| Toyota Hilux 2016 | `Toyota_Hilux_2016.bussidmod` | BUSSID mod (MAH Channel, base by wzz) | Pickup with an M2; also an enemy technical. Read from the BUSSID file by `tools/asset-pipeline/bussid` (NRBF + ETC1 decoder) |
| Toyota Land Cruiser 79 | `Toyota_Land_Cruiser_J79.bussidmod` | BUSSID mod | Pickup with an M2; also an enemy technical |
| Toyota Land Cruiser 200 | `28Toyota_Land_Cruiser_Cvt_By_EAP.bussidvehicle` | BUSSID mod (EAP) | SUV with an M2 through the roof |
| ODZ-10 attack helicopter | `odz-10ag_attack_helicopter_10a.glb` | EXcalibur117, Sketchfab Standard | Two parked on helipads (flyable in the flight phase) |
| Modular military airbase | `modular_military_airbase__industrial_outpost.glb` | mahnoor, CC-BY 4.0 | Industrial outpost district (west), ground plane removed |
| Watch tower | `watch_tower.glb` | _SeF_, CC-BY 4.0 | The 39 perimeter watchtowers (instanced), M2 on each platform |
| Old hangar (Free Fire) | `free_fire_old_hangar_3d_model.glb` | ROCK FF 99, Sketchfab Standard | Hangar village district (north-west), set down on flat ground |
| Military style building | `military_style_building_with_animations.glb` | TampaJoey, CC-BY 4.0 | The four warehouses (2x, shutter replaced by a breakable door) |
| Area 51 map | `sponge_area_51_neighbor_map_fixed.glb` | Spongebobloversketchfab, CC-BY 4.0 | Area 51 district with its red rocks (south-east) |
| RPG-7 | `rpg_7.glb` | Ranger_08, CC-BY 4.0 | The bazooka in first person and on the weapons table |
| M249 light machine gun | `m249_lightmachinegun.glb` | NotNathanModel, CC-BY 4.0 | The M249 SAW (new weapon, weapons warehouse) |
| M249 "DIY builds" | `m249__diy_builds_2.glb` | Nortenko Dmytro, CC-BY 4.0 | On display in the weapons warehouse |
| LMG (PKM-style), animated | `lmg_animated.glb` | DJMaesen, CC-BY 4.0 | On display in the weapons warehouse (arms removed) |
| M63 mount with M2HB | `m63_ground_mount_paired_with_an_m2hb_browning.glb` | FamousUnityHubSoldier, Sketchfab Standard | The M2 at every base gate (standing gunner) |
| F-15EX (already in the game) | `f-15ex_eagle_ii…glb` | — | 20 parked on the two aprons (instanced) |

Not used: `m2_browning.glb` (a second M2, CC-BY-NC; `m2-browning.glb` is the one in the game).
Nothing was generated on Customuse or Higgsfield.
