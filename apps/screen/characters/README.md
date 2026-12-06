# Characters

```
characters/
  mage/Mage.glb            KayKit Mage (skeleton "Rig_Medium", 23 bones, texture embedded, no animations)
  props/                   KayKit mage props (staff, wand, open spellbook) + their texture
  animations/              shared KayKit animation library, all on the same Rig_Medium skeleton
  <name>/<name>.glb        Meshy characters rigged with the Mage skeleton, 32 clips baked in:
                           professor, stormpuff, bright_idea, cubby, sunny, purple_bot, friendly_bot (floats)
  LICENSE_KayKit.txt       CC0, credit optional: "Kay Lousberg, www.kaylousberg.com"
```

Every character has the same bone names and the same clip names, so the Godot side can treat them all alike.
Weapons or effects can hang off the `handslot.l` / `handslot.r` bones.

## Clips in every character

| Use | Clips |
|---|---|
| Idle | `Idle_A`, `Idle_B` |
| Move | `Running_A`, `Running_B`, `Walking_A`, `Dodge_Left`, `Dodge_Right`, `Dodge_Forward`, `Dodge_Backward` |
| Jump | `Jump_Full_Short`, `Jump_Full_Long`, or in parts: `Jump_Start` → `Jump_Idle` (loop in the air) → `Jump_Land` |
| Attack / cast | `Ranged_Magic_Shoot`, `Ranged_Magic_Spellcasting`, `Ranged_Magic_Raise`, `Ranged_1H_Shoot`, `Throw`, `Melee_Unarmed_Attack_Punch_A`, `Melee_Block` |
| Get hit | `Hit_A`, `Hit_B` |
| Fall / knocked down | `Death_A`, `Death_B` (fall over), `Death_A_Pose`, `Death_B_Pose` (lie still), `Lie_StandUp` (get back up) |
| Spawn | `Spawn_Ground`, `Spawn_Air` (drops in from above) |
| Win / lobby | `Cheering`, `Waving` |

**Friendly Bot has no legs.** It hovers in every clip (with a slow bob), and its `Running_A`/`Running_B`/`Walking_A`
are its own: it floats forward leaning in, arms trailing behind and fluttering. Falls drop it to the ground and
`Lie_StandUp` lifts it back up.

The Mage itself has no clips inside. It uses the exact rest pose of the files in `animations/`, so in Godot it can
play them directly: Import As **Animation Library** and add the library to its `AnimationPlayer`. Other characters
must not play those files raw (the clips key bone positions too); use the clips baked into their own `.glb`.

## Rigging and re-exporting (Blender 5.2)

From the repo root; Meshy sources are read from `~/Downloads` (`--src-dir` to change):

```
blender -b --python scripts/blender/characters.py -- [names...]          # rig all, or only the named ones
blender -b --python scripts/blender/preview_characters.py -- [names...]  # check videos, 4 angles
```

`scripts/blender/rig_from_mage.py` does the work: fits the Mage skeleton to a T-pose model (bone orientations stay
the Mage's, so the animations stay correct), binds with automatic weights, then rebuilds them by body region so the
mesh only bends at the joints:

- **Head** is rigid above the neck and only bends at the neck.
- **Arms** are split along their length (upper arm / forearm / hand) with short blends at the shoulder, elbow, wrist.
- **Legs** are split by height (thigh / shin / rigid foot, so soles never bend); below the hip a vertex only follows its
  own leg; nothing above the hip (shirt hem, belly) follows a leg.
- Small glued-on parts (eyes, buttons) are rigid; touching pieces (trousers, shoes, coat) are welded.

The clips are adapted too: only rotations are kept (plus root/hips position), so bones never stretch, and the leg
swing is reduced (`DAMPEN`) so knees stay out of the chibi bellies.

Each character in `CHARACTERS` (`characters.py`) has `neck` and `shoulder` (and optionally `wrist`, `arm_zone`)
measured on its model, as shares of the height. To add a character, measure those and add a line. A model that is
not in a T-pose or needs rigid parts (like Friendly Bot) gets small `prep` / `post_fit` / `bind_fn` hooks there.

Each run also saves `art/characters/<name>_rig.blend` (not used by Godot).

### Per-character attack clips

1. Open `art/characters/<name>_rig.blend`, select the armature, Pose Mode.
2. Make a new action in the Action editor, name it e.g. `Attack_Lambda`, animate it (24 fps). Starting from a copy of
   `Ranged_Magic_Shoot` or `Melee_Unarmed_Attack_Punch_A` is the fastest route.
3. Save, then re-export: `blender -b art/characters/<name>_rig.blend --python scripts/blender/rig_from_mage.py -- --name <name> --export-only`.
   Every action in the file goes into `apps/screen/characters/<name>/<name>.glb`.

Re-running `characters.py` for that character rebuilds the rig .blend from scratch, so keep hand-made clips by
re-exporting instead, or copy them over first.

## In the game

`scripts/character_model.gd` loads a character's `.glb` and drives its clips; `CharacterView` shows it instead of the
placeholder body. Which game character uses which model is the `MODELS` table at the top of that file (a character
that is not listed, or whose file is missing, keeps the placeholder). Clips are driven from the snapshot only:

| When | Clip |
|---|---|
| standing / moving | `Idle_A` / `Running_A` (looped, 0.15 s blend) |
| a new shot, laser, tornado or slash of theirs appears | `Ranged_Magic_Shoot` |
| their ground slam appears (Linter's `Σ`) | `Jump_Land` |
| HP drops | `Hit_A` |
| state `dead` / alive again | `Death_A` (stays down) / `Spawn_Ground` |
| `roundEnd` winner (or winning team) | `Cheering` |
