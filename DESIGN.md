# GUN DOWN — Design Bible

> Source of truth for all stages. Copied verbatim from the stage 1 brief.

```text
Title: GUN DOWN
Pitch: A fast first-person wave shooter. One operator holds a desert airbase against a
private army of soldiers, war machines and aircraft. Kill fast and with variety to keep
your HEAT rank up, pick a field upgrade after every wave, and bring down the SKYBREAKER.
Platforms: desktop browsers (keyboard + mouse, gamepad) and phones/tablets in LANDSCAPE
with touch. Mobile is a first-class target, not a port: every feature must be playable
by touch.
Quality benchmark: it must clearly beat "Iron Rift: Onslaught" (a browser wave FPS) in
content, air combat and mobile play. That game is a benchmark only. Everything here must
be original: do not reuse its name, map, enemy or boss names, wave names, upgrade names,
HUD layout or colours, text or assets, and do not use real weapon or brand names.
Look: grounded, realistic military hardware with PBR materials; a dusty high-desert
airbase. The enemy force, soldiers and machines alike, wears matte charcoal armour with
red visor and sensor lights.
UI: steel white, cyan for friendly, signal red for brand and alerts, condensed bold type.
Tone: no blood or gore. Hits show sparks, dust and armour fragments.
Lighting arc: waves 1-3 late afternoon, 4-7 dusk, 8-9 night with searchlights and
tracers, boss in a dust storm.
Player: 100 health (restored by pickups only), 100 armour (regenerates after 4 s without
damage). Sprint, jump, slide, crouch, aim down sights.
Weapons: VX-9 Carbine (automatic rifle), Breaker-12 (shotgun), Skylance (lock-on
anti-air launcher, from wave 4), frag grenades; unlockable Sparrow SMG and Longbow DMR.
MANDATORY: every weapon is shown in first person held by the player's two gloved arms.
A weapon floating on its own is never acceptable.
Enemies:
  infantry (human soldiers with a skeleton and animation clips):
          TROOPER (rifle, fights from cover), RUSHER (shotgun, sprints in),
          GUNNER (heavy armour, light machine gun, slow)
  machines (animated in code, no skeletons):
          PINWHEEL (fast rolling mine),
          BULWARK (heavy hover tank, frontal shield, rear vent weak point),
          LOBBER (mortar crawler with telegraphed shells)
  air:    GNAT (swarm drone), VULTURE (ducted-fan gunship, strafing runs),
          JAVELIN (strike jet, telegraphed bombing runs),
          MULE (dropship that delivers infantry unless shot down)
  boss:   SKYBREAKER (flying fortress: phase 1 engine pods, phase 2 turrets,
          phase 3 exposed core)
Every enemy has a weak point: the head on soldiers, a glowing vent or sensor on
machines and aircraft. Hits there are critical (x2).
Modes: ASSAULT = 10 waves, each one harder than the last; the 10th is the boss.
ENDLESS = scaling waves.
Three difficulties.
HEAT rank: COLD x1.0, WARM x1.5, HOT x2.0, BLAZING x3.0, INFERNO x4.0, GUN DOWN x5.0.
It rises with varied kills (critical, air, slide, airborne, multi, long-range,
weapon-swap, explosive chain), decays after 3 s without scoring, and drops when hit.
FURY: a meter filled by HEAT gains; when full, 8 s of +50% fire rate, no reloads and
enemies slowed to 60%.
Field upgrades: after each wave choose 1 of 3 cards from a pool of 14.
Drops: enemies drop salvage (health, armour, ammo) that is pulled to the player at
close range.
Asset sources: Customuse makes every static model (environment, weapons, machines,
aircraft, soldier bodies, the player's two arms). Blender (free, run headless from
scripts) fits the arms to each weapon, splits the moving parts and authors the weapon
animation clips. Higgsfield is used for one thing only: the skeleton plus animation
clips for the soldiers. Nothing is generated on Customuse or Higgsfield until I have
seen the list and the estimated cost and said yes.
```
