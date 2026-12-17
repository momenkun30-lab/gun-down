# Mocap extraction (soldier walk / fire / kneel / death)

1. `node build.mjs` bundles `extract.ts` (three.js FBXLoader, NURBS stubbed).
2. `node run.mjs` loads each FBX in headless Chrome and writes `mocap-raw.json`: bind pose
   (from the bone inverses) and world-space bone rotations / hips positions sampled at 30 fps
   (the longest take of each file, sampled LoopOnce so the last frame is the real end).
3. A short Python step (see the commit) keeps the 17 source bones the game uses, cuts the
   kneel clip at 1.53 s (where the drop starts) and writes `src/assets/anim/soldier-mocap.json`.
4. `src/enemies/mocap.ts` retargets at load time onto whichever soldier rig is in use.

`Rifle_Crouch_Walk_To_Kneel.fbx` as supplied has a 3.5 MB stretch of zeros inside its embedded
textures (bytes 24,459,059–28,029,957), which stops FBXLoader. The fix used: put one dummy
raw-property node over that stretch (the animation data after it is intact).
