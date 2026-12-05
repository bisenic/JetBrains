"""Rig every Syntax Brawl character from its Meshy model with rig_from_mage.py.

Headless, from the repo root (sources default to ~/Downloads):
    blender -b --python scripts/blender/characters.py -- [names...] [--src-dir DIR]

No names = all characters. Each one gets apps/screen/characters/<name>/<name>.glb and art/characters/<name>_rig.blend.
"""
from __future__ import annotations

import math
import os
import runpy
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
R = runpy.run_path(str(HERE / "rig_from_mage.py"))


# ---------------------------------------------------------------- Friendly Bot: no legs, arms on cables

def _bot_parts(model) -> dict:
    """Split the bot into head, body, shoulder sockets and the pieces of each arm (ordered out from the shoulder)."""
    v = R["_verts_world"](model)
    isl = sorted(R["mesh_islands"](model), key=len, reverse=True)
    head, body = isl[0], isl[1]
    hv = v[head]
    hz0, hz1 = hv[:, 2].min(), hv[:, 2].max()
    hx = (hv[:, 0].min() + hv[:, 0].max()) / 2
    half = (hv[:, 0].max() - hv[:, 0].min()) / 2
    body_half = (v[body][:, 0].max() - v[body][:, 0].min()) / 2
    parts = {"head": [head], "body": [body], "sockets": {}, "arms": {"l": [], "r": []}}
    for p in isl[2:]:
        pv = v[p]
        c = pv.mean(0)
        dx = c[0] - hx
        side = "l" if dx > 0 else "r"
        straddles = pv[:, 1].min() < -0.05 and pv[:, 1].max() > 0.05
        if c[2] > hz1 - 0.15 * (hz1 - hz0) and abs(dx) < 0.3 * half:            # antenna
            parts["head"].append(p)
        elif c[2] > hz0 + 0.3 * (hz1 - hz0) and straddles and len(p) > 150:    # ears
            parts["head"].append(p)
        else:
            parts["arms"][side].append(p)
    # the shoulder socket is the arm piece sitting closest to the body centre, below the head
    for side, pieces in parts["arms"].items():
        cand = [p for p in pieces if v[p][:, 2].mean() < hz0]
        sock = min(cand, key=lambda p: abs(v[p][:, 0].mean() - hx))
        parts["sockets"][side] = sock
        parts["arms"][side] = [p for p in pieces if p is not sock]
    for side, pieces in parts["arms"].items():
        sc = v[parts["sockets"][side]].mean(0)
        pieces.sort(key=lambda p: np.linalg.norm(v[p].mean(0) - sc))
    parts["center_x"] = hx
    return parts


def bot_prep(model) -> None:
    """Centre on the head and swing both arms into a T-pose around their shoulder sockets."""
    parts = _bot_parts(model)
    me = model.data
    me.transform(Matrix.Translation(Vector((-parts["center_x"], 0, 0))))
    co = np.array([vv.co[:] for vv in me.vertices])
    for side, s in (("l", 1.0), ("r", -1.0)):
        piv = Vector(co[parts["sockets"][side]].mean(0))
        idx = np.concatenate(parts["arms"][side])
        far = co[idx][np.argmax(np.linalg.norm(co[idx] - np.array(piv), axis=1))]
        d = (Vector(far) - piv).normalized()
        q = d.rotation_difference(Vector((s, 0, 0)))
        m = Matrix.Translation(piv) @ q.to_matrix().to_4x4() @ Matrix.Translation(-piv)
        for i in idx:
            co[i] = m @ Vector(co[i])
    me.vertices.foreach_set("co", co.ravel())
    me.update()


def bot_post_fit(model, rig) -> None:
    """Put the arm joints where the bot's arm pieces meet: socket, cable/forearm, forearm/hand."""
    v = R["_verts_world"](model)
    parts = _bot_parts(model)
    heads = {}
    for side, s in (("l", 1.0), ("r", -1.0)):
        sock = v[parts["sockets"][side]].mean(0)
        cable, fore, *hand = parts["arms"][side]
        fv = v[fore]
        inner = fv[np.argmin(np.abs(fv[:, 0]))]
        outer = fv[np.argmax(np.abs(fv[:, 0]))]
        z, y = float(sock[2]), float(sock[1])
        hv = v[np.concatenate(hand)]
        heads[f"upperarm.{side}"] = Vector((sock[0], y, z))
        heads[f"lowerarm.{side}"] = Vector((inner[0], y, z))
        heads[f"wrist.{side}"] = Vector((outer[0], y, z))
        heads[f"hand.{side}"] = Vector((outer[0], y, z))
        heads[f"handslot.{side}"] = Vector((hv[:, 0].mean(), y, z))
    R["set_heads"](rig, heads)


def bot_bind(model, rig) -> None:
    """Rigid robot parts: head, body, forearm and hand each follow one bone; the cable bends between shoulder and
    forearm."""
    v = R["_verts_world"](model)
    parts = _bot_parts(model)
    bpy.ops.object.select_all(action="DESELECT")
    model.parent = rig
    mod = model.modifiers.new("Armature", "ARMATURE")
    mod.object = rig
    w = {}

    def add(bone, idx, weight=1.0):
        w.setdefault(bone, []).extend((int(i), weight) for i in idx)

    for p in parts["head"]:
        add("head", p)
    for p in parts["body"]:
        add("chest", p)
    for side in ("l", "r"):
        add("chest", parts["sockets"][side])
        cable, fore, *hand = parts["arms"][side]
        a = rig.data.bones[f"upperarm.{side}"].head_local
        b = rig.data.bones[f"lowerarm.{side}"].head_local
        span = max(1e-4, abs(b.x - a.x))
        for i in cable:
            t = min(1.0, max(0.0, abs(v[i][0] - a.x) / span))
            t = t * t * (3 - 2 * t)
            w.setdefault(f"upperarm.{side}", []).append((int(i), 1 - t))
            w.setdefault(f"lowerarm.{side}", []).append((int(i), t))
        add(f"lowerarm.{side}", fore)
        for p in hand:
            add(f"hand.{side}", p)
    R["set_weights"](model, w)


# ---------------------------------------------------------------- the cast

CHARACTERS: dict[str, dict] = {
    "professor": {"src": "Meshy_AI_Grumpy_Professor_Miniature_20261205_texture.blend", "neck": 1.25 / 2.16,
                  "shoulder": 0.32 / 2.16},
    "stormpuff": {"src": "Meshy_AI_Stormpuff_Mascot_20261205_texture.blend", "neck": 1.30 / 2.16,
                  "shoulder": 0.27 / 2.16, "arm_zone": 1.3},
    # neck / shoulder: shares of the height, measured on each model (head is rigid above the neck)
    "bright_idea": {"src": "Meshy_AI_Bright_Idea_Boss_20261205_texture.blend", "neck": 1.16 / 2.16,
                    "shoulder": 0.32 / 2.16},
    "cubby": {"src": "Meshy_AI_Cubby_the_Courageous_Lion_20261205_texture.blend", "neck": 1.20 / 2.16,
              "shoulder": 0.38 / 2.16, "arm_zone": 1.3},
    "sunny": {"src": "Meshy_AI_Sunny_Aloha_Mascot_20261205_texture.blend", "neck": 1.22 / 2.16,
              "shoulder": 0.40 / 2.16, "arm_zone": 1.5},
    "purple_bot": {"src": "Meshy_AI_Purple_Bot_Buddy_20261205_texture.blend", "neck": 1.34 / 2.16,
                   "shoulder": 0.30 / 2.16, "arm_zone": 1.9, "wrist": 0.76 / 2.16},
    "friendly_bot": {"src": "Meshy_AI_Friendly_Bot_20261205_texture.blend", "hover": 0.12,
                     "prep": bot_prep, "post_fit": bot_post_fit, "bind_fn": bot_bind},
}


def build(name: str, src_dir: str) -> dict:
    cfg = dict(CHARACTERS[name])
    src = os.path.join(src_dir, cfg.pop("src"))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return R["rig_character"](src, name, rig_blend=str(R["REPO"] / "art" / "characters" / f"{name}_rig.blend"), **cfg)


if __name__ == "__main__":
    import argparse

    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ap.add_argument("--src-dir", default=os.path.expanduser("~/Downloads"))
    a = ap.parse_args(argv)
    for n in a.names or list(CHARACTERS):
        info = build(n, a.src_dir)
        print(f"== {n}: {info['out']}  unweighted={info['unweighted']} pruned={info.get('pruned', 0)} filled={info.get('filled', 0)} rigid_parts={info.get('rigid_parts', 0)}  clips={len(info['actions'])}")
