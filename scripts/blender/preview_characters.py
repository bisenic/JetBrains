"""Render a check video of each rigged character from four angles (front, 3/4, side, back).

    blender -b --python scripts/blender/preview_characters.py -- [names...] [--size 640]

Writes data/runtime/previews/<name>_<angle>.mp4 (gitignored) plus <name>_clips.txt with the clip start times.
"""
from __future__ import annotations

import math
import os
import sys
from pathlib import Path

import bpy
from mathutils import Vector

REPO = Path(__file__).resolve().parents[2]
CHAR_DIR = REPO / "apps" / "screen" / "characters"
OUT = REPO / "data" / "runtime" / "previews"
SEQ = [("Idle_A", 2), ("Running_A", 3), ("Walking_A", 2), ("Jump_Full_Short", 1), ("Ranged_Magic_Shoot", 1),
       ("Hit_A", 1), ("Death_A", 1), ("Lie_StandUp", 1), ("Cheering", 1)]
ANGLES = {"front": (0, -1), "three_quarter": (0.7, -0.7), "side": (1, 0), "back": (0, 1)}
NAMES = ["professor", "stormpuff", "bright_idea", "cubby", "sunny", "purple_bot", "friendly_bot"]


def render(name: str, size: int) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(CHAR_DIR / name / f"{name}.glb"), disable_bone_shape=True)
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    acts = {a.name.split(".")[0]: a for a in bpy.data.actions}
    rig.animation_data_create()
    ad = rig.animation_data
    ad.action = None
    for t in list(ad.nla_tracks):
        ad.nla_tracks.remove(t)
    tr = ad.nla_tracks.new()
    f, marks = 0, []
    for clip, rep in SEQ:
        a = acts[clip]
        s = tr.strips.new(clip, f, a)
        s.action_slot = a.slots[0]
        s.repeat = rep
        marks.append((clip, f))
        f = round(s.frame_end) + 1
    sc.frame_start, sc.frame_end = 0, f + 6
    sc.render.fps = 24

    bpy.ops.mesh.primitive_plane_add(size=300)
    floor = bpy.context.object
    m = bpy.data.materials.new("floor")
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.16, 0.17, 0.2, 1)
    floor.data.materials.append(m)
    bpy.ops.object.light_add(type="SUN")
    sun = bpy.context.object
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(45), 0, math.radians(30))
    w = bpy.data.worlds.new("W")
    sc.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.35, 0.38, 0.45, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 1.0

    r = sc.render
    r.engine = "BLENDER_EEVEE"
    sc.eevee.taa_render_samples = 8
    r.resolution_x = r.resolution_y = size
    ims = r.image_settings
    ims.media_type = "VIDEO"
    ims.file_format = "FFMPEG"
    r.ffmpeg.format, r.ffmpeg.codec, r.ffmpeg.constant_rate_factor = "MPEG4", "H264", "HIGH"

    target = Vector((0, 0, 1.15))
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.data.lens = 50
    sc.camera = cam
    OUT.mkdir(parents=True, exist_ok=True)
    for angle, (x, y) in ANGLES.items():
        cam.location = Vector((x * 5.0, y * 5.0, 1.9))
        cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
        r.filepath = str(OUT / f"{name}_{angle}_")
        bpy.ops.render.render(animation=True)
        print(f"rendered {name} {angle}", flush=True)
    (OUT / f"{name}_clips.txt").write_text("\n".join(f"{c} {fr / 24:.3f}" for c, fr in marks) + f"\nEND {f / 24:.3f}\n")


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    size = 640
    if "--size" in argv:
        i = argv.index("--size")
        size = int(argv[i + 1])
        del argv[i:i + 2]
    for n in argv or NAMES:
        render(n, size)
