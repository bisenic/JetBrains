"""Rig a static T-pose humanoid (e.g. a Meshy AI model) with the KayKit Mage skeleton and bake the shared
KayKit animations into one Godot-ready .glb.

The Mage skeleton ("Rig_Medium", 23 bones) is fitted to the model: every bone keeps the Mage's rest *orientation*
(so the animation rotations stay correct) and only its position and length change to match the model. Weights come
from Blender's automatic weights. The animations from apps/screen/characters/animations/ are applied relative to the
new rest pose by Blender, so bone translations in the clips follow the new proportions.

Requirements on the model: one standing figure in a T-pose, facing -Y (Blender front view), arms along X.
Meshy exports already look like this.

Inside Blender (Scripting tab, or through MCP):
    import runpy; m = runpy.run_path(r"<repo>/scripts/blender/rig_from_mage.py")
    m["rig_character"](r"C:/Users/me/Downloads/Meshy_AI_Something.blend", "something")

Headless:
    blender -b --python scripts/blender/rig_from_mage.py -- --src model.blend --name something

Output: apps/screen/characters/<name>/<name>.glb  (+ <name>_rig.blend for hand fixes)
"""
from __future__ import annotations

import math
import os
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

REPO = Path(__file__).resolve().parents[2]
CHAR_DIR = REPO / "apps" / "screen" / "characters"
MAGE_GLB = CHAR_DIR / "mage" / "Mage.glb"
ANIM_DIR = CHAR_DIR / "animations"

# Clips baked into every character. Keep it short: each clip adds to the .glb size.
ANIMS: dict[str, list[str]] = {
    "Rig_Medium_General.glb": ["Idle_A", "Idle_B", "Hit_A", "Hit_B", "Death_A", "Death_A_Pose", "Death_B",
                               "Death_B_Pose", "Spawn_Ground", "Spawn_Air", "Throw"],
    "Rig_Medium_MovementBasic.glb": ["Running_A", "Running_B", "Walking_A", "Jump_Full_Short", "Jump_Full_Long",
                                     "Jump_Start", "Jump_Idle", "Jump_Land"],
    "Rig_Medium_MovementAdvanced.glb": ["Dodge_Left", "Dodge_Right", "Dodge_Forward", "Dodge_Backward"],
    "Rig_Medium_CombatRanged.glb": ["Ranged_Magic_Shoot", "Ranged_Magic_Spellcasting", "Ranged_Magic_Raise",
                                    "Ranged_1H_Shoot"],
    "Rig_Medium_CombatMelee.glb": ["Melee_Unarmed_Attack_Punch_A", "Melee_Block"],
    "Rig_Medium_Simulation.glb": ["Cheering", "Waving", "Lie_StandUp"],
}

LEG_BONES = ("upperleg.l", "lowerleg.l", "foot.l", "toes.l", "upperleg.r", "lowerleg.r", "foot.r", "toes.r")
NON_DEFORM = {"root", "handslot.l", "handslot.r"}
ARM_PARTS = ("upperarm", "lowerarm", "wrist", "hand")


# ---------------------------------------------------------------- helpers

def _new_objects(before: set) -> list:
    return [o for o in bpy.data.objects if o not in before]


def _import_gltf(path: Path) -> list:
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path), disable_bone_shape=True)
    return _new_objects(before)


def _delete(objs) -> None:
    for o in list(objs):
        bpy.data.objects.remove(o, do_unlink=True)


def _verts_world(obj) -> np.ndarray:
    me = obj.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    m = np.array(obj.matrix_world)
    return (np.c_[co, np.ones(len(co))] @ m.T)[:, :3]


def _interp(v: float, src: list[float], dst: list[float]) -> float:
    """Piecewise linear map through matching anchor points, extrapolating past both ends."""
    i = 1 if v < src[1] else len(src) - 1
    return dst[i - 1] + (v - src[i - 1]) * (dst[i] - dst[i - 1]) / (src[i] - src[i - 1])


# ---------------------------------------------------------------- source model

def load_model(src: str) -> bpy.types.Object:
    """Bring the model in, join it into one mesh, apply transforms, feet on z=0, centred on X/Y."""
    before = set(bpy.data.objects)
    if src.lower().endswith(".blend"):
        with bpy.data.libraries.load(src) as (data_from, data_to):
            data_to.objects = data_from.objects
        for o in data_to.objects:
            if o is not None:
                bpy.context.scene.collection.objects.link(o)
    elif src.lower().endswith((".glb", ".gltf")):
        bpy.ops.import_scene.gltf(filepath=src, disable_bone_shape=True)
    elif src.lower().endswith(".fbx"):
        bpy.ops.import_scene.fbx(filepath=src)
    else:
        bpy.ops.wm.obj_import(filepath=src)
    new = _new_objects(before)
    meshes = [o for o in new if o.type == "MESH"]
    _delete([o for o in new if o.type != "MESH"])
    if not meshes:
        raise RuntimeError(f"no mesh in {src}")

    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.parent = None
        o.select_set(True)
        for m in list(o.modifiers):
            o.modifiers.remove(m)
        o.vertex_groups.clear()
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    v = _verts_world(obj)
    shift = Vector((-(v[:, 0].min() + v[:, 0].max()) / 2, -(v[:, 1].min() + v[:, 1].max()) / 2, -v[:, 2].min()))
    obj.data.transform(Matrix.Translation(shift))
    obj.data.update()
    return obj


# ---------------------------------------------------------------- landmarks

def landmarks(v: np.ndarray) -> dict:
    """Measure a T-pose figure: height, arm height, hand reach, shoulder, leg spacing."""
    h = v[:, 2].max()
    reach = np.abs(v[:, 0]).max()
    arm = v[np.abs(v[:, 0]) > 0.7 * reach]
    arm_z = float((arm[:, 2].min() + arm[:, 2].max()) / 2)
    arm_lo = float(arm[:, 2].min())
    # torso half width just below the arms
    band = v[(v[:, 2] > arm_lo - 0.12 * h) & (v[:, 2] < arm_lo - 0.02 * h)]
    torso_half = float(np.abs(band[:, 0]).max()) if len(band) else 0.25 * reach
    # legs: lowest 10 % of the figure
    feet = v[v[:, 2] < 0.1 * h]
    leg_x = float(np.median(np.abs(feet[:, 0]))) if len(feet) else 0.15 * reach
    return {"h": float(h), "reach": float(reach), "arm_z": arm_z, "torso_half": torso_half, "leg_x": leg_x}


def _y_center(v: np.ndarray, x: float, z: float, h: float, rx: float, rz: float) -> float | None:
    sel = v[(np.abs(v[:, 0] - x) < rx) & (np.abs(v[:, 2] - z) < rz)]
    if len(sel) < 3:
        return None
    return float((sel[:, 1].min() + sel[:, 1].max()) / 2)


# ---------------------------------------------------------------- skeleton

def load_mage_rig() -> tuple[bpy.types.Object, list, np.ndarray]:
    objs = _import_gltf(MAGE_GLB)
    rig = next(o for o in objs if o.type == "ARMATURE")
    meshes = [o for o in objs if o.type == "MESH"]
    body = np.concatenate([_verts_world(o) for o in meshes if "Hat" not in o.name])
    return rig, [o for o in objs if o is not rig], body


def fit_rig(rig, model_v: np.ndarray, mage_v: np.ndarray) -> dict:
    """Move every bone of `rig` (still at Mage proportions) onto the model, keeping bone orientations."""
    lm_m, lm = landmarks(mage_v), landmarks(model_v)
    h = lm["h"]
    zs_src, zs_dst = [0.0, lm_m["arm_z"], lm_m["h"]], [0.0, lm["arm_z"], lm["h"]]
    sh_m = lm_m["torso_half"] * 0.6
    sh = lm["torso_half"] * 0.6
    arm_k = (lm["reach"] - sh) / (lm_m["reach"] - sh_m)
    leg_k = lm["leg_x"] / lm_m["leg_x"]
    z_k_low = lm["arm_z"] / lm_m["arm_z"]
    z_k_high = (lm["h"] - lm["arm_z"]) / (lm_m["h"] - lm_m["arm_z"])

    mw = rig.matrix_world
    inv = mw.inverted()
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    eb = rig.data.edit_bones
    old = {b.name: (mw @ b.head, mw @ b.tail, b.roll) for b in eb}

    def map_point(name: str, p: Vector) -> Vector:
        x, y, z = p
        if any(name.startswith(a) for a in ARM_PARTS):
            s = math.copysign(1.0, x) if abs(x) > 1e-6 else 1.0
            nx = s * (sh + (abs(x) - sh_m) * arm_k)
            nz = lm["arm_z"] + (z - lm_m["arm_z"]) * z_k_low
        else:
            nx = x * leg_k
            nz = _interp(z, zs_src, zs_dst)
        ny = depth(name, nx, nz, x, y, z)
        return Vector((nx, ny, nz))

    # depth (Y) per body region, measured on the model
    arm_v = model_v[np.abs(model_v[:, 0]) > lm["torso_half"]]
    arm_y = float(np.median(arm_v[:, 1])) if len(arm_v) else 0.0
    core = model_v[np.abs(model_v[:, 0]) < 0.5 * lm["torso_half"]]

    def band_center(pts: np.ndarray, z: float, rz: float) -> float | None:
        sel = pts[np.abs(pts[:, 2] - z) < rz]
        return None if len(sel) < 3 else float((sel[:, 1].min() + sel[:, 1].max()) / 2)

    def depth(name: str, nx: float, nz: float, x: float, y: float, z: float) -> float:
        if any(name.startswith(a) for a in ARM_PARTS) or name.startswith("handslot"):
            return arm_y + (y - mage_arm_y)
        if name.startswith(("upperleg", "lowerleg", "foot", "toes")):
            leg = model_v[np.abs(model_v[:, 0] - nx) < 0.5 * lm["leg_x"] + 0.02 * h]
            # ankle and toes: measure the leg just above the foot, keep the Mage's forward offset
            zz = max(nz, 0.12 * h) if name.startswith(("foot", "toes")) else nz
            c = band_center(leg, zz, 0.04 * h)
            c_m = band_center(mage_leg, max(z, 0.12 * lm_m["h"]) if name.startswith(("foot", "toes")) else z,
                              0.04 * lm_m["h"])
            return y if c is None or c_m is None else c + (y - c_m)
        c = band_center(core, 0.5 * lm["arm_z"] if name == "root" else nz, 0.05 * h)
        return 0.0 if c is None else c

    mage_arm_v = mage_v[np.abs(mage_v[:, 0]) > lm_m["torso_half"]]
    mage_arm_y = float(np.median(mage_arm_v[:, 1])) if len(mage_arm_v) else 0.0
    mage_leg = mage_v[(np.abs(np.abs(mage_v[:, 0]) - lm_m["leg_x"]) < 0.5 * lm_m["leg_x"] + 0.02 * lm_m["h"])]

    new_heads = {n: map_point(n, h0) for n, (h0, _, _) in old.items()}
    for b in eb:
        h0, t0, roll = old[b.name]
        d = (t0 - h0)
        length = d.length
        d.normalize()
        # length: reach the mapped child along the old direction if there is one, otherwise scale
        kids = [c for c in b.children if (new_heads[c.name] - new_heads[b.name]).length > 1e-4]
        if kids:
            new_len = max(0.02, max((new_heads[c.name] - new_heads[b.name]).dot(d) for c in kids))
        else:
            k = arm_k if any(b.name.startswith(a) for a in ARM_PARTS) else (z_k_high if b.name == "head" else z_k_low)
            new_len = length * k
        head = new_heads[b.name]
        b.use_connect = False
        b.head = inv @ head
        b.tail = inv @ (head + d * new_len)
        b.roll = roll
    bpy.ops.object.mode_set(mode="OBJECT")
    for name in NON_DEFORM:
        if name in rig.data.bones:
            rig.data.bones[name].use_deform = False
    return {"mage": lm_m, "model": lm}


def bind(model, rig) -> int:
    """Automatic weights; returns the number of vertices that got no weight."""
    bpy.ops.object.select_all(action="DESELECT")
    model.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    names = {vg.index for vg in model.vertex_groups}
    return sum(1 for v in model.data.vertices if not any(g.weight > 1e-4 and g.group in names for g in v.groups))


def weld_weights(model, radius: float, iterations: int = 3, center_band: float = 0.0) -> None:
    """Blend skin weights between vertices that are close in space, across separate mesh pieces.

    Meshy models are made of loose shells (trousers, shoes, coat). Automatic weights bind each shell on its own, so
    a shoe and the trouser cuff above it, or a coat and the trousers under it, follow different bones and pull
    apart. Averaging weights over a small radius makes touching and overlapping pieces move together.
    Vertices only take weights from their own side of the body (sign of X), except inside `center_band`.
    """
    from mathutils import kdtree

    me = model.data
    n = len(me.vertices)
    names = [vg.name for vg in model.vertex_groups]
    w = np.zeros((n, len(names)))
    for v in me.vertices:
        for g in v.groups:
            w[v.index, g.group] = g.weight
    co = np.array([v.co[:] for v in me.vertices])
    tree = kdtree.KDTree(n)
    for i, c in enumerate(co):
        tree.insert(c, i)
    tree.balance()
    side = np.where(np.abs(co[:, 0]) < center_band, 0, np.sign(co[:, 0]))
    neigh = []
    for i, c in enumerate(co):
        idx, wt = [], []
        for _, j, d in tree.find_range(c, radius):
            if side[i] != 0 and side[j] != 0 and side[j] != side[i]:
                continue
            idx.append(j)
            wt.append(1.0 - d / radius)
        neigh.append((np.array(idx), np.array(wt)))
    for _ in range(iterations):
        nw = np.empty_like(w)
        for i, (idx, wt) in enumerate(neigh):
            nw[i] = (w[idx] * wt[:, None]).sum(0) / wt.sum()
        w = nw
    w[w < 0.01] = 0.0
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    for gi, name in enumerate(names):
        vg = model.vertex_groups[name]
        vg.remove(list(range(n)))
        nz = np.nonzero(w[:, gi])[0]
        for i in nz:
            vg.add([int(i)], float(w[i, gi]), "REPLACE")


def fill_unweighted(model) -> int:
    """Give every vertex without weights the weights of the nearest weighted vertex (whole loose parts that
    automatic weights skipped, like a tail or a part inside another). Returns how many were filled."""
    from mathutils import kdtree

    me = model.data
    weighted = [v for v in me.vertices if any(g.weight > 1e-4 for g in v.groups)]
    empty = [v for v in me.vertices if not any(g.weight > 1e-4 for g in v.groups)]
    if not empty or not weighted:
        return len(empty)
    tree = kdtree.KDTree(len(weighted))
    for i, v in enumerate(weighted):
        tree.insert(v.co, i)
    tree.balance()
    names = {vg.index: vg for vg in model.vertex_groups}
    for v in empty:
        _, i, _ = tree.find(v.co)
        for g in weighted[i].groups:
            if g.weight > 1e-4:
                names[g.group].add([v.index], g.weight, "REPLACE")
    return len(empty)


def rigid_small_parts(model, max_size: float = 0.08) -> int:
    """Small loose parts glued on a surface (eyes, buttons; at most max_size * height across) follow the surface point under them as one
    piece, so they never stretch. Returns how many parts were fixed."""
    from mathutils import kdtree

    me = model.data
    n = len(me.vertices)
    islands = mesh_islands(model)
    big = max(len(p) for p in islands)
    co = np.array([v.co[:] for v in me.vertices])
    owner = np.empty(n, dtype=int)
    for k, p in enumerate(islands):
        owner[p] = k
    tree = kdtree.KDTree(n)
    for i, c in enumerate(co):
        tree.insert(c, i)
    tree.balance()
    h = co[:, 2].max() - co[:, 2].min()
    fixed = 0
    for k, p in enumerate(islands):
        if len(p) == big or np.linalg.norm(co[p].max(0) - co[p].min(0)) > max_size * h:
            continue
        c = co[p].mean(0)
        src = next((j for _, j, _ in tree.find_n(c, 64) if owner[j] != k), None)
        if src is None:
            continue
        ws = [(g.group, g.weight) for g in me.vertices[src].groups if g.weight > 1e-4]
        for vg in model.vertex_groups:
            vg.remove(p.tolist())
        for gi, wgt in ws:
            model.vertex_groups[gi].add(p.tolist(), wgt, "REPLACE")
        fixed += 1
    return fixed


def prune_far_bones(model, rig, factor: float = 1.6, margin: float = 0.03) -> int:
    """Drop weights to bones much farther away than the vertex's nearest deforming bone.

    Bone heat sometimes fails on parts of a Meshy mesh and leaks weights to unrelated bones (a face weighted to the
    toes). A bone is kept when its distance <= factor * nearest + margin * height. Returns vertices changed."""
    me = model.data
    co = np.array([v.co[:] for v in me.vertices])
    h = co[:, 2].max() - co[:, 2].min()
    segs = {}
    for b in rig.data.bones:
        if b.use_deform:
            segs[b.name] = (np.array(b.head_local), np.array(b.tail_local))
    names = list(segs)
    dist = np.empty((len(co), len(names)))
    for k, n in enumerate(names):
        a, b = segs[n]
        ab = b - a
        t = np.clip(((co - a) @ ab) / max(1e-9, ab @ ab), 0, 1)
        dist[:, k] = np.linalg.norm(co - (a + t[:, None] * ab), axis=1)
    limit = dist.min(1) * factor + margin * h
    col = {n: k for k, n in enumerate(names)}
    changed = 0
    for v in me.vertices:
        drop = [g.group for g in v.groups
                if model.vertex_groups[g.group].name in col
                and dist[v.index, col[model.vertex_groups[g.group].name]] > limit[v.index]]
        if drop:  # a vertex left with nothing is filled from its neighbours by fill_unweighted
            for gi in drop:
                model.vertex_groups[gi].remove([v.index])
            changed += 1
    return changed


ARM_CHAIN = ("upperarm", "lowerarm", "wrist", "hand", "handslot")


def place_head_and_arms(rig, model_v: np.ndarray, neck_z: float, shoulder_x: float,
                        wrist_x: float | None = None) -> None:
    """Head pivot at the neck; shoulder at shoulder_x with elbow, wrist and hand spread along the arm in the Mage's
    proportions (fractions of shoulder-to-fingertip)."""
    body = model_v[model_v[:, 2] < neck_z]          # a wide head must not count as arm
    reach = float(np.abs(body[:, 0]).max())
    arm = body[np.abs(body[:, 0]) > shoulder_x + 0.6 * (reach - shoulder_x)]
    arm_z = float((arm[:, 2].min() + arm[:, 2].max()) / 2)
    arm_y = float(np.median(arm[:, 1]))
    core = model_v[(np.abs(model_v[:, 2] - neck_z) < 0.03) & (np.abs(model_v[:, 0]) < shoulder_x)]
    head_y = float((core[:, 1].min() + core[:, 1].max()) / 2) if len(core) else 0.0
    span = reach - shoulder_x
    if wrist_x is None:  # Mage proportions along shoulder-to-fingertip
        xs = {"upperarm": 0.0, "lowerarm": 0.32, "wrist": 0.66, "hand": 0.76, "handslot": 0.85}
        xs = {b: shoulder_x + f * span for b, f in xs.items()}
    else:  # wrist where the sleeve ends, elbow halfway
        xs = {"upperarm": shoulder_x, "lowerarm": (shoulder_x + wrist_x) / 2, "wrist": wrist_x - 0.01,
              "hand": wrist_x, "handslot": (wrist_x + reach) / 2}
    heads = {"head": Vector((0, head_y, neck_z))}
    for side, s in (("l", 1.0), ("r", -1.0)):
        for bone, x in xs.items():
            heads[f"{bone}.{side}"] = Vector((s * x, arm_y, arm_z))
    set_heads(rig, heads)


def region_weights(model, rig, neck_z: float, shoulder_x: float, neck_band: float = 0.03,
                   shoulder_band: float = 0.06, arm_zone: float = 1.7) -> None:
    """Rebuild weights by body region, on top of the automatic torso and leg weights.

    Above the neck: head only (the head is rigid and only bends at the neck). Arms (beyond the shoulder, at arm
    height): the arm chain only, split along the arm at elbow and wrist. Torso: no head or arm weights, except a
    narrow blend at the shoulder and the neck."""
    me = model.data
    n = len(me.vertices)
    names = [vg.name for vg in model.vertex_groups]
    for b in rig.data.bones:
        if b.use_deform and b.name not in names:
            model.vertex_groups.new(name=b.name)
            names.append(b.name)
    col = {nm: i for i, nm in enumerate(names)}
    w = np.zeros((n, len(names)))
    for v in me.vertices:
        for g in v.groups:
            w[v.index, g.group] = g.weight
    co = np.array([v.co[:] for v in me.vertices])
    arm_cols = [col[nm] for nm in names if nm.startswith(ARM_CHAIN)]
    head = col["head"]

    # torso weights: everything but head and arms
    torso = w.copy()
    torso[:, arm_cols] = 0
    torso[:, head] = 0
    empty = torso.sum(1) < 1e-4
    torso[empty, col["chest"]] = 1.0
    torso /= torso.sum(1, keepdims=True)

    # arm height band, from the vertices clearly out on the arms
    body = co[co[:, 2] < neck_z]
    reach = np.abs(body[:, 0]).max()
    far = body[np.abs(body[:, 0]) > shoulder_x + 0.6 * (reach - shoulder_x)]
    zlo, zhi = far[:, 2].min(), far[:, 2].max()
    arm_z, arm_rz = (zlo + zhi) / 2, (zhi - zlo) / 2
    ylo, yhi = far[:, 1].min(), far[:, 1].max()
    arm_y, arm_ry = (ylo + yhi) / 2, max(1e-3, (yhi - ylo) / 2)
    # the arm owns an elliptic tube around its axis: arm_zone times its half height / half depth
    bones = rig.data.bones

    def arm_w(ax: float, side: str) -> np.ndarray:
        out = np.zeros(len(names))
        el = abs(bones[f"lowerarm.{side}"].head_local.x)
        wr = abs(bones[f"hand.{side}"].head_local.x)
        jb = 0.25 * (wr - el)
        up, lo, hd = col[f"upperarm.{side}"], col[f"lowerarm.{side}"], col[f"hand.{side}"]
        if ax < el - jb:
            out[up] = 1
        elif ax < el + jb:
            t = (ax - (el - jb)) / (2 * jb)
            out[up], out[lo] = 1 - t, t
        elif ax < wr - jb:
            out[lo] = 1
        elif ax < wr + jb:
            t = (ax - (wr - jb)) / (2 * jb)
            out[lo], out[hd] = 1 - t, t
        else:
            out[hd] = 1
        return out

    def smooth(t):
        t = min(1.0, max(0.0, t))
        return t * t * (3 - 2 * t)

    # loose pieces decide as a whole: entirely above the neck = head, entirely below = never head
    hh = co[:, 2].max() - co[:, 2].min()
    piece = np.zeros(n, dtype=int)  # 1 = head piece, -1 = body piece, 0 = crosses the neck
    for p in mesh_islands(model):
        zmin, zmax = co[p, 2].min(), co[p, 2].max()
        if zmin >= neck_z - 0.05 * hh:
            piece[p] = 1
        elif zmax <= neck_z + 0.08 * hh:
            piece[p] = -1

    new = np.zeros_like(w)
    for i, (x, y, z) in enumerate(co):
        if piece[i] == 1:
            new[i, head] = 1
            continue
        base = torso[i]
        in_arm_band = math.hypot((y - arm_y) / arm_ry, (z - arm_z) / arm_rz) < arm_zone
        if in_arm_band and abs(x) > shoulder_x - shoulder_band:
            side = "l" if x > 0 else "r"
            t = smooth((abs(x) - (shoulder_x - shoulder_band)) / (2 * shoulder_band))
            base = (1 - t) * base + t * arm_w(abs(x), side)
        h = smooth((z - (neck_z - neck_band)) / (2 * neck_band)) if piece[i] == 0 else 0.0
        if z < neck_z + neck_band and abs(x) > shoulder_x:
            h = 0.0  # arm tops reaching up to the neck line stay on the arm
        if h > 0:
            hw = np.zeros(len(names))
            hw[head] = 1
            base = (1 - h) * base + h * hw
        new[i] = base
    new[new < 0.01] = 0
    new /= np.maximum(new.sum(1, keepdims=True), 1e-9)
    for gi, nm in enumerate(names):
        vg = model.vertex_groups[nm]
        vg.remove(list(range(n)))
        for i in np.nonzero(new[:, gi])[0]:
            vg.add([int(i)], float(new[i, gi]), "REPLACE")


def fix_legs(model, rig, band: float = 0.025) -> None:
    """Legs bend only at their joints. Per side, below the hip joint a vertex belongs to its own leg only and is
    split by height: thigh above the knee, shin between knee and ankle, foot (rigid, the sole never bends) below the
    ankle, with a short blend band (band * height) at the hip, knee and ankle. No hips, other leg or toe weights in
    a leg, so nothing stretches between the legs or at the heel. Parts that were not on a leg (a tail) keep their
    weights."""
    me = model.data
    n = len(me.vertices)
    names = [vg.name for vg in model.vertex_groups]
    for nm in ("upperleg.l", "upperleg.r", "lowerleg.l", "lowerleg.r", "foot.l", "foot.r", "hips"):
        if nm not in names:
            model.vertex_groups.new(name=nm)
            names.append(nm)
    col = {nm: i for i, nm in enumerate(names)}
    w = np.zeros((n, len(names)))
    for v in me.vertices:
        for g in v.groups:
            w[v.index, g.group] = g.weight
    co = np.array([v.co[:] for v in me.vertices])
    z = co[:, 2]
    h = z.max() - z.min()
    bh = band * h
    bones = rig.data.bones
    leg_cols = [col[nm] for nm in names if nm.startswith(("upperleg", "lowerleg", "foot", "toes"))]

    def smooth(t):
        t = np.clip(t, 0, 1)
        return t * t * (3 - 2 * t)

    new = w.copy()
    for t in ("toes.l", "toes.r"):
        if t in col:
            new[:, col[t]] = 0
    for side, other, s in (("l", "r", 1.0), ("r", "l", -1.0)):
        hip = bones[f"upperleg.{side}"].head_local.z
        knee = bones[f"lowerleg.{side}"].head_local.z
        ankle = bones[f"foot.{side}"].head_local.z
        own = [col[f"{b}.{side}"] for b in ("upperleg", "lowerleg", "foot")]
        on_leg = (co[:, 0] * s > 0) & (z < hip + bh) & (w[:, own].sum(1) > 0.05)
        # the other leg's bones never reach this side
        side_low = (co[:, 0] * s > 0.01 * h) & (z < hip + bh)
        for b in ("upperleg", "lowerleg", "foot", "toes"):
            if f"{b}.{other}" in col:
                new[side_low, col[f"{b}.{other}"]] = 0
        idx = np.nonzero(on_leg)[0]
        if not len(idx):
            continue
        zz = z[idx]
        # leg weights by height
        legw = np.zeros((len(idx), len(names)))
        k = smooth((zz - (knee - bh)) / (2 * bh))         # 1 = thigh, 0 = shin
        a = smooth((zz - (ankle - bh * 0.6)) / (1.2 * bh))  # 1 = shin, 0 = foot
        legw[:, col[f"upperleg.{side}"]] = k
        legw[:, col[f"lowerleg.{side}"]] = (1 - k) * a
        legw[:, col[f"foot.{side}"]] = (1 - k) * (1 - a)
        # torso weights (what it had apart from legs) above the hip joint
        torso = w[idx].copy()
        torso[:, leg_cols] = 0
        bare = torso.sum(1) < 1e-4
        torso[bare, col["hips"]] = 1
        torso /= torso.sum(1, keepdims=True)
        # hip blend reaches further down the thigh than up the body, so the top of the thigh bends softly
        up = smooth((zz - (hip - 3 * bh)) / (4 * bh))[:, None]
        new[idx] = up * torso + (1 - up) * legw
    # above the hip joints (shirt hem, belly, back) leg bones have no say: a lifted thigh must not drag the shirt
    top = max(bones["upperleg.l"].head_local.z, bones["upperleg.r"].head_local.z) + bh
    above = z > top
    new[np.ix_(above, leg_cols)] = 0
    bare = above & (new.sum(1) < 1e-4)
    new[bare, col["hips"]] = 1
    new[new < 0.01] = 0
    new /= np.maximum(new.sum(1, keepdims=True), 1e-9)
    for gi, nm in enumerate(names):
        vg = model.vertex_groups[nm]
        vg.remove(list(range(n)))
        for i in np.nonzero(new[:, gi])[0]:
            vg.add([int(i)], float(new[i, gi]), "REPLACE")
    for b in ("toes.l", "toes.r"):
        rig.data.bones[b].use_deform = False
    for b in ("foot.l", "foot.r"):
        rig.data.bones[b].use_deform = True


# ---------------------------------------------------------------- animations

MOVING_BONES = ("root", "hips")  # the only bones whose position may be animated


def rotations_only(act) -> None:
    """Drop position keys of every bone but root and hips, and all scale keys.

    The KayKit clips also shift joints (hips sideways, shoulders up) by a few centimetres. That is fine on the Mage but
    on other proportions it stretches and squashes limbs, so legs grow, shrink or sink into the body. With rotations
    only, every bone keeps its length and the mesh only bends at the joints."""
    cb = _channelbag(act)
    for fc in list(cb.fcurves):
        dp = fc.data_path
        if dp.endswith(".scale") or (dp.endswith(".location")
                                     and not any(f'"{b}"' in dp for b in MOVING_BONES)):
            cb.fcurves.remove(fc)


# How much of each clip's bone rotation (away from the rest pose) to keep. KayKit swings the thighs up to ~90 degrees;
# on chibi bodies (short legs, big belly) that drives the knee into the body, so legs move less.
DAMPEN = {"upperleg.l": 0.6, "upperleg.r": 0.6, "lowerleg.l": 0.7, "lowerleg.r": 0.7}


def dampen(act, factors: dict[str, float] = DAMPEN) -> None:
    """Scale the rotation of the given bones toward the rest pose (slerp from identity)."""
    from mathutils import Quaternion

    cb = _channelbag(act)
    for bone, k in factors.items():
        dp = f'pose.bones["{bone}"].rotation_quaternion'
        fcs = [cb.fcurves.find(dp, index=i) for i in range(4)]
        if not all(fcs) or len({len(fc.keyframe_points) for fc in fcs}) != 1:
            continue
        for j in range(len(fcs[0].keyframe_points)):
            q = Quaternion([fc.keyframe_points[j].co[1] for fc in fcs])
            q = Quaternion().slerp(q, k)
            for i, fc in enumerate(fcs):
                kp = fc.keyframe_points[j]
                kp.co[1] = q[i]
                kp.handle_left[1] = q[i]
                kp.handle_right[1] = q[i]
        for fc in fcs:
            fc.update()


def import_actions(wanted: dict[str, list[str]] = ANIMS) -> list:
    keep = []
    for fname, clips in wanted.items():
        before_actions = set(bpy.data.actions)
        objs = _import_gltf(ANIM_DIR / fname)
        _delete(objs)
        for act in [a for a in bpy.data.actions if a not in before_actions]:
            base = act.name.split("|")[-1]
            for clip in clips:
                if base == clip or base.startswith(clip + "_Rig") or act.name == clip:
                    act.name = clip
                    act.use_fake_user = True
                    rotations_only(act)
                    if not clip.startswith(("Death", "Lie_")):  # lying poses need the full leg swing
                        dampen(act)
                    keep.append(act)
                    break
            else:
                bpy.data.actions.remove(act)
    return keep


def attach_actions(rig, actions) -> None:
    rig.animation_data_create()
    ad = rig.animation_data
    for act in actions:
        tr = ad.nla_tracks.new()
        tr.name = act.name
        strip = tr.strips.new(act.name, int(act.frame_range[0]), act)
        if hasattr(strip, "action_slot") and act.slots:
            strip.action_slot = act.slots[0]
        tr.mute = True
    ad.action = None


def export(model, rig, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    model.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=str(out), export_format="GLB", use_selection=True,
        export_animations=True, export_animation_mode="NLA_TRACKS", export_force_sampling=True,
        export_skins=True, export_def_bones=False, export_yup=True,
    )


# ---------------------------------------------------------------- entry point

def set_heads(rig, heads: dict[str, Vector]) -> None:
    """Move some bone heads (world space), keep every bone's direction and roll, re-aim lengths at children."""
    mw = rig.matrix_world
    inv = mw.inverted()
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    eb = rig.data.edit_bones
    cur = {b.name: (mw @ b.head, mw @ b.tail, b.roll) for b in eb}
    new = {n: heads.get(n, h) for n, (h, _, _) in cur.items()}
    for b in eb:
        h0, t0, roll = cur[b.name]
        d = (t0 - h0)
        length = d.length
        d.normalize()
        kids = [c for c in b.children if (new[c.name] - new[b.name]).length > 1e-4]
        if kids and b.name in heads:
            length = max(0.02, max((new[c.name] - new[b.name]).dot(d) for c in kids))
        b.head = inv @ new[b.name]
        b.tail = inv @ (new[b.name] + d * length)
        b.roll = roll
    bpy.ops.object.mode_set(mode="OBJECT")


def mesh_islands(model) -> list[np.ndarray]:
    """Vertex index arrays of the loose parts of a mesh."""
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(model.data)
    bm.verts.ensure_lookup_table()
    lab = [-1] * len(bm.verts)
    out = []
    for v in bm.verts:
        if lab[v.index] >= 0:
            continue
        stack, part = [v], []
        lab[v.index] = len(out)
        while stack:
            x = stack.pop()
            part.append(x.index)
            for e in x.link_edges:
                y = e.other_vert(x)
                if lab[y.index] < 0:
                    lab[y.index] = len(out)
                    stack.append(y)
        out.append(np.array(part))
    bm.free()
    return out


def set_weights(model, weights: dict[str, list[tuple[int, float]]]) -> None:
    """Replace all skin weights: {bone: [(vertex index, weight), ...]}."""
    model.vertex_groups.clear()
    for bone, pairs in weights.items():
        vg = model.vertex_groups.new(name=bone)
        for i, w in pairs:
            if w > 1e-4:
                vg.add([int(i)], float(w), "REPLACE")


# ---------------------------------------------------------------- procedural clips and hover

def _channelbag(act):
    if not act.layers:
        layer = act.layers.new("Layer")
        layer.strips.new(type="KEYFRAME")
    slot = act.slots[0] if act.slots else act.slots.new(id_type="OBJECT", name="Rig")
    return act.layers[0].strips[0].channelbag(slot, ensure=True)


def _bone_order(rig) -> list[str]:
    out = []

    def walk(b):
        out.append(b.name)
        for c in b.children:
            walk(c)

    for b in rig.data.bones:
        if b.parent is None:
            walk(b)
    return out


def make_pose_action(rig, name: str, length: int, pose_fn) -> bpy.types.Action:
    """Key a looping clip from world-space bone rotations.

    pose_fn(t) gets t in [0, 1) and returns ({bone: Quaternion world rotation from rest}, hips world offset).
    Bones it leaves out turn with their parent.
    """
    from mathutils import Quaternion

    old = bpy.data.actions.get(name)
    if old:
        bpy.data.actions.remove(old)
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    slot = act.slots.new(id_type="OBJECT", name=rig.name)
    cb = _channelbag(act)
    order = _bone_order(rig)
    bones = rig.data.bones
    curves = {}
    for b in order:
        dp = f'pose.bones["{b}"]'
        curves[b] = ([cb.fcurves.new(dp + ".location", index=i, group_name=b) for i in range(3)],
                     [cb.fcurves.new(dp + ".rotation_quaternion", index=i, group_name=b) for i in range(4)])
    samples = {b: ([], []) for b in order}
    for f in range(length + 1):
        rot, offset = pose_fn((f % length) / length)
        mats, drot = {}, {}
        for b in order:
            bone = bones[b]
            rest = bone.matrix_local
            par = bone.parent
            d = rot.get(b, drot[par.name] if par else Quaternion())
            drot[b] = d
            if par is None:
                pos = rest.translation.copy()
                rel = rest
                m_par_inv = Matrix.Identity(4)
            else:
                rel = par.matrix_local.inverted() @ rest
                pos = (mats[par.name] @ rel).translation.copy()
                m_par_inv = mats[par.name].inverted()
            if b == "hips":
                pos += offset
            m = Matrix.Translation(pos) @ d.to_matrix().to_4x4() @ rest.to_3x3().to_4x4()
            mats[b] = m
            basis = rel.inverted() @ (m_par_inv @ m)
            loc, q, _ = basis.decompose()
            samples[b][0].append((f, loc))
            samples[b][1].append((f, q))
    for b in order:
        locs, quats = curves[b]
        for i in range(3):
            kp = locs[i].keyframe_points
            kp.add(len(samples[b][0]))
            kp.foreach_set("co", [c for f, v in samples[b][0] for c in (f, v[i])])
        prev = None
        for f, q in samples[b][1]:
            if prev is not None and prev.dot(q) < 0:
                q.negate()
            prev = q
        for i in range(4):
            kp = quats[i].keyframe_points
            kp.add(len(samples[b][1]))
            kp.foreach_set("co", [c for f, v in samples[b][1] for c in (f, v[i])])
        for fc in locs + quats:
            for k in fc.keyframe_points:
                k.interpolation = "LINEAR"
            fc.update()
    return act


def float_move_pose(h: float, hover: float, speed: float):
    """Floating run (speed 1) or float-walk (speed ~0.5): body leans in, arms trail behind and wave."""
    from mathutils import Quaternion

    lean = math.radians(22 * speed)
    back, down = math.radians(70), math.radians(18)
    up = Vector((0, 0, 1))

    def pose(t):
        ph = 2 * math.pi * t
        body = Quaternion((1, 0, 0), lean)
        rot = {"hips": Quaternion((1, 0, 0), lean * 0.5), "spine": Quaternion((1, 0, 0), lean * 0.8),
               "chest": body, "head": Quaternion((1, 0, 0), lean * 0.35)}
        for side, s in (("l", 1.0), ("r", -1.0)):
            arm = body @ Quaternion((0, 0, 1), s * back) @ Quaternion((0, 1, 0), s * down)
            axis = (arm @ Vector((s, 0, 0))).cross(up).normalized()
            wave = 2 * ph  # two flutters per loop
            upper = Quaternion(axis, 0.12 * math.sin(wave)) @ arm
            lower = Quaternion(axis, 0.35 * math.sin(wave - 0.9)) @ upper
            hand = Quaternion(axis, 0.5 * math.sin(wave - 1.8)) @ lower
            rot.update({f"upperarm.{side}": upper, f"lowerarm.{side}": lower, f"wrist.{side}": lower,
                        f"hand.{side}": hand})
        bob = 0.025 * h * math.sin(2 * ph)
        return rot, Vector((0, 0, hover + bob))

    return pose


def bake_hover(rig, actions, h: float, hover: float) -> None:
    """Lift the hips of every clip by `hover` with a slow bob. Falls drop to the ground, getting up rises again."""
    rest = rig.data.bones["hips"].matrix_local.to_3x3().inverted()
    dp = 'pose.bones["hips"].location'

    def smooth(x):
        x = min(1.0, max(0.0, x))
        return x * x * (3 - 2 * x)

    for act in actions:
        n = act.name
        if n.startswith(("Running", "Walking")):
            continue
        cb = _channelbag(act)
        length = max(1, math.ceil(act.frame_range[1]))
        old = [cb.fcurves.find(dp, index=i) for i in range(3)]
        vals = [[(fc.evaluate(f) if fc else 0.0) for f in range(length + 1)] for fc in old]
        for fc in old:
            if fc:
                cb.fcurves.remove(fc)
        new = [cb.fcurves.new(dp, index=i, group_name="hips") for i in range(3)]
        keys = [[] for _ in range(3)]
        for f in range(length + 1):
            t = f / length
            if n.startswith("Death") and n.endswith("_Pose"):
                lift = 0.0
            elif n.startswith("Death"):
                lift = hover * (1 - smooth(t / 0.6))
            elif n == "Lie_StandUp":
                lift = hover * smooth((t - 0.4) / 0.6)
            else:
                lift = hover + 0.02 * h * math.sin(2 * math.pi * f / 48)
            off = rest @ Vector((0, 0, lift))
            for i in range(3):
                keys[i].append((f, vals[i][f] + off[i]))
        for i in range(3):
            new[i].keyframe_points.add(len(keys[i]))
            new[i].keyframe_points.foreach_set("co", [c for k in keys[i] for c in k])
            for k in new[i].keyframe_points:
                k.interpolation = "LINEAR"
            new[i].update()


# ---------------------------------------------------------------- entry point

def _refloor(model) -> None:
    v = _verts_world(model)
    model.data.transform(Matrix.Translation(Vector((0, 0, -v[:, 2].min()))))
    model.data.update()


def rig_character(src: str, name: str, out_dir: str | None = None, anims: dict | None = None, *,
                  hover: float = 0.0, prep=None, post_fit=None, bind_fn=None, weld: bool = True,
                  neck: float | None = None, shoulder: float | None = None, arm_zone: float = 1.7,
                  wrist: float | None = None,
                  rig_blend: str | None = None) -> dict:
    """Rig one model. hover > 0 makes a legless floater: lifted by hover * height, floating run/walk.

    prep(model): fix the mesh before rigging (e.g. put the arms in a T-pose).
    neck, shoulder: neck height and shoulder distance from the centre line, as shares of the height. With them the
        head is rigid above the neck and the arms are weighted along their length (see region_weights).
    wrist: where the hand starts (distance from the centre line, share of the height); default Mage proportions.
    arm_zone: radius of the arm tube as a multiple of the arm's half thickness (smaller when the head hangs low).
    post_fit(model, rig): adjust bone heads after the automatic fit.
    bind_fn(model, rig): custom skinning instead of automatic weights.
    """
    out_dir = Path(out_dir) if out_dir else CHAR_DIR / name
    model = load_model(src)
    model.name = f"{name}_mesh"
    if prep:
        prep(model)
        _refloor(model)
    rig, mage_parts, mage_v = load_mage_rig()
    rig.name = f"{name}_rig"
    _delete(mage_parts)

    # scale the model so its height matches the Mage body (head top, no hat): animation offsets then fit
    mv = _verts_world(model)
    k = (mage_v[:, 2].max()) / mv[:, 2].max()
    model.data.transform(Matrix.Scale(k, 4))
    model.data.update()
    mv = _verts_world(model)
    h = float(mv[:, 2].max())

    info = fit_rig(rig, mv, mage_v)
    if neck is not None and shoulder is not None:
        place_head_and_arms(rig, mv, neck * h, shoulder * h, wrist * h if wrist else None)
    if post_fit:
        post_fit(model, rig)
    if hover:
        for b in LEG_BONES:
            rig.data.bones[b].use_deform = False
    if bind_fn:
        bind_fn(model, rig)
        info["unweighted"] = 0
    else:
        info["unweighted"] = bind(model, rig)
        info["pruned"] = prune_far_bones(model, rig)
        info["filled"] = fill_unweighted(model)
        if weld:
            weld_weights(model, radius=0.05 * h, iterations=3, center_band=0.02 * h)
        if neck is not None and shoulder is not None:
            region_weights(model, rig, neck * h, shoulder * h, arm_zone=arm_zone)
        fix_legs(model, rig)
        info["rigid_parts"] = rigid_small_parts(model)

    actions = import_actions(anims or ANIMS)
    if hover:
        bake_hover(rig, actions, h, hover * h)
        lengths = {a.name: max(8, round(a.frame_range[1])) for a in actions}
        for clip, speed in (("Running_A", 1.0), ("Running_B", 1.0), ("Walking_A", 0.5)):
            if clip in lengths:
                actions = [a for a in actions if a.name != clip]
                loop = lengths[clip] if speed >= 1 else lengths[clip] * 2
                actions.append(make_pose_action(rig, clip, loop, float_move_pose(h, hover * h, speed)))
    attach_actions(rig, actions)
    info["actions"] = [a.name for a in actions]
    out = out_dir / f"{name}.glb"
    export(model, rig, out)
    info["out"] = str(out)
    if rig_blend:
        Path(rig_blend).parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=rig_blend, copy=True)
        info["rig_blend"] = rig_blend
    return info


def export_rig_blend(name: str, out_dir: str | None = None) -> str:
    """Re-export the open <name>_rig.blend (e.g. after adding attack clips by hand). Every action goes in."""
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    model = next(o for o in bpy.data.objects if o.type == "MESH" and o.find_armature() == rig)
    used = {s.action for t in rig.animation_data.nla_tracks for s in t.strips} if rig.animation_data else set()
    rig.animation_data_create()
    rig.animation_data.action = None
    attach_actions(rig, [a for a in bpy.data.actions if a not in used])
    out = (Path(out_dir) if out_dir else CHAR_DIR / name) / f"{name}.glb"
    export(model, rig, out)
    return str(out)


if __name__ == "__main__" and "--" in sys.argv:
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--src", help="model to rig (.blend/.glb/.fbx/.obj)")
    ap.add_argument("--name", required=True)
    ap.add_argument("--out-dir")
    ap.add_argument("--hover", type=float, default=0.0, help="legless floater: hover height as a share of height")
    ap.add_argument("--export-only", action="store_true", help="re-export the opened <name>_rig.blend")
    a = ap.parse_args(sys.argv[sys.argv.index("--") + 1:])
    if a.export_only:
        print(export_rig_blend(a.name, a.out_dir))
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        print(rig_character(a.src, a.name, a.out_dir, hover=a.hover,
                            rig_blend=str(REPO / "art" / "characters" / f"{a.name}_rig.blend")))
