# Archetype-engine avatar armor, plate tier

The plate set is 24 slots: the armor, a cape, a sword, and a shield. `manifest.json` is schema 1.1, which still accepts the 1.0 fields. Rigid pieces (helm, pauldrons, rerebraces, couters, vambraces, cuisses, greaves, sword, shield) attach with `bone.add(gltf.scene)` and no offset. Do not reset the root scale of 100. Skinned pieces (cuirass, fauld and tassets, gauntlets, poleyns, sabatons, cape) are moved next to `Beta_Surface` and rebound with `mesh.bind(body.skeleton, body.bindMatrix)`. Their own bones are not added to the scene. GLBs are fetched per slot from `assets/gear/plate/` and are not imported into the JS bundle.

While the sword is equipped and the combat clip is playing, the right-hand fingers are posed to the idle fist after the mixer update. Around combat t = 5.52 s the sword yaws +18° in the hand so the blade leaves the head. It still passes about 1–2 cm from the helm shell there, because the hand is against the visor. The prayer kneel still drives the sword into the leg.

Helm and pauldron bytes are the deliverable-1 files. A later export renamed the mesh nodes with a `.001` suffix and reordered an index buffer; vertex positions match.

## Deliverable 1: helm and pauldrons

These are rigid, bone-attached gear pieces for `frontend/src/assets/models/paladin-novice.glb`, a Mixamo Y Bot rig with 65 `mixamorig` bones and an Armature node scale of 0.01.
- Style: ornate paladin. Steel plate with gold trim, a sun on the brow and a cross on the faceplate, all modelled as relief geometry with no textures.
- This drop is the **PLATE tier only**. The leather and chain tiers are future work. They will use the same slot names under `gear/leather/` and `gear/chain/`.

## Files
| path | what |
|---|---|
| `gear/plate/helm.glb` | Closed helm with eye slits and a T-visor cross, a sun on the brow, and a crest with a gold bead. Attach to **`mixamorigHead`**. |
| `gear/plate/pauldron_L.glb` | Left pauldron: domed cap with an upturned neck flange, three articulated lames, and a sun-cross medallion. Attach to **`mixamorigLeftArm`**. |
| `gear/plate/pauldron_R.glb` | Mirror image of the left pauldron. Attach to **`mixamorigRightArm`**. |
| `gear/plate/avatar_space/*.glb` | The same meshes in avatar world space (metres, rest/T-pose), for reference and diffing only. **The bone-local files above are the contract.** |
| `gear/manifest.json` | One entry per piece: slot, tier, file, bone, offset, tris and materials. `schema_version` is 1.0 and the path pattern is `gear/{tier}/{slot}.glb`. |
| `renders/` | `idle_front34`, `idle_close`, `combat_front34` and `combat_close`, each as PNG plus a JPG under 150 KB. `renders/clipcheck/` holds the worst-clipping frames. |
| `verification/` | `three_check.json` (three.js placement test), `blender_check.json` (Blender re-import test), `clipcheck.json` (clipping per clip), and the rejected Shoulder-bone variant (`clipcheck_shoulder_alternative.json`, `rejected_shoulder_bone_idle.jpg`). |

## Loading in three.js
Add each piece as a child of its bone. No extra offset is needed.

The root node of every glb carries the compensation: `scale = [100,100,100]`, translation 0 and rotation identity. This cancels the rig's 0.01 Armature scale, and the mesh vertices are true metres in the bone's frame. **Don't reset that node's scale.** Add `gltf.scene`, or `gltf.scene.children[0]` as-is.

```ts
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const manifest = await (await fetch('assets/gear/manifest.json')).json();
const loader = new GLTFLoader();
for (const p of manifest.pieces.filter((p: any) => p.tier === 'plate')) {
  const gltf = await loader.loadAsync('assets/gear/' + p.file);
  const bone = this.character.getObjectByName(p.bone.three);   // 'mixamorigHead', 'mixamorigLeftArm', ...
  gltf.scene.name = `gear:${p.tier}:${p.slot}`;
  gltf.scene.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  bone!.add(gltf.scene);              // no offset: manifest offset is identity
}
// To unequip or swap tiers: bone.remove(bone.getObjectByName(`gear:plate:helm`)!)
```

A few notes for the app side:
- The character root's auto-scale (`1.8 / size.y`) applies to the gear automatically, because the gear is a child of the bones.
- Attach the gear after the auto-scale bbox is computed, which is the current code order, so the gear doesn't change the bbox. Note that the stray `Icosphere` (about 2 m) is still inside the avatar glb, so it is part of that bbox.
- The materials are glTF PBR with no textures: `Steel` (metallic 0.9, roughness 0.35), `Gold` (metallic 1.0, roughness 0.30), and a near-black `Shadow` used only on the 20 recessed eye-slit triangles.
  - All three are `doubleSided: true`, because the plates are single-surface shells with rolled gold edges.
  - Metal looks flat in three.js without an environment map, so set `scene.environment` (for example `RoomEnvironment` through `PMREMGenerator`).

## Bones and triangle counts (measured from the exported files)
| slot | bone (three.js / Blender) | tris | verts |
|---|---|---|---|
| helm | `mixamorigHead` / `mixamorig:Head` | 3742 (budget about 4k) | 3252 |
| pauldron_L | `mixamorigLeftArm` / `mixamorig:LeftArm` | 2558 (budget about 3k) | 2485 |
| pauldron_R | `mixamorigRightArm` / `mixamorig:RightArm` | 2558 (budget about 3k) | 2485 |

**Why the pauldrons go on LeftArm/RightArm rather than LeftShoulder/RightShoulder:**
- On the clavicle bones, the vertex metric found fewer gear vertices inside the body (`verification/clipcheck_shoulder_alternative.json`).
- But when the arms hang down, which is the case in every animated clip, the lames stay horizontal and stick out like wings while the upper arm swings out from under them (`verification/rejected_shoulder_bone_idle.jpg`). That is a far worse visual failure than the inner-side clipping of the Arm attachment.
- On the Arm bones, the cap is pre-tilted 22° toward the neck, so it sits on top of the shoulder when the arms are down and still fits the T-pose.

## Placement verification
- **three.js 0.170** (`scripts/verify_three.mjs`): loads the avatar and each glb with GLTFLoader, then calls `bone.add(gltf.scene)`. The maximum vertex error against the avatar-space reference is 1.5e-8 m.
- **Blender 4.3.2** (`scripts/verify_blender.py`): re-imports into a clean scene and places each piece as boneWorld × nodeLocal. The maximum error is 1.2e-7 m.
- The posed bone matrices from the render pipeline match three.js's AnimationMixer. For example, combat at t = 2.0 s puts `mixamorigHead` at (0.0321, 1.5323, 0.0626) in both.

## Known clipping
The gear is rigid, so measurements count gear vertices that end up inside the skinned body. Each animated clip was sampled at 32 frames.

| clip as posed | helm | pauldrons (Arm bones) |
|---|---|---|
| idle.glb (all 53 single-node actions combined) | none | effectively none (1 vertex, 0.1 mm) |
| avatar embedded `mixamo.com.001` (the app's default) | none | effectively none |
| combat.glb | up to 1.7 cm, in 13/32 frames, during the guard and punch frames, where the head turns about 60° and the left hand comes up to the visor | up to 1.3 cm into the forearm when the elbow is fully flexed. During the punch (about t 1.8–3.2 s), the right pauldron's cap/flange slides under the helm rim (gear-on-gear overlap). |
| prayer.glb (`mixamo.com.003`, 6.9 s kneel) | up to 2.3 cm into the trapezius when the shoulders hunch at t ≈ 5.3 s | up to 2.4 cm (L) and 3.4 cm (R) on the **inner, chest-facing side** while kneeling. It is hidden from the outside (see `renders/clipcheck/`). |
| sword-idle.glb | same numbers as prayer (see the clip-file issues below) | same as prayer |
| T-pose | none | grazing, 0.3 mm |

Clip-file issues the app side should know about. These were found while posing, and the gear does not cause them:
- `sword-idle.glb` and `prayer.glb`: `animations[0]` (the clip the app loads) is a **2-frame T-pose**.
  - Their real motion is in later actions. `prayer.glb` has a 6.9 s kneel at index 3.
  - `sword-idle.glb` has no distinct sword motion: its index 3 matches prayer's kneel to within 0.009 quaternion units, and its index 4 is the avatar's embedded idle.
- `idle.glb` is an Assimp FBX conversion.
  - It contains 53 separate one-node actions that target `$AssimpFbx$` helper nodes, so `animations[0]` drives only `mixamorig:Head`.
  - The renders combine all 53 actions.

## Regenerating
The build scripts are in `/workspace/artist-projects/armor-avatar/`, and they need headless Blender 4.3.2.
- `./build_all.sh` runs `scripts/build_gear.py`, then `write_manifest.py`, then the three.js, Blender and clipping checks.
- `./render_all.sh` runs EEVEE and writes the PNGs and the JPGs under 150 KB.
- All shape parameters are in `scripts/shapes.py` (the `Helm` and `Pauldron` classes).
