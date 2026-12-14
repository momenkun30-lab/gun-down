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
