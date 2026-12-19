#!/bin/sh
# Phase 2 assets: bake (vertex colours, a few detailed textures kept), shift, colliders, copy into the game.
set -e
cd "$(dirname "$0")"
B="python3 bake_vc.py"
for k in novator antelope spartan arx bogdana lc79 challenger lc28; do $B out/p2/$k.glb out/p2/${k}_vc.glb 0.55 0.3 0; done
$B out/p2/hilux_police.glb out/p2/hilux_police_vc.glb 0.5 0.3 2
$B out/p2/hilux2016.glb out/p2/hilux2016_vc.glb 0.5 0.3 3
$B out/p2/z10.glb out/p2/z10_vc.glb 0.5 0.4 0
$B ../../src/assets/models/f15.glb out/p2/f15_vc.glb 0.45 0.45 1
$B out/p2/watchtower.glb out/p2/watchtower_vc.glb 0.7 0.4 1
$B out/p2/m63.glb out/p2/m63_vc.glb 0.5 0.55 2
$B out/p2/milbuilding.glb out/p2/milbuilding_vc.glb 0.8 0.2 8
$B out/p2/airbase.glb out/p2/airbase_vc.glb 0.85 0.1 12
$B out/p2/area51.glb out/p2/area51_vc.glb 0.85 0.1 10
$B out/p2/ffvillage_flat.glb out/p2/ffvillage_vc.glb 0.85 0.1 10
$B out/p2/rpg7.glb out/p2/rpg7_vc.glb 0.6 0.3 3
$B out/p2/m249b.glb out/p2/m249b_vc.glb 0.5 0.5 3
$B out/p2/lmg.glb out/p2/lmg_vc.glb 0.5 0.5 2
$B out/p2/m249.glb out/p2/m249diy_vc.glb 0.5 0.5 0
python3 shift_y.py out/p2/area51_vc.glb 12.16
python3 make_colliders.py out/p2/area51_vc.glb out/p2/area51_col.json 2.0 0.6
python3 make_colliders.py out/p2/airbase_vc.glb out/p2/airbase_col.json 0.5 0.6
python3 make_colliders.py out/p2/ffvillage_vc.glb out/p2/ffvillage_col.json 1.0 0.8
M=../../src/assets/models; C=../../src/assets/colliders; mkdir -p $C
for k in novator hilux_police antelope spartan arx bogdana hilux2016 lc79 challenger lc28 z10 f15 watchtower m63 milbuilding airbase area51 ffvillage rpg7 m249b lmg m249diy; do cp out/p2/${k}_vc.glb $M/p2_$k.glb; done
for k in area51 airbase ffvillage; do cp out/p2/${k}_col.json $C/$k.json; done
